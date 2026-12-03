// The when suite's cases: one exported function per group (groups.ts), run on a column's adapter
// through suite.ts's entry. Method, as the store and scheduled suites':
// - A condition is a signal's parity (`odd`): a write of an even value leaves it false, of an odd
//   value satisfies it. Values written grow across samples, so no write is a no-op.
// - Each case builds its own signals, computeds and callbacks once per case, never per sample, and
//   has its own loop code, so no timed call site sees two cases' functions. What a column makes per
//   condition (its reactive resources and predicate closure over `get`) is the column's cost.
// - A condition that keeps observing (guarded, flagged) is dropped before the case's next write, so
//   no op pays for an earlier condition's reactive resources; `cycle`, `wait10`, `cancel` and `and3` time that drop,
//   as an owner's disposal (a no-op for a condition that disposed itself).
// - Sizes aim at ~10 ms per sample on `when` (the base) per engine `[bun, node, chromium]`, set from
//   a smoke run's per-op times on a 2-vCPU VM, so full-size samples run up to that.

// A bench, not library code: loops and short names as the cases read best
// oxlint-disable no-bitwise id-length unicorn/number-literal-case typescript/no-non-null-assertion
// oxlint-disable unicorn/consistent-function-scoping no-continue

import { collect, measure, measureParts, n } from "../../tool/hosts/common.ts";
import { bench, type Row } from "../../tool/hosts/globals.ts";
import type { CaseFilter } from "../../tool/suite.ts";
import type { Handle, Source, WhenApi } from "./groups.ts";

let sink = 0;
const hit = (): void => {
  sink = (sink + 1) & 0xfffff;
};
const odd = (value: number): boolean => (value & 1) === 1;

/** Conditions per repetition in the `*_1000` cases. */
const CONDITIONS = 1000;

/** A holder of `count` handles, filled by index (it never grows). */
const holder = (count: number): Handle[] => Array.from({ length: count }, (): Handle => undefined);

/** Drops the first `count` handles of `all` that made a node. */
const dropAll = ({ drop }: WhenApi, all: Handle[], count: number): void => {
  for (let i = 0; i < count; i++) {
    const h = all[i];
    if (h !== undefined) drop(h);
    all[i] = undefined;
  }
};

const nowCase = (api: WhenApi, name: string, reps: number): Row => {
  const { signal, whenSource } = api;
  const s = signal(1);
  const all = holder(CONDITIONS);
  const samples = measureParts(() => {
    let ms = 0;
    for (let p = 0; p < reps; p++) {
      const start = performance.now();
      for (let i = 0; i < CONDITIONS; i++) all[i] = whenSource(s, odd, hit);
      ms += performance.now() - start;
      dropAll(api, all, CONDITIONS);
    }
    return ms;
  });
  return [name, reps * CONDITIONS, samples];
};

const cycleCase = (api: WhenApi, name: string, ops: number): Row => {
  const { signal, set, whenSource, drop } = api;
  const s = signal(0);
  let t = 0;
  const samples = measure(() => {
    for (let r = 0; r < ops; r++) {
      t += 2;
      set(s, t);
      const h = whenSource(s, odd, hit);
      set(s, t + 1);
      if (h !== undefined) drop(h);
    }
  });
  return [name, ops, samples];
};

export const onceGroup = (api: WhenApi, want: CaseFilter): Row[] => {
  const { signal, set, whenSource, drop } = api;
  const rows: Row[] = [];
  if (want("now_1000")) rows.push(nowCase(api, "now_1000", n([18, 21, 12])));
  if (want("later_1000")) {
    const reps = n([27, 13, 17]);
    const s = signal(0);
    const all = holder(CONDITIONS);
    let t = 0;
    const samples = measureParts(() => {
      let ms = 0;
      for (let p = 0; p < reps; p++) {
        t += 2;
        set(s, t);
        const start = performance.now();
        for (let i = 0; i < CONDITIONS; i++) all[i] = whenSource(s, odd, hit);
        set(s, t + 1);
        ms += performance.now() - start;
        dropAll(api, all, CONDITIONS);
      }
      return ms;
    });
    rows.push(["later_1000", reps * CONDITIONS, samples]);
  }
  if (want("cycle")) rows.push(cycleCase(api, "cycle", n([48_000, 18_000, 25_000])));
  if (want("wait10")) {
    const ops = n([13_000, 5500, 5400]);
    const s = signal(0);
    let t = 0;
    const samples = measure(() => {
      for (let r = 0; r < ops; r++) {
        t += 2;
        set(s, t);
        const h = whenSource(s, odd, hit);
        for (let k = 0; k < 10; k++) {
          t += 2;
          set(s, t);
        }
        set(s, t + 1);
        if (h !== undefined) drop(h);
      }
    });
    rows.push(["wait10", ops, samples]);
  }
  if (want("cancel")) {
    const ops = n([74_000, 31_000, 55_000]);
    const s = signal(0);
    const samples = measure(() => {
      for (let r = 0; r < ops; r++) {
        const h = whenSource(s, odd, hit);
        if (h !== undefined) drop(h);
      }
    });
    rows.push(["cancel", ops, samples]);
  }
  if (want("after1_k64")) {
    const reps = n([27_000, 9600, 21_000]);
    const s = signal(0);
    const h = whenSource(s, odd, hit);
    let t = 1;
    set(s, t);
    const samples = measure(() => {
      for (let r = 0; r < reps; r++) for (let k = 0; k < 64; k++) set(s, ++t);
    });
    if (h !== undefined) drop(h);
    rows.push(["after1_k64", reps * 64, samples]);
  }
  bench.benchSink = sink;
  return rows;
};

