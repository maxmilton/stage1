// The lease suite's cases: one exported function per group (groups.ts), run on a column's adapter
// through suite.ts's entry. Method (as the store suite's):
// - Each case builds its own leases, providers and signals; callbacks the core sees are made once
//   per case, never per sample.
// - Each case has its own loop code, so no timed call site sees two cases' functions.
// - Starts and inits are trivial or stage1-only work (no timers, sockets or DOM): what is timed is
//   the lease and the ownership it composes with.
// - Sizes aim at ~12 ms per sample on `lease` (the base), per engine `[bun, node, chromium]`; rows
//   carry the ops each sample times. `noshare` runs shared_m100 ~25× slower (a computed per
//   consumer): its samples run long by design.

// A bench, not library code: loops and short names as the cases read best
// oxlint-disable no-bitwise id-length unicorn/consistent-function-scoping no-empty-function
// oxlint-disable unicorn/number-literal-case oxclippy/similar-names

import {
  computed,
  defer,
  dispose,
  effect,
  get,
  type Scope,
  scope,
  set,
  signal,
} from "stage1/src/signal.ts";
import { collect, measure, n } from "../../tool/hosts/common.ts";
import { bench, type Row } from "../../tool/hosts/globals.ts";
import type { CaseFilter } from "../../tool/suite.ts";
import type { LeaseApi } from "./groups.ts";

let sink = 0;
const add = (value: number): void => {
  sink = (sink + value) & 0xfffff;
};
const stopped = (): void => {
  sink = (sink + 1) & 0xfffff;
};

/** A deliberately expensive pure function of one value (256 adds). */
const expensive = (value: number): number => {
  let total = 0;
  for (let j = 0; j < 256; j++) total = (total + ((value + j) & 7)) & 0xfffff;
  return total;
};

/** Lease only (no owners): ops = acquire + release pairs. */
export const hotGroup = ({ lease }: LeaseApi, want: CaseFilter): Row[] => {
  const rows: Row[] = [];
  // Another holder keeps the resource running: each pair only counts
  if (want("acquire_running")) {
    const acquire = lease(() => stopped);
    const held = acquire();
    const ops = n([9_000_000, 4_000_000, 4_000_000]);
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) acquire()();
    });
    held();
    bench.benchSink = sink;
    rows.push(["acquire_running", ops, samples]);
  }
  // Each pair starts and stops a generation (a trivial start)
  if (want("cycle")) {
    const acquire = lease(() => stopped);
    const ops = n([5_000_000, 4_000_000, 4_000_000]);
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) acquire()();
    });
    bench.benchSink = sink;
    rows.push(["cycle", ops, samples]);
  }
  // 1024 independent leases, each with its own start and cleanup closures, started and stopped in
  // turn: the start and cleanup calls are megamorphic
  if (want("cycle_1024")) {
    const acquires = Array.from({ length: 1024 }, (_, k) =>
      lease(() => () => {
        add(k);
      }),
    );
    const ops = n([550_000, 300_000, 300_000]);
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) acquires[i & 1023]()();
    });
    bench.benchSink = sink;
    rows.push(["cycle_1024", ops, samples]);
  }
  return rows;
};

/** A generation that makes a computed and an effect over `input` (producer work). */
const producer = (input: ReturnType<typeof signal<number>>) => (): void => {
  const c = computed(() => get(input) * 2);
  effect(() => {
    add(get(c));
  });
};

/**
 * Consumers (a scope holding a lease and an effect reading `input`) made and disposed while another
 * holder keeps the resource running: ops = consumers.
 */
