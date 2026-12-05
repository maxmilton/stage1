// The transaction suite's cases: one exported function per group (groups.ts), run on a column's
// adapter through suite.ts's entry. Method (as the store suite's):
// - Each case builds its own signals and subscribers, and makes its transaction callbacks once per
//   case, never per op or sample: what is timed is the transaction and what it publishes.
// - Each case has its own loop code, so no timed call site sees two cases' functions.
// - Every op writes values no earlier op wrote (a counter), so each staged write is a change.
// - Sizes aim at ~12 ms per sample on `transaction` (the base), per engine `[bun, node, chromium]`;
//   rows carry the ops each sample times. `batch`, `lite-batch` and `eager` run repeat_1024_fan32
//   9–21× slower (each write marks 32 subscribers), and `eager` abort_8 makes a second round of writes:
//   their samples run long by design.

// A bench, not library code: loops and short names as the cases read best
// oxlint-disable no-bitwise id-length unicorn/number-literal-case oxclippy/similar-names

import { computed, dispose, effect, get, scope, type Signal } from "stage1/src/signal.ts";
import { measure, n } from "../../tool/hosts/common.ts";
import { bench, type Row } from "../../tool/hosts/globals.ts";
import type { CaseFilter } from "../../tool/suite.ts";
import type { ErrdeferTx, Tx, TxApi } from "./groups.ts";

let sink = 0;
const add = (value: number): void => {
  sink = (sink + value) & 0xfffff;
};

/** `count` of the column's signals, holding 0. */
const signals = (make: TxApi["signal"], count: number): Signal<number>[] =>
  Array.from({ length: count }, () => make(0));

const BOOM = new Error("abort");

/** Staging alone (no subscribers): writes, reads, and aborts. */
export const stageGroup = ({ transaction, signal: make }: TxApi, want: CaseFilter): Row[] => {
  const rows: Row[] = [];
  if (want("write_1")) {
    const [a] = signals(make, 1);
    let x = 0;
    const body = (tx: Tx): void => {
      tx.set(a, x);
    };
    const ops = n([280_000, 250_000, 250_000]);
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) {
        x = (x + 1) & 0xfffff;
        transaction(body);
      }
    });
    rows.push(["write_1", ops, samples]);
  }
  if (want("write_8")) {
    const s = signals(make, 8);
    let x = 0;
    const body = (tx: Tx): void => {
      for (let j = 0; j < 8; j++) tx.set(s[j], x);
    };
    const ops = n([85_000, 90_000, 90_000]);
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) {
        x = (x + 1) & 0xfffff;
        transaction(body);
      }
    });
    rows.push(["write_8", ops, samples]);
  }
  if (want("write_32")) {
    const s = signals(make, 32);
    let x = 0;
    const body = (tx: Tx): void => {
      for (let j = 0; j < 32; j++) tx.set(s[j], x);
    };
    const ops = n([12_000, 20_000, 20_000]);
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) {
        x = (x + 1) & 0xfffff;
        transaction(body);
      }
    });
    rows.push(["write_32", ops, samples]);
  }
  // Read-modify-write: one transactional read of an unstaged signal, then its write
  if (want("rmw_8")) {
    const s = signals(make, 8);
    const body = (tx: Tx): void => {
      for (let j = 0; j < 8; j++) tx.set(s[j], (tx.get(s[j]) + 1) & 0xfffff);
    };
    const ops = n([60_000, 70_000, 70_000]);
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) transaction(body);
    });
    rows.push(["rmw_8", ops, samples]);
  }
  // Reads only, of unstaged signals: the handle and its lookups with nothing to publish
  if (want("read_8")) {
    const s = Array.from({ length: 8 }, (_, j) => make(j));
    const body = (tx: Tx): number => {
      let total = 0;
      for (let j = 0; j < 8; j++) total = (total + tx.get(s[j])) & 0xfffff;
      return total;
    };
    const ops = n([180_000, 180_000, 180_000]);
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) add(transaction(body));
    });
    bench.benchSink = sink;
    rows.push(["read_8", ops, samples]);
  }
  // 8 writes, then a throw: staged columns discard them, `eager` writes them back, `batch` keeps
  // them
  if (want("abort_8")) {
    const s = signals(make, 8);
    let x = 0;
    const body = (tx: Tx): void => {
      for (let j = 0; j < 8; j++) tx.set(s[j], x);
      throw BOOM;
    };
    const ops = n([12_000, 12_000, 12_000]);
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) {
        x = (x + 1) & 0xfffff;
        try {
          transaction(body);
        } catch {
          add(1);
        }
      }
    });
    bench.benchSink = sink;
    rows.push(["abort_8", ops, samples]);
  }
  // A throw before any write: the handle and the throw
  if (want("abort_early")) {
    const body = (): void => {
      throw BOOM;
    };
    const ops = n([20_000, 20_000, 20_000]);
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) {
        try {
          transaction(body);
        } catch {
          add(1);
        }
      }
    });
    bench.benchSink = sink;
    rows.push(["abort_early", ops, samples]);
  }
  return rows;
};

