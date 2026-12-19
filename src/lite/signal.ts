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

/** The signal's storage; its subscriptions have independent targets. */
interface Source {
  /** Current value. */
  v: unknown;
  /** Newest live subscriber, or undefined even after a previously populated source empties. */
  s: Target | undefined;
  /** Distinct-source pending membership; also the development source discriminator. */
  q: boolean;
  /** Never set. */
  p?: undefined;
}

/** A subscription node that is also its handle. */
interface Target {
  /** Last delivered value, invalidation sentinel, or undefined after disposal. */
  v: unknown;
  /** Older subscriber, cleared on disposal. */
  s: Target | undefined;
  /** Live callback, cleared on disposal. */
  g: ((value: unknown) => void) | undefined;
  /** Newer subscriber/source while live; undefined after disposal. */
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

/** A writable signal view: T bounds what can be read, and W what can be written. */
export interface AnySignal<out T = unknown, in W extends T = never> extends ReadonlySignal<T> {
  readonly [writable]: (value: W) => void;
}

/** A writable signal, invariant in its value type. */
export interface Signal<in out T> extends ReadonlySignal<T> {
  /** Type only: writable aliases cannot widen the value type. */
  readonly [writable]: (value: T) => void;
}

/** Independent subscription handle, returned by `sub()` and `scheduledSub()`. */
export interface Effect {
  readonly [brand]: "effect";
}

/** True throughout a notification pass, initial `sub` or `scheduledSub` callback, or batch. */
let held = false;
/** Pending sources (LIFO, distinct); also the private trigger and error sentinel. */
const queue: Source[] = [];
/** Continuation for every target iteration; disposal repairs it before clearing links (I5). */
const walk = { n: undefined as Target | undefined };
/** Invalidated record of the notification about to begin; consumed before user code (I7). */
let forced = false;

// Annotated exports let their bodies take internal shapes without per-call aliases.

/** Creates an unobserved writable value. Read .v or get; write through set. */
export const signal = <T>(value: T): Signal<T> =>
  ({ v: value, s: undefined, q: false }) satisfies Source as unknown as Signal<T>;

/** Reads a signal; same as `.v`. */
export const get: <T>(source: ReadonlySignal<T>) => T = ((s: Source): unknown => {
  if (process.env.NODE_ENV !== "production") checkSignal(s, "get");
  return s.v;
}) as never;

/**
 * Stores a changed value (===). At rest delivers notifications and cascading writes before
 * returning, then rethrows one of their errors if any. Inside a callback or batch queues the
 * source until that holder ends. Multiple writes to a pending source coalesce.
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
 * Calls fn now and after changes, until its handle is disposed. Writes made by the initial call are
 * delivered after it returns: at rest before `sub()` returns; inside a held frame at that frame's
 * end. If the initial call or its at-rest drain throws, dispose the subscription before rethrowing
 * (no handle is returned). A throw in a later enclosing drain does not dispose the subscription.
 */
export const sub: <T>(source: ReadonlySignal<T>, fn: (value: T) => void) => Effect = ((
  source: Source,
  fn: (value: unknown) => void,
): Target => {
  if (process.env.NODE_ENV !== "production") checkSignal(source, "sub");
  // Every subscription gets a fresh target; retaining an old handle cannot affect this insertion.
  const next = source.s;
  const target = (source.s = { v: source.v, s: next, g: fn, p: source });
  if (next !== undefined) next.p = target;
  // A successful initial call can still lose its handle if its drain throws: keep both
  // inside this try. On failure dispose before leave, so queued writes cannot call it again.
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

/** Stops a subscription and clears every reference its target holds. The handle stays independent. */
export const dispose: (handle: Effect) => void = ((target: Target): void => {
  if (process.env.NODE_ENV !== "production") checkHandle(target);
  const previous = target.p;
  if (previous !== undefined) {
    // Repair the list and active continuation before clearing this target's references.
    const next = (previous.s = target.s);
    if (next !== undefined) next.p = previous;
    if (walk.n === target) walk.n = next;
    target.g = target.v = target.s = target.p = undefined;
  }
}) as never;

// Outer-end drain shared without making batch depend on disposal. A failed subscription disposes first.
const leave = (wasHeld: boolean): void => {
  held = wasHeld;
  if (wasHeld === false && queue.length !== 0) flush(queue.pop()!);
};

/** Defers notifications to the end of the outermost batch (or enclosing callback). */
export const batch = <T>(fn: () => T): T => {
  const wasHeld = held;
  held = true;
  try {
    return fn();
  } finally {
    leave(wasHeld);
  }
};

// One pass handles every notified write and held drain, plus development's private
// scheduled source. Holding the entire pass avoids per-callback flag changes.
const flush = (source: Source): void => {
  let error: unknown = queue;
  if (process.env.NODE_ENV !== "production") attempts = 0;
  held = true;
  for (;;) {
    source.q = false;
    // Set the continuation even for equal records. Using it as the update step makes
    // normal termination imply walk.n === undefined, without a separate end-of-walk clear.
    for (let target = source.s; target !== undefined; target = walk.n) {
      walk.n = target.s;
      if (target.v !== source.v) {
        try {
          if (process.env.NODE_ENV !== "production") checkPass();
          // Publish on every call. Only an idle or pending wrapper consumes this flag,
          // before any user code. Nested initial calls and live commits ignore it (I7).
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
 * Notifies subscribers of a signal whose value was mutated in place (`s.v.push(1); trigger(s)`).
 * Lists need a new array. A separate revision signal can represent mutable data explicitly.
 */
export const trigger: <T>(signal: AnySignal<T>) => void = ((s: Source): void => {
  if (process.env.NODE_ENV !== "production") checkSignal(s, "trigger");
  const value = s.v;
  // Void every historical record and the source value, then restore it through set.
  for (let x: Source | Target | undefined = s; x !== undefined; x = x.s) x.v = queue;
  set(s as unknown as Signal<unknown>, value);
}) as never;

/**
 * Accepts at most one later invocation of run per request, outside callbacks and batches.
 * Submission must not throw or perform reactive operations; the return value is ignored. A
 * disposed job may be abandoned. Duplicate/stale invocation is outside SCHED-01.
 */
export type Scheduler = (run: () => void) => unknown;

// A host job holds only its target. Disposal clears g, releasing the wrapper and its captures.
const commitFor = (h: Target) => (): void => {
  if (process.env.NODE_ENV !== "production" && held === true) {
    report("critical", "a scheduler called back inside a callback or batch");
  }

  (h.g as (Target["g"] & { c: () => void }) | undefined)?.c();
};

/**
 * Calls fn now as `sub()` does; later changes request schedule (queueMicrotask by default).
 * Coalesces to the latest value, skipping a restored value unless a trigger invalidated its
 * retained observation. That force survives coalesced sets. The scheduled callback runs held, so
 * self-writes can call fn again after it returns, during the same drain. Disposal makes a pending
 * job inert without cancelling its host request.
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

  // Last live delivery, invalidated by a forced core notification (I7).
  let last: unknown;
  // 0 idle, 1 pending, 2 live.
  let state = 2;
  // No user code runs between the core recording its value and this read. Ignoring the
  // argument also lets production commit reuse batch directly, with no wrapper allocation.
  const call = (): void => {
    if (state === 2) {
      fn((last = s.v));
    } else {
      // Consume before scheduler submission can invoke any user code.
      if (forced) last = queue;
      if (state === 0) {
        if (process.env.NODE_ENV === "production") schedule(commit);
        else checkedSchedule(schedule, commit);
        state = 1;
      }
    }
  };

  // Production reuses batch(call), with no per-commit closure or synthetic source.
  // Dev keeps a private source with one permanent target to count the first attempt too.
  let commitSource: Source;
  if (process.env.NODE_ENV !== "production") {
    commitSource = signal(queue) as unknown as Source;
    // Neither private object escapes, so this target cannot be disposed or removed by user code.
    commitSource.s = { v: undefined, s: undefined, g: call, p: commitSource };
  }
  // Keep the wrapper live throughout the drain, including any writes from fn.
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
  // The initial call and synchronous drain stay live until sub returns.
  const commit = commitFor(h);
  state = 0;
  return h;
}) as never;

// ── Dev Builds ───────────────────────────────────────────────────────────────

/** Dev only: q identifies lite sources across tiers. This check cannot distinguish module copies. */
const checkSignal = (s: unknown, op: string): void => {
  if (typeof s !== "object" || s === null || !("q" in s)) {
    report(
      "critical",
      `${op} of ${valueName(s)}, not a stage1/lite signal (a stage1 signal or computed is not one, nor is a sub's handle)`,
    );
  }
};

/** Dev only: a target has p. Full nodes also have p but carry flags in f. */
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

/** Dev only: callback attempts in the current pass, to bound endless write loops. */
let attempts = 0;

/** Dev only: inside the delivery try so an over-limit pass drains before throwing. */
const checkPass = (): void => {
  checkCycle(++attempts, "cycle: a pass ran sub callbacks a million times");
};