export const consumerGroup = ({ leaseScope }: LeaseApi, want: CaseFilter): Row[] => {
  const rows: Row[] = [];
  if (want("consumer_defer")) {
    const input = signal(1);
    const provider = scope(() => {});
    const acquire = leaseScope(provider, producer(input));
    const held = acquire();
    const body = (): void => {
      defer(acquire());
      effect(() => {
        add(get(input));
      });
    };
    const ops = n([65_000, 80_000, 80_000]);
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) dispose(scope(body));
    });
    held();
    dispose(provider);
    bench.benchSink = sink;
    rows.push(["consumer_defer", ops, samples]);
  }
  // The same with `scope(acquire)`: a scope of its own holds the lease
  if (want("consumer_scope")) {
    const input = signal(1);
    const provider = scope(() => {});
    const acquire = leaseScope(provider, producer(input));
    const held = acquire();
    const body = (): void => {
      scope(acquire);
      effect(() => {
        add(get(input));
      });
    };
    const ops = n([60_000, 75_000, 75_000]);
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) dispose(scope(body));
    });
    held();
    dispose(provider);
    bench.benchSink = sink;
    rows.push(["consumer_scope", ops, samples]);
  }
  // 256 consumers made, then disposed newest first: the first starts the resource, the last stops it
  if (want("concurrent256")) {
    const input = signal(1);
    const provider = scope(() => {});
    const acquire = leaseScope(provider, producer(input));
    const body = (): void => {
      defer(acquire());
      effect(() => {
        add(get(input));
      });
    };
    const live: Scope[] = Array.from({ length: 256 }, () => provider);
    const batches = n([220, 270, 270]);
    const samples = measure(() => {
      for (let b = 0; b < batches; b++) {
        for (let j = 0; j < 256; j++) live[j] = scope(body);
        for (let j = 255; j >= 0; j--) dispose(live[j]);
      }
    });
    dispose(provider);
    bench.benchSink = sink;
    rows.push(["concurrent256", batches * 256, samples]);
  }
  return rows;
};

/** Generations with reactive work, and one expensive computed shared by 100 consumers. */
export const generationGroup = ({ leaseScope }: LeaseApi, want: CaseFilter): Row[] => {
  const rows: Row[] = [];
  // 0 → 1 → 0: each pair makes and disposes a generation (a computed and an effect): ops = pairs
  if (want("generation")) {
    const input = signal(1);
    const provider = scope(() => {});
    const acquire = leaseScope(provider, producer(input));
    const ops = n([48_000, 80_000, 80_000]);
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) acquire()();
    });
    dispose(provider);
    bench.benchSink = sink;
    rows.push(["generation", ops, samples]);
  }
  // One expensive computed per generation, read by 100 consumer effects; ops = source writes
  // (`noshare` makes one generation, so one computed, per consumer)
  if (want("shared_m100")) {
    const source = signal(1);
    const provider = scope(() => {});
    let current: ReturnType<typeof computed<number>> | undefined;
    const acquire = leaseScope(provider, () => {
      const c = computed(() => expensive(get(source)));
      current = c;
      return () => {
        if (current === c) current = undefined;
      };
    });
    const consumers = Array.from({ length: 100 }, () =>
      scope(() => {
        defer(acquire());
        const c = current ?? computed(() => 0);
        effect(() => {
          add(get(c));
        });
      }),
    );
    const ops = n([11_000, 9000, 9000]);
    let value = 1;
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) set(source, ++value);
    });
    for (const c of consumers) dispose(c);
    dispose(provider);
    bench.benchSink = sink;
    rows.push(["shared_m100", ops, samples]);
  }
  return rows;
};

/** Bytes held per live consumer (a scope with a lease and an effect); ops 1. */
export const memGroup = ({ leaseScope }: LeaseApi, want: CaseFilter): Row[] => {
  const rows: Row[] = [];
  if (!want("mem_consumer")) return rows;
  const heap = (): number => {
    collect();
    return bench.benchHeap();
  };
  const input = signal(1);
  const provider = scope(() => {});
  const acquire = leaseScope(provider, producer(input));
  const body = (): void => {
    defer(acquire());
    effect(() => {
      add(get(input));
    });
  };
  const count = n(20_000);
  const run = (): number => {
    const all: Scope[] = Array.from({ length: count }, () => provider);
    const before = heap();
    for (let i = 0; i < count; i++) all[i] = scope(body);
    bench.benchSink = all;
    const bytes = (heap() - before) / count;
    bench.benchSink = undefined;
    for (const s of all) dispose(s);
    return bytes;
  };
  run();
  rows.push(["mem_consumer", 1, [run()]]);
  dispose(provider);
  return rows;
};
