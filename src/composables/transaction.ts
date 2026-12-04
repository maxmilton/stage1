// transaction: a synchronous, staged signal-write transaction. Writes staged through its handle
// reach subscribers only once its callback returns, all together; if the callback throws,
// none do.
//
//   const result = transaction((tx) => {
//     tx.set(a, 10);
//     tx.set(b, tx.get(a) * 2); // reads its own staged write: 20
//     if (tx.get(b) > limit) throw new Error("over the limit"); // a and b stay as they were
//     return tx.get(b);
//   });
//
// - Staging: `tx.set(s, v)` records `v` as the value `s` will get; it writes nothing and runs
//   nothing. Repeated writes to one signal keep the last, so publishing sets each signal once.
// - Reading: `tx.get(s)` returns the value staged for `s` (an explicit undefined included), or else
//   `s.v`. It is untracked: an effect that should follow `s` reads it with `get`. Ordinary `get`,
//   `.v` and computeds see committed values only: compute derived values from a reader
//   (`const total = (r: { get: Transaction["get"] }) => r.get(price) * r.get(qty)`), called with
//   `tx` inside a transaction and with a `{ get }` made once (`const committed = { get }`) outside.
// - Publishing: when the callback returns, the handle closes and each staged signal is `set` once,
//   in one `batch`, so delivery follows all the writes (inside a
//   batch, effect or callback: when that ends, as for any write there). `set`'s own compare skips a
//   value equal to the committed one. Then `transaction` returns what the callback returned.
// - Aborting: if the callback throws, the handle closes, nothing is published, and the error
//   propagates. Nothing ran, so nothing needs undoing.
// - Nested transactions: `tx.transaction((inner) => …)` establishes a savepoint using the same
//   handle. On a throw it restores the staged values from before the call, including writes through
//   either reference; on return the writes remain staged until the outermost transaction publishes.
//   A standalone `transaction` called within the callback is independent and publishes on return.
//
// What it does not cover:
// - Writes made any other way: a plain `set` inside the callback is written (and may run subscribers)
//   at once, and stays when the callback throws. So do changes made in place to a value (stage a
//   new array instead of pushing to the one `tx.get` returned), DOM changes, requests, and resources
//   created through `effect`, `sub`, their scheduled variants, `scope` or `computed` in the callback
//   (they belong to the current owner as usual).
// - Errors after publishing: a subscriber that throws when the writes are delivered throws out of
//   `transaction`, but the writes are committed. A failure during publishing itself (a stack
//   overflow) can leave some signals written.
// - Isolation from other writers: an unstaged `tx.get` reads the signal's current value, which other
//   code may change between two reads.
// - Async callbacks: the callback must finish synchronously. The types reject results with a
//   statically known callable `then` property; erasing the return type to void or unknown can
//   bypass that check.
//   Development builds reject a thenable result before publishing any staged writes. A handle used
//   after its transaction ends throws.
//
// Prefer plain code when it is enough: values that can be computed and validated before any write
// need only `batch(() => { set(a, nextA); set(b, nextB); })`. A transaction earns its place when the
// set of writes is dynamic, when code that stages writes is composed from several functions, or for
// read-your-writes and savepoints. It also collapses repeated writes to one signal into one `set`.
//
// Cost: nothing outside a transaction (no core changes: ordinary reads and writes are untouched).
// Inside one, a handle (one object and three closures), two arrays, linear lookups, and a
// publication callback on success.
// Staging n distinct signals is O(n²): fine for the few dozen a transaction usually stages; for
// hundreds, a `batch` (or values staged in a Map of your own) is faster
// (bench/suites/transaction). A savepoint copies only the values; keys are appended in
// first-write order, so rollback restores the old values and truncates the keys to match.

// Short names and casts are deliberate (bytes), as in the core.
// oxlint-disable id-length no-multi-assign node/no-process-env typescript/non-nullable-type-assertion-style
// oxlint-disable unicorn/prefer-spread unicorn/consistent-existence-index-check

import { type AnySignal, batch, type ReadonlySignal, set, type Signal } from "../signal.ts";
// oxfmt-ignore
import { checkTransactionClosed, checkTransactionResult } from "../dev.ts";

/** Excludes statically known thenables; transaction callbacks must return synchronously. */
export type Sync<R> = R extends { then: (...args: never[]) => unknown } ? never : R;

/** A transaction's handle: stages writes and reads them back, untracked. Methods may be detached. */
export interface Transaction {
  /** The staged value of `source`, or its current committed value. */
  get: <T>(source: ReadonlySignal<T>) => T;
  /** Stages `value` for `signal`, replacing a value staged for it before. */
  set: <T>(signal: AnySignal<unknown, T>, value: NoInfer<T>) => void;
  /** Runs a nested transaction on the same handle, restoring its staged writes on a throw. */
  transaction: <R>(fn: (tx: Transaction) => Sync<R>) => R;
}

/** Publishes the staged writes in one batch if `fn` returns; discards them if it throws. */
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
