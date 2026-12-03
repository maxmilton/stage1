// A one-shot condition on one signal for the lite tiers, which track nothing and have no owners
// (stage1's `when` takes a predicate of any reads). Calls `fn(value)` once, the first time
// `predicate(value)` holds: at once, with no sub made, if it holds already; else from the sub,
// which it disposes first. Returns that sub, for `dispose` (undefined if `fn` ran at once).
//
//   const pending = whenSource(status, (s) => s === "ready", start);
//   if (pending !== undefined) dispose(pending); // cancel
//
// - `predicate` must be pure: the sub's first call sees the value the check before it saw, so it
//   never holds there and `handle` is never read unassigned (an impure one can throw a ReferenceError
//   from that call, which disposes the sub).
// - Only `source` is followed: another signal `predicate` reads (with `get` or `.v`) does not run
//   it again when written.
// - On `stage1/lite` a signal's first sub costs no allocation, and a disposed one leaves that slot
//   spent: a sub made on `source` later allocates a node.
// - The same code runs on `stage1/ultralite` (import from it): there `source` must have no other
//   sub, and disposing this one frees the signal's one slot.
import { dispose, type Effect, type ReadonlySignal, sub } from "stage1/lite";

export const whenSource = <T>(
  source: ReadonlySignal<T>,
  predicate: (value: T) => boolean,
  fn: (value: T) => void,
): Effect | undefined => {
  if (predicate(source.v)) {
    fn(source.v);
    return undefined;
  }
  // oxlint-disable-next-line oxclippy/let-and-return -- the binding is the self-reference
  const handle = sub(source, (value) => {
    if (predicate(value)) {
      dispose(handle);
      fn(value);
    }
  });
  return handle;
};
