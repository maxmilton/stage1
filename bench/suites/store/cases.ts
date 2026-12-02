// The store suite's cases, ported from the earlier store harness, imports adjusted: one exported
// function per group (groups.ts), run on a column's adapter through suite.ts's entry. Method:
// - Each case builds its own stores. Callbacks the core sees are made once per case, never per
//   sample: one `add` for subs, one closure per store for effects (made with the stores), one
//   shared body for batch4 and component (they read the current store from a variable).
// - Each case has its own loop code, so no timed call site sees two cases' functions (V8 and JSC
//   share feedback between closures of one function literal).
// - Values written grow across samples, so a write is a no-op only in write_equal.
// - Sizes aim at ~12 ms per sample on `signals` (create, write_nosub, write_equal and signalof
//   ~7 ms: dictionary-mode and Proxy columns run them 20–100× slower), per engine `[bun, node,
//   chromium]`, set from a calibration run (signals, one full-size round); rows carry the ops each
//   sample times and run.ts reports time per op. STORES is not shrunk in smoke runs (repeat counts
//   are).
// - The `_after` cases repeat an earlier case's loop (its own copy, sized the same) once other
//   shapes have run through the same adapter and library code: JSC shares one profile between the
//   closures of a library's accessor or constructor literal.

// A bench, not library code: loops and short names as the cases read best
// oxlint-disable no-bitwise id-length typescript/no-non-null-assertion unicorn/number-literal-case
// oxlint-disable unicorn/consistent-function-scoping prefer-destructuring no-continue oxclippy/similar-names

import { batch, dispose, type Effect, effect, get, set, signal, sub } from "stage1/src/signal.ts";
import { collect, measure, n } from "../../tool/hosts/common.ts";
import { bench, type Row } from "../../tool/hosts/globals.ts";
import type { CaseFilter, Store, StoreApi } from "./groups.ts";

let sink = 0;
const add = (value: number): void => {
  sink = (sink + value) & 0xfffff;
};

/** Stores per population: every timed loop walks 1000 stores (read4_one: 1000 references to one). */
const STORES = 1000;

/** A holder array of `count` nulls (filled by index, so it never grows). */
const slots = (count: number): unknown[] => Array.from({ length: count }, () => null);

/** STORES stores of `make`, seeds 0…999 (key a = the seed). */
const many = (make: (seed: number) => Store): Store[] =>
  Array.from({ length: STORES }, (_, i) => make(i));

/** make4 / make16 in a loop, 1000 retained at a time (ops = stores). */
export const createSuite = ({ make4, make16, makePoly }: StoreApi, want: CaseFilter): Row[] => {
  const rows: Row[] = [];
  if (want("create4")) {
    const total = n([240_000, 260_000, 380_000]);
    const passes = Math.max(1, Math.round(total / STORES));
    let all: unknown[] = [];
    const samples = measure(
      () => {
        const into = all;
        for (let pass = 0; pass < passes; pass++)
          for (let i = 0; i < STORES; i++) into[i] = make4(i);
      },
      () => {
        all = slots(STORES);
      },
      () => {
        bench.benchSink = all[STORES - 1];
        all = [];
      },
    );
    rows.push(["create4", passes * STORES, samples]);
  }
  if (want("create16")) {
    const total = n([50_000, 60_000, 100_000]);
    const passes = Math.max(1, Math.round(total / STORES));
    let all: unknown[] = [];
    const samples = measure(
      () => {
        const into = all;
        for (let pass = 0; pass < passes; pass++)
          for (let i = 0; i < STORES; i++) into[i] = make16(i);
      },
      () => {
        all = slots(STORES);
      },
      () => {
        bench.benchSink = all[STORES - 1];
        all = [];
      },
    );
    rows.push(["create16", passes * STORES, samples]);
  }
  // create4 again after an untimed pass calling make16 and makePoly as often as one create16 sample
  // makes stores, interleaved (the library's constructor tiers up on six shapes, where JSC's
  // construction can fall off a cliff)
  if (want("create4_after")) {
    const others = n([50_000, 60_000, 100_000]);
    const held16 = slots(STORES);
    const heldPoly = slots(STORES);
    for (let i = 0; i < others; i++) {
      held16[i % STORES] = make16(i);
      heldPoly[i % STORES] = makePoly(i);
    }
    bench.benchSink = [held16[0], heldPoly[0]];
    const total = n([240_000, 260_000, 380_000]);
    const passes = Math.max(1, Math.round(total / STORES));
    let all: unknown[] = [];
    const samples = measure(
      () => {
        const into = all;
        for (let pass = 0; pass < passes; pass++)
          for (let i = 0; i < STORES; i++) into[i] = make4(i);
      },
      () => {
        all = slots(STORES);
      },
      () => {
        bench.benchSink = all[STORES - 1];
        all = [];
      },
    );
    rows.push(["create4_after", passes * STORES, samples]);
  }
  return rows;
};