/** Savepoints (no subscribers). */
export const nestGroup = ({ transaction, signal: make }: TxApi, want: CaseFilter): Row[] => {
  const rows: Row[] = [];
  // 4 staged writes, then a savepoint that reads and writes 6, 2 of them the parent's
  if (want("nest_ok_8")) {
    const s = signals(make, 8);
    let x = 0;
    const inner = (tx: Tx): void => {
      for (let j = 2; j < 8; j++) tx.set(s[j], (tx.get(s[j]) + 1) & 0xfffff);
    };
    const body = (tx: Tx): number => {
      for (let j = 0; j < 4; j++) tx.set(s[j], x);
      tx.transaction(inner);
      return tx.get(s[5]);
    };
    const ops = n([30_000, 35_000, 35_000]);
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) {
        x = (x + 1) & 0xfffff;
        add(transaction(body));
      }
    });
    bench.benchSink = sink;
    rows.push(["nest_ok_8", ops, samples]);
  }
  // The same savepoint throws, and its parent catches it
  if (want("nest_abort_8")) {
    const s = signals(make, 8);
    let x = 0;
    const inner = (tx: Tx): void => {
      for (let j = 2; j < 8; j++) tx.set(s[j], x);
      throw BOOM;
    };
    const body = (tx: Tx): number => {
      for (let j = 0; j < 4; j++) tx.set(s[j], x);
      try {
        tx.transaction(inner);
      } catch {
        add(1);
      }
      return tx.get(s[3]);
    };
    const ops = n([12_000, 12_000, 12_000]);
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) {
        x = (x + 1) & 0xfffff;
        add(transaction(body));
      }
    });
    bench.benchSink = sink;
    rows.push(["nest_abort_8", ops, samples]);
  }
  // 16 staged writes, then 16 sibling savepoints of one write each
  if (want("siblings_16")) {
    const s = signals(make, 32);
    let x = 0;
    const inners = Array.from({ length: 16 }, (_, k) => (tx: Tx): void => {
      tx.set(s[16 + k], x);
    });
    const body = (tx: Tx): void => {
      for (let j = 0; j < 16; j++) tx.set(s[j], x);
      for (let j = 0; j < 16; j++) tx.transaction(inners[j]);
    };
    const ops = n([4000, 5000, 5000]);
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) {
        x = (x + 1) & 0xfffff;
        transaction(body);
      }
    });
    rows.push(["siblings_16", ops, samples]);
  }
  // Eight nested savepoints, one write each; the innermost reads all eight
  if (want("deep_8")) {
    const s = signals(make, 8);
    let x = 0;
    const levels: ((tx: Tx) => number)[] = Array.from({ length: 8 }, (_, d) => (tx: Tx): number => {
      tx.set(s[d], (x + d) & 0xfffff);
      if (d < 7) return tx.transaction(levels[d + 1]);
      let total = 0;
      for (let j = 0; j < 8; j++) total = (total + tx.get(s[j])) & 0xfffff;
      return total;
    });
    const ops = n([10_000, 12_000, 12_000]);
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) {
        x = (x + 1) & 0xfffff;
        add(transaction(levels[0]));
      }
    });
    bench.benchSink = sink;
    rows.push(["deep_8", ops, samples]);
  }
  return rows;
};

