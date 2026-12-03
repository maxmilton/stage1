// The ultralite tier's signals: lite's subscriptions (no graph, no owners) with at most one
// subscriber per signal, as in list wiring; fan-out goes inside that subscription. Its yardstick
// is a hand-written callback beside a mutable value, not lite: a signal is two fields, its
// subscription allocates nothing, and the module holds no state (no batch, queue or scheduler).
//
// Public contract and tier profiles: ../../docs/signal-semantics.md.
// Design rationale and testing policy: ../../docs/signal-design.md. Ultralite has a distinct
// execution and handle-lifetime profile; sharing export names does not make it a lite substitute.
//
// A signal holds its value `v` and its subscription's callback `g` (undefined while it has none).
// `sub()` returns the signal as its handle, so `dispose(h)` stops whichever subscription it holds.
//
// A write that changes the value stores it, then calls the subscriber with it before `set` returns;
// the callback's error reaches the writer as thrown. Every write does so, inside a callback too: a
// callback that writes its own signal is re-entered with the new value, and a chain of such writes
// recurses once per link (propagation is not stack-safe). lite instead delivers a write made in a
// callback after that callback returns. So a write to a list's items from that list's callbacks
// re-enters its reconcile, which list does not support (../lite/reconcile.ts; a dev build throws).
//
// A first call that throws leaves the signal with no subscription, and `sub()` rethrows.
//
// The dev checks sit behind `process.env.NODE_ENV !== "production"`: a production build (which must
// define it, e.g. `define: { "process.env.NODE_ENV": '"production"' }` in Bun.build) drops them
// whole.
//
// Implementation invariants (the representation, not requirements for another implementation):
// - I1 One subscription: `g` is undefined or the subscriber's callback. Dev builds throw when
//   `sub()` finds a callback there; production replaces it (the old callback is never called again).
// - I2 Shape: `signal` makes every signal `{ v, g }` and nothing adds a field, so `set` and `sub`
//   see one shape. No subscription means no call: a no-op callback in `g` would make `set`'s call site
//   polymorphic on V8.
//
// Unsupported use and handle-lifetime boundaries:
// - Endless write loops (a subscription writing NaN to its own signal included) overflow the stack.
// - Disposing a handle after its signal got a new subscription disposes the replacement. A
//   first call that throws after replacing its own subscription (dispose, then `sub()` on the
//   same signal) leaves the signal with no subscriber.
//   Do not use an old handle after registering a replacement subscription.
//
// Execution freedom (FREEDOM-01): callback receivers are unspecified; do not depend on `this`.
//
// Values compare with === (NaN counts as changed; dev builds warn once per signal of NaN set over
// NaN). Property names are short because minifiers keep them. No subscription is `undefined`, not `false`
// (`!1`: 16 B less minified, none gzipped): V8 5.1's baseline compiler (Chrome 51-58 cold code, as
// on older TVs) inlines a compare with undefined but sends one with a boolean through a compare
// stub, so writes that call a subscription measured 14-20% slower there.

// oxlint-disable id-length node/no-process-env no-use-before-define

import { checkNaN, report, valueName } from "../dev.ts";

/** A source stores both the signal's value and its one subscription's callback. */
interface Source {
  /** The current value. */
  v: unknown;
  /** The subscription's callback; undefined while there is none. */
  g: ((value: unknown) => void) | undefined;
}

declare const brand: unique symbol;
declare const writable: unique symbol;

/** A read-only view of a signal, with no additional runtime storage. */
export interface ReadonlySignal<out T> {
  /** The current value (an untracked read). */
  readonly v: T;
  readonly [brand]: "signal";
}

/** A writable signal view: T bounds what can be read, and W what can be written. */
export interface AnySignal<out T = unknown, in W extends T = never> extends ReadonlySignal<T> {
  readonly [writable]: (value: W) => void;
}

/** A writable signal, invariant in its value type. */
export interface Signal<in out T> extends ReadonlySignal<T> {
  /** Type only: writable aliases cannot widen the value type. */
  readonly [writable]: (value: T) => void;
}

/** A subscription's handle: what `sub()` returns, for `dispose` (its signal). */
export interface Effect {
  readonly [brand]: "effect";
}

// Annotated exports let their bodies take internal shapes without per-call aliases.

/** A writable value, with no subscription yet. */
export const signal = <T>(value: T): Signal<T> =>
  ({ v: value, g: undefined }) satisfies Source as unknown as Signal<T>;

/** Reads a signal; same as `.v`. */
export const get: <T>(source: ReadonlySignal<T>) => T = ((s: Source): unknown => {
  if (process.env.NODE_ENV !== "production") checkSignal(s, "get");
  return s.v;
}) as never;

/**
 * Stores `value` when it differs (===) from the signal's value, then calls the signal's
 * subscription with it before returning; its error reaches the caller. Inside a callback too: a
 * write there nests.
 */
export const set: <T>(signal: AnySignal<unknown, T>, value: NoInfer<T>) => void = ((
  s: Source,
  value: unknown,
): void => {
  if (process.env.NODE_ENV !== "production") {
    checkSignal(s, "set");
    checkNaN(s, value);
  }
  if (s.v !== value) {
    s.v = value;
    if (s.g !== undefined) s.g(value);
  }
}) as never;

/**
 * Calls `fn` with the signal's value now and after each change, until disposed. A signal holds one
 * subscription: dev builds throw when it has one; production replaces it. If the first call throws,
 * the signal is left with no subscription and the error rethrown.
 */
export const sub: <T>(source: ReadonlySignal<T>, fn: (value: T) => void) => Effect = ((
  s: Source,
  fn: (value: unknown) => void,
): Source => {
  if (process.env.NODE_ENV !== "production") {
    checkSignal(s, "sub");
    if (s.g !== undefined) {
      report("critical", "sub of a signal that already has a subscription; dispose that first");
    }
  }
  s.g = fn;
  try {
    fn(s.v);
  } catch (error) {
    s.g = undefined;
    throw error;
  }
  return s;
}) as never;

/**
 * Stops the subscription the handle's signal holds. Idempotent until the signal gets a new
 * subscription.
 */
// An expression body, the dev check in a sequence: a block body costs production 2 B (Bun keeps
// its braces once the check is gone)
export const dispose: (handle: Effect) => void = ((s: Source): void =>
  // oxlint-disable-next-line no-sequences -- see above
  (process.env.NODE_ENV !== "production" && checkSignal(s, "dispose"), (s.g = undefined))) as never;

// ── Dev Builds ───────────────────────────────────────────────────────────────

/**
 * Dev builds only: throws unless `s` is a signal of this tier (`sub` returns the signal as its
 * handle), told by its shape (I2): a `g` field and no `s` field, which a stage1 or stage1/lite
 * signal, node or handle has. A signal of another copy of this module passes (a shape check cannot
 * tell copies apart).
 */
const checkSignal = (s: unknown, op: string): void => {
  if (typeof s !== "object" || s === null || !("g" in s) || "s" in s) {
    report(
      "critical",
      `${op} of ${valueName(s)}, not a stage1/ultralite signal (another tier's signal or handle is not one)`,
    );
  }
};