/** Untracked reads (no effect runs): ops = key reads. */
export const readSuite = (
  { make4, make16, sum4, sum16, makePoly, readA }: StoreApi,
  want: CaseFilter,
): Row[] => {
  const rows: Row[] = [];
  // sum4 over 1000 stores of one shape
  if (want("read4")) {
    const stores = many(make4);
    const passes = n([2000, 2000, 3800]);
    const samples = measure(() => {
      let sum = 0;
      for (let pass = 0; pass < passes; pass++)
        for (let i = 0; i < STORES; i++) sum = (sum + sum4(stores[i])) & 0xfffff;
      bench.benchSink = sum;
    });
    rows.push(["read4", passes * STORES * 4, samples]);
  }
  // sum4 over 1000 references to one store (made after read4's): hot in cache, and loads the
  // engine cannot hoist out of the loop (the store comes from the array)
  if (want("read4_one")) {
    const one = make4(0);
    const refs = Array.from({ length: STORES }, () => one);
    const passes = n([2800, 2500, 4200]);
    const samples = measure(() => {
      let sum = 0;
      for (let pass = 0; pass < passes; pass++)
        for (let i = 0; i < STORES; i++) sum = (sum + sum4(refs[i])) & 0xfffff;
      bench.benchSink = sum;
    });
    rows.push(["read4_one", passes * STORES * 4, samples]);
  }
  if (want("read16")) {
    const stores = many(make16);
    const passes = n([540, 440, 900]);
    const samples = measure(() => {
      let sum = 0;
      for (let pass = 0; pass < passes; pass++)
        for (let i = 0; i < STORES; i++) sum = (sum + sum16(stores[i])) & 0xfffff;
      bench.benchSink = sum;
    });
    rows.push(["read16", passes * STORES * 16, samples]);
  }
  // readA at one site over 4 shapes × 250 stores, interleaved P1 P2 P3 P4 P1 …
  if (want("read_poly")) {
    const stores: Store[] = [];
    for (let i = 0; i < STORES / 4; i++) stores.push(...makePoly(i));
    const passes = n([6500, 4300, 7300]);
    const samples = measure(() => {
      let sum = 0;
      for (let pass = 0; pass < passes; pass++)
        for (let i = 0; i < STORES; i++) sum = (sum + readA(stores[i])) & 0xfffff;
      bench.benchSink = sum;
    });
    rows.push(["read_poly", passes * STORES, samples]);
  }
  // read4 again, last: read16 and read_poly have run sum16 and readA (other shapes' getters)
  if (want("read4_after")) {
    const stores = many(make4);
    const passes = n([2000, 2000, 3800]);
    const samples = measure(() => {
      let sum = 0;
      for (let pass = 0; pass < passes; pass++)
        for (let i = 0; i < STORES; i++) sum = (sum + sum4(stores[i])) & 0xfffff;
      bench.benchSink = sum;
    });
    rows.push(["read4_after", passes * STORES * 4, samples]);
  }
  return rows;
};

/**
 * Tracked reads: one effect per store (1000) reads `get(tick)` and every key; each write of tick
 * re-runs all of them (ops = tracked key reads, tick's not counted).
 */
