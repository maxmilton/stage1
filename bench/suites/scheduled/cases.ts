// The scheduled suite's cases: one exported function per group (groups.ts), run on a column's
// adapter through suite.ts's entry. Method, as the store suite's:
// - One op is one window: K writes, then the scheduler's drain (`effect` and `sub` run fn on each
//   write; their drain finds nothing). life rows are per runner, mem rows bytes per runner.
// - Every column gets the same manual scheduler: jobs go into a preallocated array and `drain` runs
//   them in-process, so the numbers are the reactive core's, not the event loop's.
// - Each case builds its own signals and runners, once per case, never per sample, and has its
//   own loop code, so no timed call site sees two cases' functions. Values written grow across
//   samples, so no write is a no-op.
// - Runners are made after a drain and the case drains once before timing: `composed` runs its
//   first fn at a drain, the other forms at once.
// - Sizes aim at ~10 ms per sample on `effect` per engine `[bun, node, chromium]` (dispose_*: their
//   timed part ~2 ms, as their untimed creation is most of the wall), set from a smoke run's per-op
//   times on a 2-vCPU VM, so full-size samples run up to that.

// A bench, not library code: loops and short names as the cases read best
// oxlint-disable no-bitwise id-length unicorn/number-literal-case typescript/no-non-null-assertion
// oxlint-disable unicorn/consistent-function-scoping no-continue no-loop-func

import { collect, measure, measureParts, n } from "../../tool/hosts/common.ts";
import { bench, type Row } from "../../tool/hosts/globals.ts";
import type { CaseFilter } from "../../tool/suite.ts";
import type { Handle, ScheduledApi, Source } from "./groups.ts";

let sink = 0;
const add = (value: number): void => {
  sink = (sink + value) & 0xfffff;
};

/** At least the most jobs a case queues before a drain (mem's runners, composed's first runs). */
const CAPACITY = 1 << 17;
/** What an empty job slot holds. */
const idle = add as () => void;
const jobs: (() => void)[] = Array.from({ length: CAPACITY }, () => idle);
let queued = 0;
const schedule = (run: () => void): void => {
  jobs[queued++] = run;
};
/** Runs the queued jobs (the count is read at each step: a job may queue another). */
const drain = (): void => {
  for (let i = 0; i < queued; i++) jobs[i]();
  queued = 0;
};

/** Runners per repetition of the life cases. */
const RUNNERS = 1000;
/** Runners of one signal in fan-out cases. */
const FAN = 256;

/** `count` signals of `api`, values 0…count-1. */
const signals = ({ signal }: ScheduledApi, count: number): Source[] =>
  Array.from({ length: count }, (_, i) => signal(i));

/** A holder of `count` handles, filled by index (it never grows). */
const holder = (count: number): Handle[] => Array.from({ length: count }, () => jobs as Handle);

