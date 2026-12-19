// Lite supports direct subscriptions without dependency tracking or ownership.
// Writes update storage immediately. At rest, synchronous delivery finishes before
// `set` returns. During a callback or batch, writes queue observed sources for later
// delivery. Initial calls from `sub` and `scheduledSub` are always synchronous.
//
// See ../../docs/signal-semantics.md for the contract and ../../docs/signal-design.md
// for the design and limits. These invariants explain the shared state in this tier.
//
// I1 A pass walks the current source's targets before popping the next pending source.
//    `held` stays true throughout the pass. Initial calls and batches save and restore
//    it so nested calls cannot start a second walk. Restoring false drains queued work.
// I2 Each source has at most one queue entry. Set `q` on insertion and clear it at the
//    start of the source's turn, even if all targets have gone. A self-write can then
//    request another turn. Queue length depends on the number of distinct pending sources.
// I3 Compare each target's record with the source's current value. Subscribers created
//    mid-batch may have seen different values. Record before calling the subscriber so
//    a throw still counts as an observation. `trigger` invalidates existing records by
//    replacing them with the private queue object.
// I4 Each target is an independent subscription handle. Its `p` points to a newer target
//    or the source. Both expose `s`, so unlinking needs no special head case. Disposal
//    clears the target's references. A disposed handle cannot affect a later subscription.
// I5 `walk.n` holds the next target across a callback. Disposing that target advances
//    the cursor before clearing its links. Update the cursor even on a matching record
//    so a completed walk retains no target.
// I6 A pass catches callback failures, finishes draining, then rethrows an encountered
//    error. Using the private queue as the no-error sentinel lets us rethrow even `undefined`.
//    If the initial call or its at-rest drain throws, `sub` disposes the new subscription
//    because the caller receives no handle.
// I7 A scheduled wrapper keeps the last value delivered to user code in `last`.
//    On every notification the walk sets `forced = target.v === queue` before replacing
//    the target's record with the current value. An idle or pending wrapper copies
//    the sentinel to `last` if forced, even when no new request is needed. This happens
//    before any user code runs. Initial calls and live commits ignore `forced`, so
//    nested calls need no save and restore.
//    A host job reaches the wrapper only through `target.g`, cleared on disposal.

// oxlint-disable id-length no-use-before-define no-multi-assign no-param-reassign max-depth
// oxlint-disable typescript/no-non-null-assertion node/no-process-env
// oxlint-disable typescript/no-unnecessary-boolean-literal-compare oxclippy/bool-comparison
// oxlint-disable unicorn/explicit-length-check

import { checkCycle, checkedSchedule, checkNaN, report, valueName } from "../dev.ts";

interface Source {
  /** Current signal value. */
  v: unknown;
  /** Newest live subscriber. */
  s: Target | undefined;
  /** Queue membership. Also identifies a source in development. */
  q: boolean;
  /** Type only. A source terminates the chain of `p` links. */
  p?: undefined;
}

interface Target {
  /**
   * Last value passed to `g` or the force sentinel. A scheduled wrapper separately tracks
   * what user code saw (I7).
   */
  v: unknown;
  /** Older subscriber. */
  s: Target | undefined;
  /** Subscriber or scheduling wrapper. Clearing it disconnects a retained host callback. */
  g: ((value: unknown) => void) | undefined;
  /** Newer subscriber or the source. Undefined after disposal. */
  p: Source | Target | undefined;
}

declare const brand: unique symbol;
declare const writable: unique symbol;

/** A read-only view of a signal, with no additional runtime storage. */
export interface ReadonlySignal<out T> {
  /** The current value (an untracked read). */
  readonly v: T;
  readonly [brand]: "signal";
}

/** A writable signal view. `T` bounds reads and `W` bounds writes. By default `W` is `never`. */
export interface AnySignal<out T = unknown, in W extends T = never> extends ReadonlySignal<T> {
  readonly [writable]: (value: W) => void;
}

/** A writable signal, invariant in its value type. */
export interface Signal<in out T> extends ReadonlySignal<T> {
  /** Type only. A writable alias cannot widen the value type. */
  readonly [writable]: (value: T) => void;
}

/** Independent subscription handle, returned by `sub()` and `scheduledSub()`. */
export interface Effect {
  readonly [brand]: "effect";
}