export const trackSuite = ({ make4, make16, sum4, sum16 }: StoreApi, want: CaseFilter): Row[] => {
  const rows: Row[] = [];
  if (want("track4")) {
    const tick = signal(0);
    const effects = many(make4).map((s) =>
      effect(() => {
        sink = (sink + get(tick) + sum4(s)) & 0xfffff;
      }),
    );
    const writes = n([320, 320, 320]);
    const samples = measure((sample) => {
      const from = sample * writes;
      for (let v = from + 1; v <= from + writes; v++) set(tick, v);
    });
    rows.push(["track4", writes * STORES * 4, samples]);
    for (const each of effects) dispose(each);
  }
  if (want("track16")) {
    const tick = signal(0);
    const effects = many(make16).map((s) =>
      effect(() => {
        sink = (sink + get(tick) + sum16(s)) & 0xfffff;
      }),
    );
    const writes = n([170, 100, 120]);
    const samples = measure((sample) => {
      const from = sample * writes;
      for (let v = from + 1; v <= from + writes; v++) set(tick, v);
    });
    rows.push(["track16", writes * STORES * 16, samples]);
    for (const each of effects) dispose(each);
  }
  bench.benchSink = sink;
  return rows;
};

/** Writes of key a through the design's write syntax over 1000 stores (ops = writes). */
export const writeSuite = (
  { make4, write4, readA, signal4, makePoly, writeA }: StoreApi,
  want: CaseFilter,
): Row[] => {
  const rows: Row[] = [];
  // No reader
  if (want("write_nosub")) {
    const stores = many(make4);
    const passes = n([3600, 2700, 4500]);
    const samples = measure((sample) => {
      const from = sample * passes;
      for (let v = from + 1; v <= from + passes; v++)
        for (let i = 0; i < STORES; i++) write4(stores[i], v);
    });
    rows.push(["write_nosub", passes * STORES, samples]);
  }
  // Each store's own value again: no-op writes (no reader)
  if (want("write_equal")) {
    const stores = many(make4);
    const passes = n([4000, 4600, 5300]);
    const samples = measure(() => {
      for (let pass = 0; pass < passes; pass++)
        for (let i = 0; i < STORES; i++) write4(stores[i], i);
    });
    rows.push(["write_equal", passes * STORES, samples]);
  }
  // Each store has an effect reading key a (through readA): a write re-runs it (counted in the op)
  if (want("write_effect")) {
    const stores = many(make4);
    const effects = stores.map((s) =>
      effect(() => {
        sink = (sink + readA(s)) & 0xfffff;
      }),
    );
    const passes = n([960, 680, 880]);
    const samples = measure((sample) => {
      const from = sample * passes;
      for (let v = from + 1; v <= from + passes; v++)
        for (let i = 0; i < STORES; i++) write4(stores[i], v);
    });
    rows.push(["write_effect", passes * STORES, samples]);
    for (const each of effects) dispose(each);
  }
  // sub(signal4(s), add) per store, then writes through the property
  if (want("write_sub")) {
    const stores = many(make4);
    const handles: Effect[] = stores.map((s) => sub(signal4!(s), add));
    const passes = n([1000, 640, 580]);
    const samples = measure((sample) => {
      const from = sample * passes;
      for (let v = from + 1; v <= from + passes; v++)
        for (let i = 0; i < STORES; i++) write4(stores[i], v);
    });
    rows.push(["write_sub", passes * STORES, samples]);
    for (const each of handles) dispose(each);
  }
  // signal4 over 1000 stores (ops = lookups; each result's `.v` read keeps it used)
  if (want("signalof")) {
    const stores = many(make4);
    const passes = n([5000, 4600, 4200]);
    const samples = measure(() => {
      let sum = 0;
      for (let pass = 0; pass < passes; pass++)
        for (let i = 0; i < STORES; i++) sum = (sum + signal4!(stores[i]).v) & 0xfffff;
      bench.benchSink = sum;
    });
    rows.push(["signalof", passes * STORES, samples]);
  }
  // write_nosub again, last, after an untimed pass of as many writeA calls (key a of the four poly
  // shapes, interleaved; values above any seed, so every write changes it): other shapes' setters
  if (want("write_after")) {
    const polys: Store[] = [];
    for (let i = 0; i < STORES / 4; i++) polys.push(...makePoly(i));
    const passes = n([3600, 2700, 4500]);
    for (let v = 1; v <= passes; v++) for (let i = 0; i < STORES; i++) writeA(polys[i], STORES + v);
    const stores = many(make4);
    const samples = measure((sample) => {
      const from = sample * passes;
      for (let v = from + 1; v <= from + passes; v++)
        for (let i = 0; i < STORES; i++) write4(stores[i], v);
    });
    rows.push(["write_after", passes * STORES, samples]);
  }
  bench.benchSink = sink;
  return rows;
};

