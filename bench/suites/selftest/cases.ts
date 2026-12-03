// The selftest suite's cases: one exported function per group (groups.ts), run through suite.ts's
// entry with the column's `percent` (base 100). Method:
// - A case builds its footprint once (the same in every column), then each sample runs `units`
//   units of the case's fixed work, and every row reports 100 units' ops: a column's per-op ratio
//   to the base is its percent / 100 by construction. Only the outer loop's count differs between
//   columns; it arrives as data (the variant's meta, through the entry), and the body it repeats,
//   the unit's own loop, is the same code with the same constants in every column.
// - State carries across units and samples (no unit repeats another's values), and every result
//   reaches the sink.
// - A case's samples run back to back after one collection (`samples`, not measure()).
// - A unit's size k is per engine `[bun, node, chromium]`, set so a base sample took about 4 ms
//   on the first run's desktop (README.md); footprints are not shrunk in smoke runs (k is).
// - `CASES` lets a script time a case's units directly (README.md "Why the work is linear");
//   bundles run the group functions.

// A bench, not library code: loops and short names as the cases read best
// oxlint-disable no-bitwise id-length typescript/no-non-null-assertion unicorn/number-literal-case
// oxlint-disable no-continue

import { collect, n, random, SAMPLES, WARMUP } from "../../tool/hosts/common.ts";
import { bench, type Row } from "../../tool/hosts/globals.ts";
import type { CaseFilter } from "../../tool/suite.ts";

/** The base's units per sample: every row's ops are this many units' worth. */
const BASE_UNITS = 100;

let sink = 0;
const add = (value: number): void => {
  sink = (sink + value) & 0xfffff;
};

/**
 * Work done so far: each unit adds its k once it ends. terser drops it from a bundle that never
 * reads it; Bun alone and swc keep that one add per unit.
 */
let done = 0;
export const work = (): number => done;

type PerEngine = readonly [bun: number, node: number, chromium: number];

/** A case: its unit's size k per engine, and its build: the footprint, then a sample of `units`. */
interface Case {
  k: PerEngine;
  build: (k: number) => (units: number) => void;
}

/** A cyclic permutation of 0…count−1 with one cycle (Sattolo's shuffle): i's successor. */
const cycle = (count: number, seed: number): Int32Array => {
  const draw = random(seed);
  const order = Int32Array.from({ length: count }, (_, i) => i);
  for (let i = count - 1; i > 0; i--) {
    const j = draw() % i;
    const t = order[i];
    order[i] = order[j];
    order[j] = t;
  }
  return order;
};

/** The scan group's array: 2^21 ints (8 MB), past every L2 these run on. */
const SCAN_LENGTH = 1 << 21;
const scanData = (): Int32Array => {
  const draw = random(7);
  return Int32Array.from({ length: SCAN_LENGTH }, () => draw() & 0xf_ff_ff);
};

interface Link {
  next: Link | undefined;
  value: number;
}

/** `count` objects allocated in order and linked in one random cycle; returns one of them. */
const linked = (count: number, seed: number): Link => {
  const nodes = Array.from({ length: count }, (_, i): Link => ({ next: undefined, value: i }));
  const order = cycle(count, seed);
  for (let i = 0; i < count; i++) nodes[i].next = nodes[order[i]];
  return nodes[0];
};

const ALU = {
  // A serial multiply-add chain (integer ALU latency)
  alu_imul: {
    k: [40_000, 40_000, 40_000],
    build: (k) => {
      let state = 1;
      return (units) => {
        let x = state;
        for (let u = 0; u < units; u++) {
          for (let i = 0; i < k; i++) x = (x * 997 + 12_345) & 0xf_ff_ff;
          done += k;
        }
        state = x;
        add(x);
      };
    },
  },
  // The chain's top bit picks one of two updates: a branch no predictor learns (period 2^20)
  alu_branch: {
    k: [13_000, 13_000, 13_000],
    build: (k) => {
      let state = 1;
      let total = 0;
      return (units) => {
        let x = state;
        let y = total;
        for (let u = 0; u < units; u++) {
          for (let i = 0; i < k; i++) {
            x = (x * 997 + 12_345) & 0xf_ff_ff;
            y = x < 0x8_00_00 ? (y + x) & 0xf_ff_ff : (y * 3 + 1) & 0xf_ff_ff;
          }
          done += k;
        }
        state = x;
        total = y;
        add(y);
      };
    },
  },
  // A serial float multiply-add chain (FP latency), bounded in [0, 14)
  alu_float: {
    k: [30_000, 30_000, 30_000],
    build: (k) => {
      let state = 0;
      return (units) => {
        let f = state;
        for (let u = 0; u < units; u++) {
          for (let i = 0; i < k; i++) f = f * 0.5 + (i & 7);
          done += k;
        }
        state = f;
        add((f * 1024) & 0xf_ff_ff);
      };
    },
  },
} satisfies Record<string, Case>;