export const multiGroup = (api: WhenApi, want: CaseFilter): Row[] => {
  const { signal, get, set, whenSource, drop } = api;
  const rows: Row[] = [];
  if (want("and3")) {
    const when = api.when!;
    const ops = n([13_000, 6400, 5000]);
    const [a, b, c] = [signal(0), signal(0), signal(0)];
    const all3 = (): boolean => odd(get(a)) && odd(get(b)) && odd(get(c));
    let t = 0;
    const samples = measure(() => {
      for (let r = 0; r < ops; r++) {
        t += 2;
        set(a, t);
        set(b, t);
        set(c, t);
        const h = when(all3, hit);
        set(a, t + 1);
        set(b, t + 1);
        set(c, t + 1);
        if (h !== undefined) drop(h);
      }
    });
    rows.push(["and3", ops, samples]);
  }
  if (want("chain2")) {
    const when = api.when!;
    const computed = api.computed!;
    const ops = n([11_000, 16_000, 23_000]);
    const s = signal(1);
    const c1 = computed(() => get(s) + 1);
    const c2 = computed(() => get(c1) & 1);
    const holds = (): boolean => get(c2) === 1;
    let t = 1;
    const samples = measure(() => {
      for (let r = 0; r < ops; r++) {
        t += 2;
        set(s, t);
        const h = when(holds, hit);
        set(s, t + 1);
        if (h !== undefined) drop(h);
      }
    });
    drop(c2);
    drop(c1);
    rows.push(["chain2", ops, samples]);
  }
  if (want("scope8")) {
    const scope = api.scope!;
    const ops = n([4400, 1400, 7000]);
    const s = signal(0);
    const eight = (): void => {
      for (let i = 0; i < 8; i++) whenSource(s, odd, hit);
    };
    const samples = measure(() => {
      for (let r = 0; r < ops; r++) drop(scope(eight));
    });
    rows.push(["scope8", ops * 8, samples]);
  }
  bench.benchSink = sink;
  return rows;
};

/** The once group's now and cycle cases, made inside a scope's body (an owner for every one). */
export const ownedGroup = (api: WhenApi, want: CaseFilter): Row[] => {
  const scope = api.scope!;
  const rows: Row[] = [];
  const root = scope(() => {
    if (want("now_owned_1000")) rows.push(nowCase(api, "now_owned_1000", n([46, 55, 26])));
    if (want("cycle_owned")) rows.push(cycleCase(api, "cycle_owned", n([16_000, 8800, 38_000])));
  });
  api.drop(root);
  bench.benchSink = sink;
  return rows;
};

/** Bytes per condition of one signal, handles kept: pending, then after one write satisfied all. */
export const memGroup = (api: WhenApi, want: CaseFilter): Row[] => {
  const { signal, set, whenSource } = api;
  const heap = (): number => {
    collect();
    return bench.benchHeap();
  };
  const count = n(100_000);
  const cases: [name: string, satisfy: boolean][] = [
    ["mem_pending", false],
    ["mem_done", true],
  ];
  const rows: Row[] = [];
  for (const [name, satisfy] of cases) {
    if (!want(name)) continue;
    const run = (): number => {
      const s: Source = signal(0);
      // A new holder per run, so the last run's conditions are garbage before `before`
      const all = holder(count);
      const before = heap();
      for (let i = 0; i < count; i++) all[i] = whenSource(s, odd, hit);
      if (satisfy) set(s, 1);
      // A global reference to `all`, so no engine collects it early
      bench.benchSink = all;
      const bytes = (heap() - before) / count;
      bench.benchSink = undefined;
      dropAll(api, all, count);
      return bytes;
    };
    run();
    rows.push([name, 1, [run()]]);
  }
  bench.benchSink = sink;
  return rows;
};
