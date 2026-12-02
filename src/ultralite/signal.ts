// The ultralite tier's signals: lite's subs (no graph, no owners) with at most one sub per signal,
// for apps whose signals each have one sub at a time, as list wiring does; fan-out goes inside that
// sub. Its yardstick is a hand-written callback beside a mutable value, not lite: a signal is two
// fields, its sub allocates nothing, and the module holds no state (no batch, queue or scheduler).
//
// Public contract and tier profiles: ../../docs/signal-semantics.md.
// Design rationale and testing policy: ../../docs/signal-design.md. Ultralite has a distinct
// execution and handle-lifetime profile; sharing export names does not make it a lite substitute.
//
// A signal holds its value `v` and its sub's callback `g` (undefined while it has none). A sub's
// handle is its signal, so `dispose(h)` stops the sub that signal holds at that time.
//
// A write that changes the value stores it, then calls the sub with it before `set` returns; the
// sub's error reaches the writer as thrown. Every write does so, inside a callback too (nested): a
// callback that writes its own signal is re-entered with the new value, and a chain of such writes
// recurses once per link (propagation is not stack-safe). lite instead delivers a write made in a
// callback after that callback returns. So a write to a list's items from that list's callbacks
// re-enters its reconcile, which list does not support (./reconcile.ts; a dev build throws).
//
// A first call that throws leaves the signal with no sub, and `sub` rethrows.
//
// The dev checks sit behind `process.env.NODE_ENV !== "production"`: a production build (which must
// define it, e.g. `define: { "process.env.NODE_ENV": '"production"' }` in Bun.build) drops them
// whole.
//
// Implementation invariants (the representation, not requirements for another implementation):
// - I1 One sub: `g` is undefined or the callback of the signal's one sub. Dev builds throw when
//   `sub` finds a callback there; production replaces it (the old sub is never called again).
// - I2 Shape: `signal` makes every signal `{ v, g }` and nothing adds a field, so `set` and `sub`
//   see one shape. No sub means no call: a no-op callback in `g` would make `set`'s call site
//   polymorphic on V8.
//
// Unsupported use and handle-lifetime boundaries:
// - Endless write loops (a sub writing NaN to its own signal included) overflow the stack.
// - A handle disposed after its signal got a new sub disposes that sub. A first call that throws
//   after replacing its own sub (dispose, then sub on the same signal) leaves the signal with no sub.
//   Do not use an old handle after registering a replacement sub.
//
// Execution freedom (FREEDOM-01): callback receivers are unspecified; do not depend on `this`.
//
// Values compare with === (NaN counts as changed; dev builds warn once per signal of NaN set over
// NaN). Property names are short because minifiers keep them. No sub is `undefined`, not `false`
// (`!1`: 16 B less minified, none gzipped): V8 5.1's baseline compiler (Chrome 51-58 cold code, as
// on older TVs) inlines a compare with undefined but sends one with a boolean through a compare
// stub, so writes that call a sub measured 14-20% slower there.

// oxlint-disable id-length node/no-process-env no-use-before-define no-sequences

import { checkNaN, report, valueName } from "../dev.ts";

// ── Types ──────────────────────────────────────────────────────────

declare const brand: unique symbol;
declare const writable: unique symbol;

/** A read-only view of a signal, with no additional runtime storage. */
export interface ReadonlySignal<out T> {
  /** The current value (an untracked read). */
  readonly v: T;
  readonly [brand]: "signal";
}

/** A writable signal, invariant in its value type. */
export interface Signal<in out T> extends ReadonlySignal<T> {
  /** Type only: writable aliases cannot widen the value type. */
  readonly [writable]: (value: T) => void;
}

/** Sub handle, returned by sub (the signal itself). */
export interface Effect {
  readonly [brand]: "effect";
}

// ── Representation ──────────────────────────────────────────────────────────

/** A signal and its sub. */
interface Source {
  /** The current value. */
  v: unknown;
  /** The sub's callback; undefined while there is none. */
  g: ((value: unknown) => void) | undefined;
}

// Public annotations keep opaque types separate from erased parameters without runtime aliases.

// ── Values ──────────────────────────────────────────────────────────

/** A writable value, with no sub yet. */
export const signal = <T>(value: T): Signal<T> =>
  ({ v: value, g: undefined }) as unknown as Signal<T>;

/** Reads a signal; same as `.v`. */
export const get: <T>(source: ReadonlySignal<T>) => T = ((s: Source): unknown => {
  if (process.env.NODE_ENV !== "production") checkSignal(s, "get");
  return s.v;
}) as unknown as typeof get;

/**
 * Stores `value` when it differs (===) from the signal's value, then calls the signal's sub with it
 * before returning; its error reaches the caller. Inside a callback too: a write there nests.
 */
export const set: <T>(signal: Signal<T>, value: NoInfer<T>) => void = ((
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
}) as unknown as typeof set;

// ── Runners and lifecycle ──────────────────────────────────────────────────────────

/**
 * Calls `fn` with the signal's value now and after each change, until disposed. A signal holds one
 * sub: dev builds throw when it has one; production replaces it. If the first call throws, the
 * signal is left with no sub and the error rethrown.
 */
export const sub: <T>(source: ReadonlySignal<T>, fn: (value: T) => void) => Effect = ((
  s: Source,
  fn: (value: unknown) => void,
): Source => {
  if (process.env.NODE_ENV !== "production") {
    checkSignal(s, "sub");
    if (s.g !== undefined) {
      report("critical", "sub of a signal that already has a sub; dispose that first");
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
}) as unknown as typeof sub;

/** Stops the sub the handle's signal holds. Idempotent until the signal gets a new sub. */
// An expression body, the dev check in a sequence: a block body costs production 2 B (Bun keeps
// its braces once the check is gone)
export const dispose = (handle: Effect): void => (
  process.env.NODE_ENV !== "production" && checkSignal(handle, "dispose"),
  ((handle as unknown as Source).g = undefined)
);

// ── Development checks ──────────────────────────────────────────────────────────

/**
 * Dev builds only: throws unless `s` is a signal of this tier (a sub's handle is its signal), told
 * by its shape (I2): a `g` field and no `s` field, which a stage1 or stage1/lite signal, node or
 * handle has. A signal of another copy of this module passes (a shape check cannot tell copies
 * apart).
 */
const checkSignal = (s: unknown, op: string): void => {
  if (typeof s !== "object" || s === null || !("g" in s) || "s" in s) {
    report(
      "critical",
      `${op} of ${valueName(s)}, not a stage1/ultralite signal (another tier's signal or handle is not one)`,
    );
  }
};