/** Blocks nested delivery during a pass, initial callback or batch. */
let held = false;
/** Pending sources (LIFO, distinct); also the private trigger and error sentinel. */
const queue: Source[] = [];
/** Next target across a callback. Disposal can advance it (I5). */
const walk = { n: undefined as Target | undefined };
/** Whether the current notification replaced a forced record (I7). */
let forced = false;

// Annotated exports let their bodies take internal shapes without per-call aliases.

/** Creates a writable signal. Read it with `get` or `.v` and write it with `set`. */
export const signal = <T>(value: T): Signal<T> =>
  ({ v: value, s: undefined, q: false }) satisfies Source as unknown as Signal<T>;

/** Reads the current value, just like `.v`. */
export const get: <T>(source: ReadonlySignal<T>) => T = ((s: Source): unknown => {
  if (process.env.NODE_ENV !== "production") checkSignal(s, "get");
  return s.v;
}) as never;

/**
 * Skips writes equal under `===`. Otherwise updates storage immediately. Writes inside a
 * callback or batch coalesce until delivery resumes. At rest, synchronous delivery drains
 * before `set` returns or rethrows a callback error.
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
    if (s.s !== undefined) {
      if (held === false) flush(s);
      else if (s.q === false) {
        queue.push(s);
        s.q = true;
      }
    }
  }
}) as never;

/**
 * Calls `fn` immediately, then when the observed value changes or is forced. Self-writes
 * can cause another call after `fn` returns. If creation fails during the initial call or
 * its synchronous drain, `sub` disposes the subscription. Later failures do not dispose it.
 */
export const sub: <T>(source: ReadonlySignal<T>, fn: (value: T) => void) => Effect = ((
  source: Source,
  fn: (value: unknown) => void,
): Target => {
  if (process.env.NODE_ENV !== "production") checkSignal(source, "sub");
  const next = source.s;
  const target = (source.s = { v: source.v, s: next, g: fn, p: source });
  if (next !== undefined) next.p = target;
  // Keep the initial drain inside the try. On initial failure, dispose before releasing
  // queued writes so they cannot reach a subscription whose handle the caller never got.
  const wasHeld = held;
  held = true;
  try {
    fn(source.v);
    leave(wasHeld);
  } catch (error) {
    dispose(target as unknown as Effect);
    // If the drain threw, this second leave safely restores the same saved boolean.
    leave(wasHeld);
    throw error;
  }
  return target;
}) as never;

/** Stops this subscription. Repeated disposal cannot affect other subscriptions. */
export const dispose: (handle: Effect) => void = ((target: Target): void => {
  if (process.env.NODE_ENV !== "production") checkHandle(target);
  const previous = target.p;
  if (previous !== undefined) {
    const next = (previous.s = target.s);
    if (next !== undefined) next.p = previous;
    if (walk.n === target) walk.n = next;
    target.g = target.v = target.s = target.p = undefined;
  }
}) as never;

// Keep failure handling in `sub` so bundling `batch` alone does not pull in disposal.
const leave = (wasHeld: boolean): void => {
  held = wasHeld;
  if (wasHeld === false && queue.length !== 0) flush(queue.pop()!);
};

/**
 * Runs `fn` and returns its result. Writes update storage immediately and initial callbacks
 * run synchronously. Deferred notifications drain when the outermost hold ends, even on a
 * throw. The batch ends before any async continuation.
 */
export const batch = <T>(fn: () => T): T => {
  const wasHeld = held;
  held = true;
  try {
    return fn();
  } finally {
    leave(wasHeld);
  }
};

// Hold the whole pass so individual callbacks need no save and restore.
const flush = (source: Source): void => {
  let error: unknown = queue;
  if (process.env.NODE_ENV !== "production") attempts = 0;
  held = true;
  for (;;) {
    source.q = false;
    // Advance even on a match so the last iteration releases the cursor (I5).
    for (let target = source.s; target !== undefined; target = walk.n) {
      walk.n = target.s;
      if (target.v !== source.v) {
        try {
          if (process.env.NODE_ENV !== "production") checkPass();
          // Capture force before overwriting the record (I7). The comma expression calls
          // `g` without passing the private target as its receiver.
          forced = target.v === queue;
          (void 0, target.g!)((target.v = source.v));
        } catch (error_) {
          error = error_;
        }
      }
    }
    if (queue.length === 0) break;
    source = queue.pop()!;
  }
  held = false;
  if (error !== queue) throw error;
};

/**
 * Invalidates existing subscriptions after an in-place change. Later writes cannot cancel
 * that force. Use a new array for list items.
 */