const SCAN = {
  // A sequential sum, four chains, its position going on round the array (bandwidth)
  scan_dense: {
    k: [140_000, 100_000, 100_000],
    build: (k) => {
      const data = scanData();
      const mask = SCAN_LENGTH - 1;
      let at = 0;
      return (units) => {
        let p = at;
        let s0 = 0;
        let s1 = 0;
        let s2 = 0;
        let s3 = 0;
        for (let u = 0; u < units; u++) {
          for (let i = 0; i < k; i += 4) {
            s0 = (s0 + data[p]) & 0xf_ff_ff;
            s1 = (s1 + data[p + 1]) & 0xf_ff_ff;
            s2 = (s2 + data[p + 2]) & 0xf_ff_ff;
            s3 = (s3 + data[p + 3]) & 0xf_ff_ff;
            p = (p + 4) & mask;
          }
          done += k;
        }
        at = p;
        add(s0 ^ s1 ^ s2 ^ s3);
      };
    },
  },
  // Independent loads at hashed positions (Fibonacci hashing of a counter): memory-level
  // parallelism, TLB
  scan_gather: {
    k: [20_000, 20_000, 20_000],
    build: (k) => {
      const data = scanData();
      const mask = SCAN_LENGTH - 1;
      let at = 0;
      return (units) => {
        let c = at;
        let s = 0;
        for (let u = 0; u < units; u++) {
          for (let i = 0; i < k; i++) {
            s = (s + data[Math.imul(c, 0x9e_37_79_b1) >>> 11]) & 0xf_ff_ff;
            c = (c + 1) & mask;
          }
          done += k;
        }
        at = c;
        add(s);
      };
    },
  },
} satisfies Record<string, Case>;

const CHASE = {
  // Dependent loads round one random cycle of 2^20 ints (4 MB)
  chase_array: {
    k: [4000, 4000, 4000],
    build: (k) => {
      const next = cycle(1 << 20, 11);
      let at = 0;
      return (units) => {
        let p = at;
        for (let u = 0; u < units; u++) {
          for (let i = 0; i < k; i++) p = next[p];
          done += k;
        }
        at = p;
        add(p);
      };
    },
  },
  // Dependent loads round one random cycle of 2^17 objects (as a signal graph's links)
  chase_objects: {
    k: [3000, 3000, 3000],
    build: (k) => {
      let at = linked(1 << 17, 13);
      return (units) => {
        let node = at;
        let s = 0;
        for (let u = 0; u < units; u++) {
          for (let i = 0; i < k; i++) {
            node = node.next!;
            s = (s + node.value) & 0xf_ff_ff;
          }
          done += k;
        }
        at = node;
        add(s);
      };
    },
  },
  // The same over 2^12 objects, which fit in L2
  chase_small: {
    k: [15_000, 15_000, 15_000],
    build: (k) => {
      let at = linked(1 << 12, 17);
      return (units) => {
        let node = at;
        let s = 0;
        for (let u = 0; u < units; u++) {
          for (let i = 0; i < k; i++) {
            node = node.next!;
            s = (s + node.value) & 0xf_ff_ff;
          }
          done += k;
        }
        at = node;
        add(s);
      };
    },
  },
} satisfies Record<string, Case>;

/** Every case by group, in groups.ts's order. */
export const CASES = { alu: ALU, scan: SCAN, chase: CHASE };

/**
 * WARMUP + SAMPLES runs of `run(units)`, back to back after one collection; the measured ones' ms.
 * Not measure(), which collects before every sample: what a collection leaves running or evicted
 * costs the next sample a fixed time that does not scale with its work (README.md "Why the work is
 * linear").
 */
const samples = (run: (units: number) => void, units: number): number[] => {
  collect();
  const measured: number[] = [];
  for (let sample = 0; sample < WARMUP + SAMPLES; sample++) {
    const start = performance.now();
    run(units);
    const ms = performance.now() - start;
    if (sample >= WARMUP) measured.push(ms);
  }
  return measured;
};

/** One group's rows: each wanted case built, then measured at `units` units per sample. */
const groupOf =
  (cases: Record<string, Case>) =>
  (units: number, want: CaseFilter): Row[] => {
    const rows: Row[] = [];
    for (const [name, { k: size, build }] of Object.entries(cases)) {
      if (!want(name)) continue;
      const k = n(size);
      rows.push([name, BASE_UNITS * k, samples(build(k), units)]);
    }
    bench.benchSink = sink;
    return rows;
  };

// Pure, so a group's bundle leaves the other groups out
export const aluGroup = /* @__PURE__ */ groupOf(ALU);
export const scanGroup = /* @__PURE__ */ groupOf(SCAN);
export const chaseGroup = /* @__PURE__ */ groupOf(CHASE);