/**
 * batch(() => write all four keys of a store) per store, each store with an effect reading all
 * four: one re-run per batch (ops = batches).
 */
export const batchSuite = (
  { make4, sum4, write4, writeB, writeC, writeD }: StoreApi,
  want: CaseFilter,
): Row[] => {
  const rows: Row[] = [];
  if (want("batch4")) {
    const stores = many(make4);
    const effects = stores.map((s) =>
      effect(() => {
        sink = (sink + sum4(s)) & 0xfffff;
      }),
    );
    let current = stores[0];
    let value = 0;
    const body = (): void => {
      write4(current, value);
      writeB(current, value);
      writeC(current, value);
      writeD(current, value);
    };
    const passes = n([320, 230, 300]);
    const samples = measure((sample) => {
      const from = sample * passes;
      for (let v = from + 1; v <= from + passes; v++) {
        value = v;
        for (let i = 0; i < STORES; i++) {
          current = stores[i];
          batch(body);
        }
      }
    });
    rows.push(["batch4", passes * STORES, samples]);
    for (const each of effects) dispose(each);
  }
  bench.benchSink = sink;
  return rows;
};

/**
 * An app-like lifecycle per op: make4, an effect reading a and b, write a, write b (two re-runs),
 * dispose the effect (ops = components).
 */
export const appSuite = (
  { make4, readA, readB, write4, writeB }: StoreApi,
  want: CaseFilter,
): Row[] => {
  const rows: Row[] = [];
  if (want("component")) {
    let current = make4(0);
    const view = (): void => {
      sink = (sink + readA(current) + readB(current)) & 0xfffff;
    };
    const count = n([110_000, 100_000, 100_000]);
    const samples = measure((sample) => {
      const from = sample * count;
      for (let i = from; i < from + count; i++) {
        current = make4(i);
        const e = effect(view);
        write4(current, i + 7);
        writeB(current, i + 8);
        dispose(e);
      }
    });
    rows.push(["component", count, samples]);
  }
  bench.benchSink = sink;
  return rows;
};

/**
 * Bytes per store, untimed: 100k stores made into a holder allocated before the first reading,
 * pinned, then used heap after two full GCs less that reading. Each case runs in a function of its
 * own, twice (a warm-up, then the reading): V8 kept an earlier case's objects alive from a shared
 * function's optimized frame. make4/make16's init literal is garbage by then.
 */
export const memSuite = ({ make4, make16 }: StoreApi, want: CaseFilter): Row[] => {
  const heap = (): number => {
    collect();
    return bench.benchHeap();
  };
  /** Bytes per object: pins `keep` (a global reference, so no engine collects it early), reads. */
  const per = (before: number, objects: number, keep: unknown): number => {
    bench.benchSink = keep;
    const bytes = (heap() - before) / objects;
    bench.benchSink = undefined;
    return bytes;
  };
  const count = n(100_000);
  const cases: [name: string, run: () => number][] = [
    [
      "mem4",
      () => {
        const all = slots(count);
        const before = heap();
        for (let i = 0; i < count; i++) all[i] = make4(i);
        return per(before, count, all);
      },
    ],
    [
      "mem16",
      () => {
        const all = slots(count);
        const before = heap();
        for (let i = 0; i < count; i++) all[i] = make16(i);
        return per(before, count, all);
      },
    ],
  ];
  const rows: Row[] = [];
  for (const [name, run] of cases) {
    if (!want(name)) continue;
    run();
    rows.push([name, 1, [run()]]);
  }
  return rows;
};