export const windowGroup = (api: ScheduledApi, want: CaseFilter): Row[] => {
  const { get, set, batch, drop } = api;
  const observe = api.observe!;
  const rows: Row[] = [];
  if (want("d1_k1")) {
    const reps = n([160_000, 250_000, 220_000]);
    const [a] = signals(api, 1);
    const h = observe(
      () => {
        sink = (sink + get(a)) & 0xfffff;
      },
      schedule,
      [a],
    );
    drain();
    let t = 100;
    const samples = measure(() => {
      for (let r = 0; r < reps; r++) {
        set(a, ++t);
        drain();
      }
    });
    drop(h);
    rows.push(["d1_k1", reps, samples]);
  }
  if (want("d4_k8")) {
    const reps = n([15_000, 7300, 7900]);
    const sources = signals(api, 4);
    const h = observe(
      () => {
        let sum = 0;
        for (let i = 0; i < 4; i++) sum = (sum + get(sources[i])) & 0xfffff;
        sink = (sink + sum) & 0xfffff;
      },
      schedule,
      sources,
    );
    drain();
    let t = 100;
    const samples = measure(() => {
      for (let r = 0; r < reps; r++) {
        for (let k = 0; k < 8; k++) set(sources[k & 3], ++t);
        drain();
      }
    });
    drop(h);
    rows.push(["d4_k8", reps, samples]);
  }
  if (want("d16_k64")) {
    const reps = n([670, 980, 310]);
    const sources = signals(api, 16);
    const h = observe(
      () => {
        let sum = 0;
        for (let i = 0; i < 16; i++) sum = (sum + get(sources[i])) & 0xfffff;
        sink = (sink + sum) & 0xfffff;
      },
      schedule,
      sources,
    );
    drain();
    let t = 100;
    const samples = measure(() => {
      for (let r = 0; r < reps; r++) {
        for (let k = 0; k < 64; k++) set(sources[k & 15], ++t);
        drain();
      }
    });
    drop(h);
    rows.push(["d16_k64", reps, samples]);
  }
  if (want("d64_k64")) {
    const reps = n([240, 330, 100]);
    const sources = signals(api, 64);
    const h = observe(
      () => {
        let sum = 0;
        for (let i = 0; i < 64; i++) sum = (sum + get(sources[i])) & 0xfffff;
        sink = (sink + sum) & 0xfffff;
      },
      schedule,
      sources,
    );
    drain();
    let t = 100;
    const samples = measure(() => {
      for (let r = 0; r < reps; r++) {
        for (let k = 0; k < 64; k++) set(sources[k], ++t);
        drain();
      }
    });
    drop(h);
    rows.push(["d64_k64", reps, samples]);
  }
  if (want("comp4_k64")) {
    const reps = n([330, 740, 430]);
    const sources = signals(api, 4);
    const makeComputed = api.computed!;
    const computeds = sources.map((s) => makeComputed(() => get(s) * 2));
    const h = observe(
      () => {
        let sum = 0;
        for (let i = 0; i < 4; i++) sum = (sum + get(computeds[i])) & 0xfffff;
        sink = (sink + sum) & 0xfffff;
      },
      schedule,
      computeds,
    );
    drain();
    let t = 100;
    const samples = measure(() => {
      for (let r = 0; r < reps; r++) {
        for (let k = 0; k < 64; k++) set(sources[k & 3], ++t);
        drain();
      }
    });
    drop(h);
    for (const c of computeds) drop(c);
    rows.push(["comp4_k64", reps, samples]);
  }
  if (want("batch16_k64")) {
    const reps = n([6900, 8000, 11_000]);
    const sources = signals(api, 16);
    const h = observe(
      () => {
        let sum = 0;
        for (let i = 0; i < 16; i++) sum = (sum + get(sources[i])) & 0xfffff;
        sink = (sink + sum) & 0xfffff;
      },
      schedule,
      sources,
    );
    drain();
    let t = 100;
    const writes = (): void => {
      for (let k = 0; k < 64; k++) set(sources[k & 15], ++t);
    };
    const samples = measure(() => {
      for (let r = 0; r < reps; r++) {
        batch(writes);
        drain();
      }
    });
    drop(h);
    rows.push(["batch16_k64", reps, samples]);
  }
  if (want("fn2000_k8")) {
    const reps = n([96, 53, 120]);
    const sources = signals(api, 4);
    const h = observe(
      () => {
        let v = 0;
        for (let i = 0; i < 4; i++) v = (v + get(sources[i])) & 0xfffff;
        for (let i = 0; i < 2000; i++) v = (v * 31 + i) % 1_000_003;
        sink = (sink + v) & 0xfffff;
      },
      schedule,
      sources,
    );
    drain();
    let t = 100;
    const samples = measure(() => {
      for (let r = 0; r < reps; r++) {
        for (let k = 0; k < 8; k++) set(sources[k & 3], ++t);
        drain();
      }
    });
    drop(h);
    rows.push(["fn2000_k8", reps, samples]);
  }
  if (want("dyn_k8")) {
    const reps = n([11_000, 14_000, 6000]);
    const [flag, left, right] = signals(api, 3);
    const h = observe(
      () => {
        sink = (sink + (get(flag) & 1 ? get(left) : get(right))) & 0xfffff;
      },
      schedule,
      [flag, left, right],
    );
    drain();
    // flag starts at 0: fn reads right
    let f = 0;
    let t = 100;
    const samples = measure(() => {
      for (let r = 0; r < reps; r++) {
        for (let k = 0; k < 8; k++) {
          if (k & 1) set(flag, (f = (f + 1) & 0xfffff));
          else set(f & 1 ? left : right, ++t);
        }
        drain();
      }
    });
    drop(h);
    rows.push(["dyn_k8", reps, samples]);
  }
  if (want("nest_k8")) {
    const reps = n([1400, 1600, 870]);
    const [a, b] = signals(api, 2);
    const effect = api.effect!;
    const h = observe(
      () => {
        const v = get(a);
        for (let i = 0; i < 4; i++) {
          effect(() => {
            sink = (sink + v + get(b)) & 0xfffff;
          });
        }
      },
      schedule,
      [a],
    );
    drain();
    let t = 100;
    const samples = measure(() => {
      for (let r = 0; r < reps; r++) {
        for (let k = 0; k < 8; k++) set(a, ++t);
        drain();
      }
    });
    drop(h);
    rows.push(["nest_k8", reps, samples]);
  }
  bench.benchSink = sink;
  return rows;
};

