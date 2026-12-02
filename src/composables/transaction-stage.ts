// A transaction's handle: staged signal writes, shared by stage1's transaction (./transaction.ts)
// and stage1/lite's (../lite/composables/transaction.ts), which publish what it staged through
// their own `batch` and `set`. It uses no core internals: it reads a signal's `.v`, so it works on
// either tier's signals, and ordinary reads and writes run exactly as they do without it.
//
// A handle's staged writes are two parallel arrays: `k`, the signals, in the order of each one's
// first staged write, and `v`, their values at the same indexes. `k` is undefined once the handle's
// transaction or savepoint has ended, and while one of its savepoints runs: a stale handle then
// throws (development builds say why; production ones throw the TypeError of the missing array,
// which costs nothing). A savepoint shares its parent's `k` and stages into a copy of its `v`: when
// it returns, its parent takes the copy; when it throws, `k` is cut back to its parent's length and
// the parent keeps its own `v`.
//
// Arrays searched with indexOf, keys apart from values (a dense scan over signals only, and no
// special case for a staged value that is itself a signal): per transaction one handle and two
// small arrays, and the fastest lookups for the 1 to 32 signals a transaction usually stages (a
// Map is 1.3 to 3.3 times slower at 8). Lookups are linear, so staging n distinct signals costs
// O(n²): a Map is faster from about 128 staged signals on V8, and from between 128 and 1024 on JSC
// (bench/suites/transaction).
//
// Short names, `as` casts and a class without modifiers are deliberate (bytes), as in ../signal.ts;
// slice() copies faster than a spread on old engines; `< 0` is shorter than `=== -1`; dev checks
// read process.env and sit at the end:
// oxlint-disable id-length node/no-process-env no-use-before-define unicorn/prefer-spread no-multi-assign
// oxlint-disable typescript/explicit-member-accessibility typescript/non-nullable-type-assertion-style
// oxlint-disable unicorn/consistent-existence-index-check

import { report } from "../dev.ts";

/** Excludes statically known thenables; transaction callbacks must return synchronously. */
export type Sync<R> = R extends { then: (...args: never[]) => unknown } ? never : R;

/** Minimal signal storage shape shared by both tiers; public Transaction types retain their brands. */
interface SignalStorage {
  readonly v: unknown;
}

/** A transaction's handle; a class, so its methods are shared and a handle is one small object. */
export class TransactionStage {
  /** Staged signals; undefined once closed and while a savepoint runs. */
  declare k: SignalStorage[] | undefined;
  /** Their staged values, at the same indexes; undefined once closed. */
  declare v: unknown[] | undefined;
  constructor(k: SignalStorage[], v: unknown[]) {
    this.k = k;
    this.v = v;
  }
  get(source: SignalStorage): unknown {
    if (process.env.NODE_ENV !== "production" && this.k === undefined) checkClosed();
    const i = (this.k as SignalStorage[]).indexOf(source);
    return i < 0 ? source.v : (this.v as unknown[])[i];
  }
  set(signal: SignalStorage, value: unknown): void {
    if (process.env.NODE_ENV !== "production" && this.k === undefined) checkClosed();
    const k = this.k as SignalStorage[];
    const i = k.indexOf(signal);
    // A new signal's value goes at the end: `k` and `v` are always the same length
    (this.v as unknown[])[i < 0 ? k.push(signal) - 1 : i] = value;
  }
  savepoint(fn: (tx: TransactionStage) => unknown): unknown {
    if (process.env.NODE_ENV !== "production" && this.k === undefined) checkClosed();
    const k = this.k as SignalStorage[];
    const tx = new TransactionStage(k, (this.v as unknown[]).slice());
    this.k = undefined;
    try {
      const result = fn(tx);
      if (process.env.NODE_ENV !== "production") checkSyncResult(result);
      this.v = tx.v;
      return result;
    } finally {
      // `v` is the savepoint's when it returned and this handle's own when it threw, so this drops
      // only the signals a thrown savepoint added
      k.length = (this.v as unknown[]).length;
      this.k = k;
      tx.k = tx.v = undefined;
    }
  }
}

// ── Development checks ───────────────────────────────────────────────────────────────

/** Dev builds only: a handle used after it closed, or while one of its savepoints runs. */
const checkClosed = (): never =>
  report(
    "critical",
    "a transaction handle used after its transaction or savepoint ended, or while one of its savepoints runs (use the savepoint's handle)",
  );

/** Dev builds only: throws for a callback's thenable result, before anything is published. */
export const checkSyncResult = (result: unknown): void => {
  if (
    result !== null
    && (typeof result === "object" || typeof result === "function")
    && typeof (result as { then?: unknown }).then === "function"
  ) {
    report(
      "critical",
      "a transaction or savepoint callback returned a promise; transactions are synchronous, so its staged writes were discarded",
    );
  }
};
