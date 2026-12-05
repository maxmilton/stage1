// The lite tier's signals: subscriptions without dependency tracking or ownership. A differing
// write updates its value immediately. At rest it delivers synchronous work before returning;
// inside a callback or batch it queues notification. `sub` and `scheduledSub` still call their
// callbacks immediately. Write-driven delivery never re-enters a callback, and finite cascades
// drain iteratively.
//
// Public contract and tier profiles: ../../docs/signal-semantics.md.
// Design rationale, testing policy and runtime limits: ../../docs/signal-design.md.
// The I-numbers below describe this implementation, not requirements on other representations.
// Scheduled force survives coalesced trigger/set/restores (SCHED-01).
//
// A Source stores its current value v, newest target s and pending-membership boolean q.
// Every subscription, including the first, allocates an independent Target that is also its handle.
// Targets store the last delivered value v, older neighbour s, callback g and newer neighbour p;
// the newest target's p is its source. There is no embedded callback or record and no promotion.
// Sources can become empty and accept new subscriptions without reviving any disposed handle.
//
// A generic pass walks targets newest first, compares each record with the current source value,
// records before calling, then pops pending sources until the queue is empty. One entry per
// distinct pending source coalesces held writes. A source's q is cleared before its turn so a
// callback can enqueue it again. The current source finishes before another source is popped.
// Initial calls and batch bodies save held and restore it through leave; restoring false drains.
//
// Every notified write uses the same flush walk, including a singleton at rest. The walk
// holds delivery for its complete source traversal and pending-source drain. Development
// uses that same path for scheduled commits so the pass bound counts their first attempt.
//
// Disposal unlinks and clears callback, last value and both graph links immediately. One cursor
// walk.n carries the continuation across user code; disposal repairs it before clearing a target
// it names. Equal-record iterations also advance the cursor, so a skipped suffix cannot retain
// a source graph. No retired-node list or deferred disposal drain is needed.
//
// Generic delivery catches each callback independently, drains, then rethrows an encountered
// error. A failed initial call is disposed before its writes drain. A failing at-rest drain
// also disposes the new subscription because the caller receives no handle. A subscription
// successfully returned inside a held frame remains live if only that frame's later drain throws.
//
// Development checks sit behind process.env.NODE_ENV comparisons: define it as production at
// build time to eliminate diagnostics and their dependencies. Bun, terser and swc production
// builds are checked separately; optional exports should remain removable where practical.
//
// Implementation invariants, at the phases described (native stack exhaustion excluded):
// - I1 Held: at ordinary rest held is false, the queue is empty and walk.n is undefined. Flush
//   holds its complete walk and queue drain. `sub()` and `batch()` save held, set it, then restore their
//   saved boolean with leave. Only restoration to false starts a drain. Nested initial calls
//   and batch bodies remain synchronous, but their writes stay queued under the outer hold.
//   No user code runs between restoration and flush, so there is only one notification walk.
// - I2 Pending: q is true from insertion until the popped source's turn begins. A held differing
//   write pushes an observed source only when q is false. Further writes change its value but
//   neither add entries nor move its pending position. Flush clears q before callbacks, allowing
//   self-writes to request a later turn. An empty queued source still clears q; removing or adding
//   targets does not change membership. Queue storage is O(distinct pending sources), not O(writes).
//   At ordinary rest every q is false. No dirty flag, retired list or disposal entry is required.
// - I3 Records: each candidate target reads the current source value, and every delivery records
//   that value before user code, including when the callback throws. A restored non-NaN value
//   skips subscribers that last received it but reaches one created at an intermediate value.
//   More generally all non-NaN values compare under ===. Self-writes queue another source turn
//   for already visited targets. New targets record their synchronous initial call and prepend ahead
//   of an existing walk's suffix. A completed ordinary pass leaves each live non-NaN record current.
//   Trigger invalidates every existing target's record with private queue, temporarily does the
//   same to source v, then restores through set. A new target does not inherit an earlier invalidation.
// - I4 Handles: p names a newer target or source exactly while the target is live; undefined p means
//   disposed. Dispose reads p once, repairs previous.s and the older target's p, repairs walk.n,
//   then clears v, s, g and p. Both neighbour kinds have s. A retained disposed handle reaches no
//   source, neighbour, callback closure or historical value through its fields. Repeated disposal
//   cannot affect a replacement; every later subscription gets its own target. Source s may be
//   undefined before any subscription, after disposal, or while the now-empty source is still pending.
// - I5 Cursor: before testing each target's record, assign walk.n = target.s. After its callback,
//   resume at that shared cursor because user code may have disposed it or a later target. Disposing
//   the target named by walk.n advances it before clearing its links; repeated removals keep
//   advancing it. Other removals repair only the ordinary links. Prepending targets cannot move
//   the continuation ahead of its suffix. Equal-record iterations make the same cursor update,
//   so normal termination implies walk.n is undefined even after an all-equal suffix. An empty
//   source inherits that state. Immediate clearing therefore cannot interrupt a valid traversal.
// - I6 Errors: private queue is also the no-error sentinel, so any ordinary thrown payload,
//   including undefined or a user-created RangeError, is representable. Generic delivery keeps
//   draining after callback errors, restores held, then throws the last caught payload. `sub()`'s
//   catch disposes before leave, and includes both its initial call and its at-rest drain. A
//   second leave after a failed drain safely restores a saved boolean rather than decrementing
//   depth. Batch uses leave in finally, so exceptional bodies also drain. Native stack exhaustion
//   may interrupt a call, loop or finally and leave records, held, q or the cursor unfinished;
//   delivery and automatic recovery after that resource failure are not promised.
// - I7 Scheduled: state is 0 idle, 1 pending, 2 live. State 2 calls fn during initial execution,
//   that call's at-rest drain, and a scheduled commit including its drain. States 0/1 only submit
//   or coalesce later work. The variable last records fn's last value, or private queue after
//   a forced scheduling check.
//   Before each core notification overwrites its target's record, forced captures record === queue.
//   Both true and false are assigned, including for ordinary subscriptions. A scheduled wrapper consumes
//   the flag while idle/pending before submitting to schedule, preserving trigger force even
//   when a coalesced set changes the value and a later set restores the last live value.
//   State 2 ignores the flag and records its fresh live value before fn. Nested initial calls
//   have state 2, so they cannot consume a surrounding notification's flag. A live commit also
//   enters state 2 before batch(call). Thus no save/restore is needed: every use of the
//   flag has a preceding publication with no intervening user code. This is a same-module
//   protocol under DOMAIN-01, not an interoperability guarantee between runtime copies.
//   The zero-argument wrapper reads source v just before fn; the core's record assignment and
//   this read have no intervening user code. Production commit compares last with s.v and uses
//   batch(call), without a per-commit closure or synthetic source. State remains live through
//   that entire drain, so self-writes may call fn again. Development uses one private source
//   with a permanent private target so the first attempt shares the generic pass bound. Neither
//   object escapes, making its nonempty-list assertion independent of ordinary source emptiness.
//   Undefined h.p cancels the accepted job independently of source reuse. Commit setup and its
//   first delivery are O(1) in source fan-out, excluding cascading writes. Trigger needs no token,
//   generation counter, scheduled-only source property or per-trigger identity allocation.
//
// Execution choices (FREEDOM-01; implementation choices rather than promises):
// - Targets run newest first. Pending sources run newest first by their first queued write. A
//   source finishes its suffix before another is popped. Order-sensitive imperative callbacks
//   may observe different intermediate values or settle differently under another valid order.
// - The last caught generic error wins. A drain error may replace an initial-call or batch-body
//   error. Callback receivers are unspecified; this source uses detached function calls.
// - NaN compares changed under ===. Pending writes still coalesce, but a later source walk may
//   notify a target that already received NaN. No exact NaN duplicate count is promised.
//
// Supported boundaries and runtime limits:
// - A scheduler accepts at most one later invocation per request, outside callbacks and batches;
//   submission performs no reactive operations. Its return value is ignored. It can abandon a
//   disposed job. Submission must not throw; synchronous, duplicate or stale invocation is
//   outside SCHED-01. Development diagnoses submission exceptions with their original cause.
// - Trigger followed by restoration can still notify because it invalidates existing records,
//   not an event count. Repeated held triggers coalesce. Triggering one's own source on every
//   callback is an endless loop. Prefer the documented tick recipe on performance-sensitive paths.
// - Development warns once per source on NaN-over-NaN sets and bounds a pass at a million callback
//   attempts. Attempts beyond that bound throw before changing records and the pass drains;
//   a later equal set does not retry the skipped attempts. Larger legitimate passes also throw.
//   Production endless cascades do not terminate. Native stack-exhaustion recovery is outside I6.
// - Queue length is bounded by simultaneously pending distinct sources. An engine may retain
//   the array's peak backing capacity after pop, but no popped element remains a queue entry.
//   Disposal clears the target's references before returning; an externally retained scheduler
//   callback can still retain its closure and source. Collection timing is not promised.
//
// Layout and code shape:
// - Sources initialize three fields; each independent target initializes four. Generic delivery
//   visits one target shape. Previous links may name either a target or source, both exposing s.
//   Short property names survive ordinary minification without relying on property mangling.
// - Strict undefined and boolean comparisons describe fixed internal domains. One constant box
//   holds the repaired cursor. The forced flag is a boolean only and cannot retain a user graph.
// - Leave shares outer-boundary draining without coupling batch to disposal. Test queue length
//   before pop so the common empty boundary performs no queue removal. Scheduled invalidation
//   reuses the existing record sentinel; each delivered notification publishes one boolean.
// - The uniform target and distinct-source queue avoid retained dead slots and duplicate pending
//   walks, at the cost of an allocation per subscription and slower isolated V8 dispatch.
//   The trade-off is measured in production consumer bundles and mixed UI workloads.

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
 * Lists need a new array. Prefer the documented tick recipe for speed and size.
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
  const commit = (): void => {
    if (process.env.NODE_ENV !== "production" && held === true) {
      report("critical", "a scheduler called back inside a callback or batch");
    }

    // Read after `sub()` returned. Clearing this handle's p cancels its job independently
    // of any later subscription. Keep state live through batch/flush, including its queued writes.
    if (h.p !== undefined) {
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
    }
  };
  const h = sub(s as unknown as ReadonlySignal<unknown>, call) as unknown as Target;
  state = 0;
  return h;
}) as never;

// ── Dev Builds ───────────────────────────────────────────────────────────────

/**
 * Dev only: every source has q, even when empty; targets do not. Full and ultralite shapes lack
 * q; semilite's have it and e. This is a kind diagnostic, not validation of cross-copy runtime
 * interoperability.
 */
const checkSignal = (s: unknown, op: string): void => {
  if (typeof s !== "object" || s === null || !("q" in s) || "e" in s) {
    report(
      "critical",
      `${op} of ${valueName(s)}, not a stage1/lite signal (a stage1 signal or computed is not one, nor is a sub's handle)`,
    );
  }
};

/** Dev only: a target has p; a full-tier handle additionally has f; a semilite node has e. */
const checkHandle = (x: unknown): void => {
  if (typeof x === "object" && x !== null && "q" in x && !("e" in x)) {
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