export const fanoutGroup = (api: ScheduledApi, want: CaseFilter): Row[] => {
  const { get, set, drop } = api;
  const observe = api.observe!;
  const rows: Row[] = [];
  if (want("fan256_k1")) {
    const reps = n([370, 1100, 1100]);
    const [a] = signals(api, 1);
    const fn = (): void => {
      sink = (sink + get(a)) & 0xfffff;
    };
    const all = holder(FAN);
    for (let i = 0; i < FAN; i++) all[i] = observe(fn, schedule, [a]);
    drain();
    let t = 100;
    const samples = measure(() => {
      for (let r = 0; r < reps; r++) {
        set(a, ++t);
        drain();
      }
    });
    for (const h of all) drop(h);
    rows.push(["fan256_k1", reps, samples]);
  }
  if (want("fan256_k64")) {
    const reps = n([10, 19, 19]);
    const [a] = signals(api, 1);
    const fn = (): void => {
      sink = (sink + get(a)) & 0xfffff;
    };
    const all = holder(FAN);
    for (let i = 0; i < FAN; i++) all[i] = observe(fn, schedule, [a]);
    drain();
    let t = 100;
    const samples = measure(() => {
      for (let r = 0; r < reps; r++) {
        for (let k = 0; k < 64; k++) set(a, ++t);
        drain();
      }
    });
    for (const h of all) drop(h);
    rows.push(["fan256_k64", reps, samples]);
  }
  bench.benchSink = sink;
  return rows;
};

export const subGroup = (api: ScheduledApi, want: CaseFilter): Row[] => {
  const { set, drop, observeSub } = api;
  const rows: Row[] = [];
  if (want("sub_k1")) {
    const reps = n([190_000, 270_000, 120_000]);
    const [a] = signals(api, 1);
    const h = observeSub(a, add, schedule);
    drain();
    let t = 100;
    const samples = measure(() => {
      for (let r = 0; r < reps; r++) {
        set(a, ++t);
        drain();
      }
    });
    drop(h);
    rows.push(["sub_k1", reps, samples]);
  }
  if (want("sub_k64")) {
    const reps = n([4300, 1700, 1700]);
    const [a] = signals(api, 1);
    const h = observeSub(a, add, schedule);
    drain();
    let t = 100;
    const samples = measure(() => {
      for (let r = 0; r < reps; r++) {
        for (let k = 0; k < 64; k++) set(a, ++t);
        drain();
      }
    });
    drop(h);
    rows.push(["sub_k64", reps, samples]);
  }
  if (want("sub_k1024")) {
    const reps = n([340, 490, 470]);
    const [a] = signals(api, 1);
    const h = observeSub(a, add, schedule);
    drain();
    let t = 100;
    const samples = measure(() => {
      for (let r = 0; r < reps; r++) {
        for (let k = 0; k < 1024; k++) set(a, ++t);
        drain();
      }
    });
    drop(h);
    rows.push(["sub_k1024", reps, samples]);
  }
  if (want("subfan256_k1")) {
    const reps = n([1200, 660, 1000]);
    const [a] = signals(api, 1);
    const all = holder(FAN);
    for (let i = 0; i < FAN; i++) all[i] = observeSub(a, add, schedule);
    drain();
    let t = 100;
    const samples = measure(() => {
      for (let r = 0; r < reps; r++) {
        set(a, ++t);
        drain();
      }
    });
    for (const h of all) drop(h);
    rows.push(["subfan256_k1", reps, samples]);
  }
  if (want("subfan256_k64")) {
    const reps = n([27, 16, 14]);
    const [a] = signals(api, 1);
    const all = holder(FAN);
    for (let i = 0; i < FAN; i++) all[i] = observeSub(a, add, schedule);
    drain();
    let t = 100;
    const samples = measure(() => {
      for (let r = 0; r < reps; r++) {
        for (let k = 0; k < 64; k++) set(a, ++t);
        drain();
      }
    });
    for (const h of all) drop(h);
    rows.push(["subfan256_k64", reps, samples]);
  }
  if (want("subfn2000_k8")) {
    const reps = n([110, 110, 120]);
    const [a] = signals(api, 1);
    const h = observeSub(
      a,
      (value) => {
        let v = value & 0xfffff;
        for (let i = 0; i < 2000; i++) v = (v * 31 + i) % 1_000_003;
        sink = (sink + v) & 0xfffff;
      },
      schedule,
    );
    drain();
    let t = 100;
    const samples = measure(() => {
      for (let r = 0; r < reps; r++) {
        for (let k = 0; k < 8; k++) set(a, ++t);
        drain();
      }
    });
    drop(h);
    rows.push(["subfn2000_k8", reps, samples]);
  }
  bench.benchSink = sink;
  return rows;
};

/**
 * RUNNERS runners of one signal per repetition, made then dropped; rows time one side (ops =
 * runners).
 */