export const trigger: <T>(signal: AnySignal<T>) => void = ((s: Source): void => {
  if (process.env.NODE_ENV !== "production") checkSignal(s, "trigger");
  const value = s.v;
  // Include the source so `set` takes the changed-write path and restores storage before delivery.
  for (let x: Source | Target | undefined = s; x !== undefined; x = x.s) x.v = queue;
  set(s as unknown as Signal<unknown>, value);
}) as never;

/**
 * Invoke `run` at most once per request, later, outside callbacks and batches. Submission
 * must not throw or perform reactive work. Callback identity can be reused, so never replay
 * an old request. Disposed jobs may be abandoned. Return values and callback arguments
 * are ignored.
 */
export type Scheduler = (run: () => void) => unknown;

// Keep only the target in the host callback. Disposal clears `g` and releases the wrapper.
const commitFor = (h: Target) => (): void => {
  if (process.env.NODE_ENV !== "production" && held === true) {
    report("critical", "a scheduler called back inside a callback or batch");
  }

  (h.g as (Target["g"] & { c: () => void }) | undefined)?.c();
};

/**
 * Starts like `sub`. Later changes share a pending request (`queueMicrotask` by default).
 * Restoring the last live value suppresses delivery unless forced. Self-writes can cause
 * further calls during the same drain. Disposal makes any pending callback inert.
 */
export const scheduledSub: <T>(
  source: ReadonlySignal<T>,
  fn: (value: T) => void,
  schedule?: Scheduler,
) => Effect = ((
  s: Source,
  fn: (value: unknown) => void,
  schedule: Scheduler = queueMicrotask,
): Target => {
  if (process.env.NODE_ENV !== "production") checkSignal(s, "scheduledSub");

  // Last value seen by user code, or the sentinel until live delivery consumes the force.
  let last: unknown;
  // 0 idle, 1 pending, 2 live.
  let state = 2;
  // The source cannot change between the core recording the value and `call` reading it.
  // Ignoring the argument lets production reuse `batch(call)` without another closure.
  const call = (): void => {
    if (state === 2) {
      fn((last = s.v));
    } else {
      // Preserve force even if a request is already pending.
      if (forced) last = queue;
      if (state === 0) {
        if (process.env.NODE_ENV === "production") schedule(commit);
        else checkedSchedule(schedule, commit);
        state = 1;
      }
    }
  };

  // In development the private source lets the cycle guard count the first attempt too.
  let commitSource: Source;
  if (process.env.NODE_ENV !== "production") {
    commitSource = signal(queue) as unknown as Source;
    commitSource.s = { v: undefined, s: undefined, g: call, p: commitSource };
  }
  // Stay live throughout the drain so self-writes need no new host request.
  call.c = (): void => {
    state = 2;
    try {
      if (process.env.NODE_ENV === "production") {
        if (last !== s.v) batch(call);
      } else {
        commitSource!.s!.v = last;
        commitSource!.v = s.v;
        flush(commitSource!);
      }
    } finally {
      state = 0;
    }
  };
  const h = sub(s as unknown as ReadonlySignal<unknown>, call) as unknown as Target;
  // Stay live through the initial drain as well. Only later changes can request `commit`.
  const commit = commitFor(h);
  state = 0;
  return h;
}) as never;

// ── Dev Builds ───────────────────────────────────────────────────────────────

/** Only lite sources carry `q`. This shape check cannot distinguish module copies. */
const checkSignal = (s: unknown, op: string): void => {
  if (typeof s !== "object" || s === null || !("q" in s)) {
    report(
      "critical",
      `${op} of ${valueName(s)}, not a stage1/lite signal (a stage1 signal or computed is not one, nor is a sub's handle)`,
    );
  }
};

/** A target has `p` even after disposal. Full nodes also have `p` but carry flags in `f`. */
const checkHandle = (x: unknown): void => {
  if (typeof x === "object" && x !== null && "q" in x) {
    report("critical", "dispose of a signal, not a stage1/lite sub's handle");
  } else if (typeof x !== "object" || x === null || !("p" in x) || "f" in x) {
    report(
      "critical",
      `dispose of ${valueName(x)}, not a stage1/lite sub's handle (a stage1 effect, sub, or scope is not one)`,
    );
  }
};

/** Callback attempts in the current pass. */
let attempts = 0;

/** Throw inside the pass's catch boundary so an over-limit pass still drains. */
const checkPass = (): void => {
  checkCycle(++attempts, "cycle: a pass ran sub callbacks a million times");
};
