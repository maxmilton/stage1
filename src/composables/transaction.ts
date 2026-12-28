// Stage signal writes until a synchronous callback succeeds.
//
//   transaction((tx) => {
//     tx.set(a, 10);
//     tx.set(b, tx.get(a) * 2);
//     if (tx.get(b) > limit) throw new Error("over the limit");
//   });
//
// - `tx.get` reads the last staged value, including undefined, or the current committed
//   value. It is untracked and takes no snapshot. Ordinary `get`, `.v`, and computeds see
//   committed values only. Pass a reader into shared calculations to choose the view.
// - `tx.transaction(fn)` opens a savepoint on the same handle. A throw restores the previous
//   staged values, even for writes through another reference to that handle. A return
//   leaves the writes staged. A separate call to `transaction` commits independently.
// - The handle closes when the outer callback returns or throws. Calling any method
//   after that throws, even if detached earlier.
// - A throw discards staged writes and propagates. Ordinary writes, in-place mutations,
//   external work, and owned resources survive. Use `transact` to register compensation.
// - On success, publish the final value of each signal with one `set` in a shared `batch`.
//   Subscriber errors propagate at the enclosing delivery boundary, which can be after
//   `transaction` returns. They leave the writes committed. A failure during publication
//   itself can leave only some signals written.
// - `Sync` excludes known thenable results. Erasing the return type to void or unknown can
//   bypass the check. Development builds also reject thenables before publication.
//
// A handle and two arrays keep small transactions cheap. Linear lookup makes staging n
// distinct signals O(n²). For large sets consider a Map or a batch of prevalidated writes
// (bench/suites/transaction). Savepoints copy only values. Keys follow first-write order,
// so rollback can truncate the key array to the length of the saved values.

// Short names and casts are deliberate (bytes), as in the core.
// oxlint-disable id-length no-multi-assign node/no-process-env typescript/non-nullable-type-assertion-style
// oxlint-disable unicorn/prefer-spread unicorn/consistent-existence-index-check

import { type AnySignal, batch, type ReadonlySignal, set, type Signal } from "../signal.ts";
// oxfmt-ignore
import { checkTransactionClosed, checkTransactionResult } from "../dev.ts";

/** Excludes statically known thenables; transaction callbacks must return synchronously. */
export type Sync<R> = R extends { then: (...args: never[]) => unknown } ? never : R;

/**
 * Stages writes and reads them back untracked. Methods may be detached. All throw if
 * called after the outer callback returns or throws.
 */
export interface Transaction {
  /** The staged value of `source`, or its current committed value. */
  get: <T>(source: ReadonlySignal<T>) => T;
  /** Stages `value` for `signal`, replacing a value staged for it before. */
  set: <T>(signal: AnySignal<unknown, T>, value: NoInfer<T>) => void;
  /** Runs a nested transaction on the same handle, restoring its staged writes on a throw. */
  transaction: <R>(fn: (tx: Transaction) => Sync<R>) => R;
}

/**
 * Publishes staged writes in one batch and returns the result of `fn`.
 * If `fn` throws, discards the staged writes and rethrows the error.
 */
export const transaction = <R>(fn: (tx: Transaction) => Sync<R>): R => {
  let k: ReadonlySignal<unknown>[] | undefined = [];
  let v: unknown[] | undefined = [];

  const tx: Transaction = {
    get<T>(source: ReadonlySignal<T>): T {
      if (process.env.NODE_ENV !== "production" && k === undefined) checkTransactionClosed();
      const i = (k as ReadonlySignal<unknown>[]).indexOf(source);
      return i < 0 ? source.v : ((v as unknown[])[i] as T);
    },
    set(signal, value) {
      if (process.env.NODE_ENV !== "production" && k === undefined) checkTransactionClosed();
      const keys = k as ReadonlySignal<unknown>[];
      const i = keys.indexOf(signal);
      (v as unknown[])[i < 0 ? keys.push(signal) - 1 : i] = value;
    },
    transaction(nestedFn) {
      if (process.env.NODE_ENV !== "production" && k === undefined) checkTransactionClosed();
      const prev = (v as unknown[]).slice();
      try {
        const r = nestedFn(tx);
        if (process.env.NODE_ENV !== "production") checkTransactionResult(r);
        return r;
      } catch (error) {
        // Keys are only appended; the saved values determine the previous write set.
        (k as ReadonlySignal<unknown>[]).length = prev.length;
        v = prev;
        throw error;
      }
    },
  };

  try {
    const r = fn(tx);
    if (process.env.NODE_ENV !== "production") checkTransactionResult(r);
    const keys = k;
    const stagedValues = v;
    // Close before publishing, including while subscribers run.
    k = v = undefined;
    batch(() => {
      // Only tx.set adds keys, paired with values of their own type.
      for (let i = 0; i < keys.length; i++) set(keys[i] as Signal<unknown>, stagedValues[i]);
    });
    return r;
  } finally {
    k = v = undefined;
  }
};