export const lifeGroup = (api: ScheduledApi, want: CaseFilter): Row[] => {
  const { get, drop, observeSub } = api;
  const rows: Row[] = [];
  if (want("create_effect")) {
    const reps = n([80, 130, 140]);
    const observe = api.observe!;
    const [a] = signals(api, 1);
    const dependencies = [a];
    const fn = (): void => {
      sink = (sink + get(a)) & 0xfffff;
    };
    const all = holder(RUNNERS);
    const samples = measureParts(() => {
      let ms = 0;
      for (let p = 0; p < reps; p++) {
        const start = performance.now();
        for (let i = 0; i < RUNNERS; i++) all[i] = observe(fn, schedule, dependencies);
        ms += performance.now() - start;
        // composed's first runs, never drained
        queued = 0;
        for (let i = 0; i < RUNNERS; i++) drop(all[i]);
      }
      return ms;
    });
    rows.push(["create_effect", reps * RUNNERS, samples]);
  }
  if (want("dispose_effect")) {
    const reps = n([120, 120, 150]);
    const observe = api.observe!;
    const [a] = signals(api, 1);
    const dependencies = [a];
    const fn = (): void => {
      sink = (sink + get(a)) & 0xfffff;
    };
    const all = holder(RUNNERS);
    const samples = measureParts(() => {
      let ms = 0;
      for (let p = 0; p < reps; p++) {
        for (let i = 0; i < RUNNERS; i++) all[i] = observe(fn, schedule, dependencies);
        queued = 0;
        const start = performance.now();
        for (let i = 0; i < RUNNERS; i++) drop(all[i]);
        ms += performance.now() - start;
      }
      return ms;
    });
    rows.push(["dispose_effect", reps * RUNNERS, samples]);
  }
  if (want("create_sub")) {
    const reps = n([84, 100, 58]);
    const [a] = signals(api, 1);
    const all = holder(RUNNERS);
    const samples = measureParts(() => {
      let ms = 0;
      for (let p = 0; p < reps; p++) {
        const start = performance.now();
        for (let i = 0; i < RUNNERS; i++) all[i] = observeSub(a, add, schedule);
        ms += performance.now() - start;
        for (let i = 0; i < RUNNERS; i++) drop(all[i]);
      }
      return ms;
    });
    rows.push(["create_sub", reps * RUNNERS, samples]);
  }
  if (want("dispose_sub")) {
    const reps = n([150, 150, 100]);
    const [a] = signals(api, 1);
    const all = holder(RUNNERS);
    const samples = measureParts(() => {
      let ms = 0;
      for (let p = 0; p < reps; p++) {
        for (let i = 0; i < RUNNERS; i++) all[i] = observeSub(a, add, schedule);
        const start = performance.now();
        for (let i = 0; i < RUNNERS; i++) drop(all[i]);
        ms += performance.now() - start;
      }
      return ms;
    });
    rows.push(["dispose_sub", reps * RUNNERS, samples]);
  }
  bench.benchSink = sink;
  return rows;
};

/** Bytes per runner of one signal, retained (drained once: each in its resting state). */
export const memGroup = (api: ScheduledApi, want: CaseFilter): Row[] => {
  const { get, drop, observeSub } = api;
  const heap = (): number => {
    collect();
    return bench.benchHeap();
  };
  const count = Math.min(CAPACITY, n(100_000));
  const [a] = signals(api, 1);
  const dependencies = [a];
  const fn = (): void => {
    sink = (sink + get(a)) & 0xfffff;
  };
  /**
   * Bytes per runner: pins `all` (a global reference, so no engine collects it early), reads the
   * heap.
   */
  const per = (all: Handle[], before: number): number => {
    bench.benchSink = all;
    const bytes = (heap() - before) / count;
    bench.benchSink = undefined;
    for (let i = 0; i < count; i++) drop(all[i]);
    return bytes;
  };
  const cases: [name: string, run: () => number][] = [
    [
      "mem_effect",
      () => {
        const observe = api.observe!;
        // A new holder and emptied jobs per run (a composition's first run queues a job), so the
        // last run's runners are garbage before `before`
        const all = holder(count);
        jobs.fill(idle);
        const before = heap();
        for (let i = 0; i < count; i++) all[i] = observe(fn, schedule, dependencies);
        drain();
        return per(all, before);
      },
    ],
    [
      "mem_sub",
      () => {
        const all = holder(count);
        jobs.fill(idle);
        const before = heap();
        for (let i = 0; i < count; i++) all[i] = observeSub(a, add, schedule);
        drain();
        return per(all, before);
      },
    ],
  ];
  const rows: Row[] = [];
  for (const [name, run] of cases) {
    if (!want(name)) continue;
    run();
    rows.push([name, 1, [run()]]);
  }
  bench.benchSink = sink;
  return rows;
};
