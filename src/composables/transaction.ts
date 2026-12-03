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
//   in one `batch` when there are several, so delivery follows all the writes (inside a
//   batch, effect or callback: when that ends, as for any write there). `set`'s own compare skips a
//   value equal to the committed one. Then `transaction` returns what the callback returned.
// - Aborting: if the callback throws, the handle closes, nothing is published, and the error
//   propagates. Nothing ran, so nothing needs undoing.
// - Savepoints: `tx.savepoint((inner) => …)` stages into a nested handle that reads its parent's
//   staged values. When it returns, its writes join the parent's (published only with the outermost
//   transaction); when it throws, only its own writes are discarded. While it runs, the parent
//   handle is suspended: use `inner`. A `transaction` called inside another's callback is
//   independent, not a savepoint: it publishes when it returns.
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
// - Detached methods: `tx.get` and friends are prototype methods; pass `tx`, not `tx.get`.
//
// Prefer plain code when it is enough: values that can be computed and validated before any write
// need only `batch(() => { set(a, nextA); set(b, nextB); })`. A transaction earns its place when the
// set of writes is dynamic, when code that stages writes is composed from several functions, or for
// read-your-writes and savepoints. It also collapses repeated writes to one signal into one `set`.
//
// Cost: nothing outside a transaction (no core changes: ordinary reads and writes are untouched).
// Inside one, a handle (one object), two arrays, and a linear lookup per staged read or write, so
// staging n distinct signals is O(n²): fine for the few dozen a transaction usually stages; for
// hundreds, a `batch` (or values staged in a Map of your own) is faster
// (./transaction-stage.ts).
//
// Short names and `as` casts are deliberate (bytes), as in the core; dev checks read process.env.
// The handle's members are method signatures: they are prototype methods, so linters flag a
// detached `tx.get` (typescript/unbound-method).
// oxlint-disable id-length no-multi-assign node/no-process-env typescript/non-nullable-type-assertion-style
// oxlint-disable typescript/method-signature-style

import { type AnySignal, batch, type ReadonlySignal, set, type Signal } from "../signal.ts";
import { checkResult, Stage, type Sync } from "./transaction-stage.ts";

export type { Sync } from "./transaction-stage.ts";

/** A transaction's handle: stages writes and reads them back, untracked. */
export interface Transaction {
  /** The value staged for `source` here or in an enclosing savepoint's transaction, else `.v`. */
  get<T>(source: ReadonlySignal<T>): T;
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
  // Closed before publishing, so subscribers a write runs cannot stage through it
  try {
    r = fn(t as unknown as Transaction);
    if (process.env.NODE_ENV !== "production") checkResult(r);
  } finally {
    // A returned savepoint may have replaced the values array: read it from the handle
    v = t.v as unknown[];
    t.k = t.v = undefined;
  }
  // One signal needs no batch: its write alone notifies its subscribers. The stage1/lite copy of this
  // function (../lite/composables/transaction.ts) is the same with that tier's batch and set:
  // passing them in costs bytes in every bundle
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