/** Publishing into subscribers: the column's (`watch`), and stage1's effects and computeds. */
export const publishGroup = (
  { transaction, signal: make, watch }: TxApi,
  want: CaseFilter,
): Row[] => {
  const rows: Row[] = [];
  // One write, one effect
  if (want("pub_one")) {
    const [a] = signals(make, 1);
    const stop = watch(a, add);
    let x = 0;
    const body = (tx: Tx): void => {
      tx.set(a, x);
    };
    const ops = n([120_000, 150_000, 150_000]);
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) {
        x = (x + 1) & 0xfffff;
        transaction(body);
      }
    });
    stop();
    bench.benchSink = sink;
    rows.push(["pub_one", ops, samples]);
  }
  // 8 writes, an effect on each
  if (want("pub_each_8")) {
    const s = signals(make, 8);
    const stops = s.map((t) => watch(t, add));
    let x = 0;
    const body = (tx: Tx): void => {
      for (let j = 0; j < 8; j++) tx.set(s[j], x);
    };
    const ops = n([35_000, 40_000, 40_000]);
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) {
        x = (x + 1) & 0xfffff;
        transaction(body);
      }
    });
    for (const end of stops) end();
    bench.benchSink = sink;
    rows.push(["pub_each_8", ops, samples]);
  }
  // 8 writes, one effect reading all 8 (stage1 only: n/a on lite)
  if (want("pub_shared_8")) {
    const s = signals(make, 8);
    const owner = scope(() => {
      effect(() => {
        let total = 0;
        for (let j = 0; j < 8; j++) total = (total + get(s[j])) & 0xfffff;
        add(total);
      });
    });
    let x = 0;
    const body = (tx: Tx): void => {
      for (let j = 0; j < 8; j++) tx.set(s[j], x);
    };
    const ops = n([50_000, 60_000, 60_000]);
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) {
        x = (x + 1) & 0xfffff;
        transaction(body);
      }
    });
    dispose(owner);
    bench.benchSink = sink;
    rows.push(["pub_shared_8", ops, samples]);
  }
  // a → b, c → d → effect: one write (stage1 only: n/a on lite)
  if (want("pub_diamond")) {
    const [a] = signals(make, 1);
    const owner = scope(() => {
      const b = computed(() => (get(a) + 1) & 0xfffff);
      const c = computed(() => (get(a) * 2) & 0xfffff);
      const d = computed(() => (get(b) + get(c)) & 0xfffff);
      effect(() => {
        add(get(d));
      });
    });
    let x = 0;
    const body = (tx: Tx): void => {
      tx.set(a, x);
    };
    const ops = n([60_000, 70_000, 70_000]);
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) {
        x = (x + 1) & 0xfffff;
        transaction(body);
      }
    });
    dispose(owner);
    bench.benchSink = sink;
    rows.push(["pub_diamond", ops, samples]);
  }
  // 128 writes to one signal that one effect reads: staging publishes the last only
  if (want("repeat_128")) {
    const [a] = signals(make, 1);
    const stop = watch(a, add);
    let x = 0;
    const body = (tx: Tx): void => {
      for (let j = 0; j < 128; j++) {
        x = (x + 1) & 0xfffff;
        tx.set(a, x);
      }
    };
    const ops = n([10_000, 10_000, 10_000]);
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) transaction(body);
    });
    stop();
    bench.benchSink = sink;
    rows.push(["repeat_128", ops, samples]);
  }
  // 1024 writes to one signal that 32 effects read: a batch marks the 32 at every write
  if (want("repeat_1024_fan32")) {
    const [a] = signals(make, 1);
    const stops = Array.from({ length: 32 }, () => watch(a, add));
    let x = 0;
    const body = (tx: Tx): void => {
      for (let j = 0; j < 1024; j++) {
        x = (x + 1) & 0xfffff;
        tx.set(a, x);
      }
    };
    const ops = n([1000, 1000, 1000]);
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) transaction(body);
    });
    for (const end of stops) end();
    bench.benchSink = sink;
    rows.push(["repeat_1024_fan32", ops, samples]);
  }
  return rows;
};

