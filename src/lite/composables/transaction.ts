// transaction for stage1/lite: the same staged signal-write transaction as stage1's
// (../../composables/transaction.ts, whose header documents it), publishing through this tier's
// `batch` and `set`. Its readers are subs: once the callback returns they are called after all
// the staged values are written (inside a callback or batch, when that ends).

// Short names and `as` casts are deliberate (bytes), as in the core; dev checks read process.env.
// The handle's members are method signatures: they are prototype methods, so linters flag a
// detached `tx.get` (typescript/unbound-method).
// oxlint-disable id-length no-multi-assign node/no-process-env typescript/non-nullable-type-assertion-style
// oxlint-disable typescript/method-signature-style

import { type AnySignal, batch, type ReadonlySignal, set, type Signal } from "../signal.ts";
// After the core, so a bundle orders the two as the tier's index does (test/unit/dist.test.ts)
// oxfmt-ignore
import { checkResult, Stage } from "../../composables/transaction-stage.ts";

/** `R`, or `never` for a promise: a transaction's callback must return synchronously. */
export type Sync<R> = R extends PromiseLike<unknown> ? never : R;

/** A transaction's handle: stages writes and reads them back. */
export interface Transaction {
  /** The value staged for `signal` here or in an enclosing savepoint's transaction, else `.v`. */
  get<T>(signal: ReadonlySignal<T>): T;
  /** Stages `value` for `signal`, replacing a value staged for it before. */
  set<T>(signal: AnySignal<unknown, T>, value: NoInfer<T>): void;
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
  const k: AnySignal[] = [];
  const t = new Stage(k, []);
  let v: unknown[];
  let r: R;
  try {
    r = fn(t as never);
    if (process.env.NODE_ENV !== "production") checkResult(r);
  } finally {
    // A returned savepoint may have replaced the values array: read it from the handle
    v = t.v as unknown[];
    t.k = t.v = undefined;
  }
  // Only tx.set adds keys, paired with values of their own type; erase that type for publication.
  if (k.length === 1) set(k[0] as Signal<unknown>, v[0]);
  // oxlint-disable-next-line unicorn/explicit-length-check
  else if (k.length) {
    batch(() => {
      for (let i = 0; i < k.length; i++) set(k[i] as Signal<unknown>, v[i]);
    });
  }
  return r;
};
