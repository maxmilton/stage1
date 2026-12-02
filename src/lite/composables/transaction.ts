// transaction for stage1/lite: the same staged signal-write transaction as stage1's
// (../../composables/transaction.ts, whose header documents it), publishing through this tier's
// `batch` and `set`. Its readers are subs: once the callback returns they are called after all
// the staged values are written (inside a callback or batch, when that ends).

// Short names and `as` casts are deliberate (bytes), as in the core; dev checks read process.env.
// The handle's members are method signatures: they are prototype methods, so linters flag a
// detached `tx.get` (typescript/unbound-method).
// oxlint-disable id-length no-multi-assign node/no-process-env typescript/non-nullable-type-assertion-style
// oxlint-disable typescript/method-signature-style

import { batch, type ReadonlySignal, set, type Signal } from "../signal.ts";
// After the core, so a bundle orders the two as the tier's index does (test/unit/dist.test.ts)
// oxfmt-ignore
import { checkSyncResult, type Sync, TransactionStage } from "../../composables/transaction-stage.ts";

export type { Sync } from "../../composables/transaction-stage.ts";

/** A transaction's handle: stages writes and reads them back. */
export interface Transaction {
  /** The value staged for `source` here or in an enclosing savepoint's transaction, else `.v`. */
  get<T>(source: ReadonlySignal<T>): T;
  /** Stages `value` for `signal`, replacing a value staged for it before. */
  set<T>(signal: Signal<T>, value: NoInfer<T>): void;
  /**
   * Runs `fn` with a nested handle: what it stages joins this transaction's writes when it
   * returns, and is discarded when it throws. This handle is suspended until it ends.
   */
  savepoint<R>(fn: (tx: Transaction) => Sync<R>): R;
}

/**
 * Runs `fn` with a handle whose staged writes are published together once `fn` returns, and
 * discarded if it throws; returns what `fn` returns.
 */
export const transaction = <R>(fn: (tx: Transaction) => Sync<R>): R => {
  const k: ReadonlySignal<unknown>[] = [];
  const tx = new TransactionStage(k, []);
  let v: unknown[];
  let result: R;
  try {
    result = fn(tx as unknown as Transaction);
    if (process.env.NODE_ENV !== "production") checkSyncResult(result);
  } finally {
    // A returned savepoint may have replaced the values array: read it from the handle
    v = tx.v as unknown[];
    tx.k = tx.v = undefined;
  }
  // Only tx.set adds keys, paired with values of their own type; erase that type for publication.
  if (k.length === 1) set(k[0] as Signal<unknown>, v[0]);
  // oxlint-disable-next-line unicorn/explicit-length-check
  else if (k.length) {
    batch(() => {
      for (let i = 0; i < k.length; i++) set(k[i] as Signal<unknown>, v[i]);
    });
  }
  return result;
};