/** Many distinct staged signals (no subscribers): the lookups' scaling. */
export const scaleGroup = ({ transaction, signal: make }: TxApi, want: CaseFilter): Row[] => {
  const rows: Row[] = [];
  if (want("write_128")) {
    const s = signals(make, 128);
    let x = 0;
    const body = (tx: Tx): void => {
      for (let j = 0; j < 128; j++) tx.set(s[j], x);
    };
    const ops = n([2500, 3000, 3000]);
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) {
        x = (x + 1) & 0xfffff;
        transaction(body);
      }
    });
    rows.push(["write_128", ops, samples]);
  }
  if (want("write_1024")) {
    const s = signals(make, 1024);
    let x = 0;
    const body = (tx: Tx): void => {
      for (let j = 0; j < 1024; j++) tx.set(s[j], x);
    };
    const ops = n([120, 180, 180]);
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) {
        x = (x + 1) & 0xfffff;
        transaction(body);
      }
    });
    rows.push(["write_1024", ops, samples]);
  }
  return rows;
};

/** An errdefer fn: counts its runs. */
const done = (): void => {
  add(1);
};

/**
 * Compensation (n/a unless the column's meta has `errdefer`): registering fns with `tx.errdefer`,
 * dropping them on return, and running them on a throw.
 */
export const errdeferGroup = ({ transaction, signal: make }: TxApi, want: CaseFilter): Row[] => {
  const rows: Row[] = [];
  const run = transaction as <R>(fn: (tx: ErrdeferTx) => R) => R;
  // One fn and one write; the transaction returns, so the fn is dropped
  if (want("ed_ok_1")) {
    const [a] = signals(make, 1);
    let x = 0;
    const body = (tx: ErrdeferTx): void => {
      tx.errdefer(done);
      tx.set(a, x);
    };
    const ops = n([200_000, 150_000, 250_000]);
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) {
        x = (x + 1) & 0xfffff;
        run(body);
      }
    });
    rows.push(["ed_ok_1", ops, samples]);
  }
  // 8 fns and 8 writes; the transaction returns
  if (want("ed_ok_8")) {
    const s = signals(make, 8);
    let x = 0;
    const body = (tx: ErrdeferTx): void => {
      for (let j = 0; j < 8; j++) {
        tx.errdefer(done);
        tx.set(s[j], x);
      }
    };
    const ops = n([75_000, 75_000, 90_000]);
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) {
        x = (x + 1) & 0xfffff;
        run(body);
      }
    });
    rows.push(["ed_ok_8", ops, samples]);
  }
  // 8 fns and 8 writes, then a throw: the writes discarded, the 8 fns run
  if (want("ed_abort_8")) {
    const s = signals(make, 8);
    let x = 0;
    const body = (tx: ErrdeferTx): void => {
      for (let j = 0; j < 8; j++) {
        tx.errdefer(done);
        tx.set(s[j], x);
      }
      throw BOOM;
    };
    const ops = n([25_000, 25_000, 45_000]);
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) {
        x = (x + 1) & 0xfffff;
        try {
          run(body);
        } catch {
          add(1);
        }
      }
    });
    bench.benchSink = sink;
    rows.push(["ed_abort_8", ops, samples]);
  }
  // 4 writes and 2 fns, then a savepoint of 4 writes and 4 fns that throws: its fns run, and its
  // parent catches it and returns
  if (want("ed_nest_abort_8")) {
    const s = signals(make, 8);
    let x = 0;
    const inner = (tx: ErrdeferTx): void => {
      for (let j = 4; j < 8; j++) {
        tx.errdefer(done);
        tx.set(s[j], x);
      }
      throw BOOM;
    };
    const body = (tx: ErrdeferTx): number => {
      for (let j = 0; j < 4; j++) tx.set(s[j], x);
      tx.errdefer(done);
      tx.errdefer(done);
      try {
        tx.transaction(inner);
      } catch {
        add(1);
      }
      return tx.get(s[3]);
    };
    const ops = n([20_000, 14_000, 35_000]);
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) {
        x = (x + 1) & 0xfffff;
        add(run(body));
      }
    });
    bench.benchSink = sink;
    rows.push(["ed_nest_abort_8", ops, samples]);
  }
  return rows;
};
