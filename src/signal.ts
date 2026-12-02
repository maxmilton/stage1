// Signals, computeds, effects, subs and scopes: an ownership-first intrusive tree over a
// single-colour, value-recording dependency graph. An effect, sub or scope owns the effects, subs,
// computeds, scopes and cleanups (`defer`) its run, or a `within` it, creates: they are disposed,
// newest first, when it is disposed, and an effect's also before it re-runs.
//
// Public contract and tier profiles: ../docs/signal-semantics.md.
// Design rationale, testing policy and known limitations: ../docs/signal-design.md.
// The I-numbers below describe this implementation; they do not constrain other representations.
//
// Dev checks sit behind `process.env.NODE_ENV !== "production"`: a production build (which must
// define it, e.g. `define: { "process.env.NODE_ENV": '"production"' }` in Bun.build) drops them
// whole, so they cost no bytes there.
//
// Implementation invariants, at the phases described (native stack exhaustion excluded):
// - I1 Marking propagates from a newly marked node to its subscribers, stopping at marked nodes.
//   Ordinary runs restore that closure through repair. This is not a global invariant: validation
//   clears a mark when it descends into a node, and a scheduled check may leave later computed
//   dependencies marked under its unmarked runner until its callback (I10).
//   Clearing on descent also makes validation terminate on cycles, which remain unsupported.
// - I2 A link's `v` is the value its subscriber read, or, after a `trigger` of its dependency,
//   `queue`: no node holds it (unless a RangeError cut a trigger short), so the next check sees a
//   change. A run that reads a source again after its stamp was voided (I4) links it again, so
//   every value the run read has a link. A node is current when every link's `v` is its
//   dependency's current `v` (dependencies validated first). A computed's throw is a new `v` each
//   time (a box of the error, Flags.Thrown).
// - I3 Owners and cleanup nodes keep their children in `s`, newest first. A
//   child's `n` is its older sibling and `p` its newer one, or its owner if it is the newest.
//   Effects, subs and scopes keep in `o` their climb target: the nearest effect or sub above them.
// - I4 Stamp: `runId` is the running reader's id (an effect's or sub's run or first run, a
//   computed's evaluation). Each run takes a fresh id from `lastRunId` and gives back the id it
//   found when it ends, so what runs inside it (a nested run, untracked code) leaves its id as it
//   was. A source's `o` is the id of the last run that read it (None: none); before id reuse,
//   `o === runId` means the running reader linked it in this run. `set` above depth 0 and an
//   evaluation reset it (its value may change while a run that read it is open). A read first
//   tries the link after the cursor (static re-runs), then the stamp. Ids repeat after 2^30 runs.
// - I5 Cursor: while an effect, sub or computed runs, its `v` is the last dependency link its run
//   read (undefined before the first); the run's end stores the cleanup or value there.
// - I6 A marked effect is queued or running. A running effect a write marks (its own, its
//   cleanups', its children's first runs') does not run again for it: its run's end validates its
//   marked dependencies (restoring I1) and unmarks it, so its queue entry does nothing. Its links
//   keep the values it read, so a later check re-runs it if the write changed them for good. A sub
//   stays marked instead: its queue entry calls its fn again if the value moved, and what climbs
//   to it waits for that (`climb`: nothing runs while an effect or sub above it is marked).
// - I7 `depth` is above 0 while a batch, flush, effect's or sub's first run or disposal is open:
//   writes then only mark and queue. A scope's body does not hold it (owner scopes), nor does a
//   `within`: at depth 0 their writes run what they reach at once. At a completed delivery boundary
//   no effect is marked or running (computeds stay marked until read) and no tracker is set; a
//   computed evaluated by a later get may set a tracker while depth stays 0. The owner at that
//   boundary is none, the scope whose body runs, or a `within` target. A re-run sets tracker and
//   owner and leaves them set (its teardown runs as its own); the flush gives back the owner it
//   found and no tracker.
// - I8 Teardown: children and cleanup nodes newest first, in one list, then the node's own
//   cleanup. A node leaves its owner's list only when its teardown is done, so a `dispose` that
//   re-enters a teardown (a cleanup disposing an ancestor) drains its remaining work first.
//   An already executing cleanup still returns to its original caller afterward.
// - I9 Cleanup exceptions are caught (dev builds console.error them; production drops them), so
//   they do not interrupt ordinary teardown. A dispose may still throw when its end flushes a
//   notification caused by a cleanup's write and that notification throws.
// - I10 A scheduled effect or sub (`scheduledEffect`, `scheduledSub`) calls its fn in its first
//   run, the flush that run ends, and the flush its scheduler's callback starts (live runs), as
//   effect() and sub() do. Its other runs are checks: a check calls no fn, preserves the
//   dependencies and cleanup of the last live run, and asks the scheduler once. Flags.Persistent
//   runners skip `trimDeps`: a sub has one fixed dependency, and a scheduled effect's check reads
//   no new dependencies. A check leaves `v` as its cleanup, not a cursor (I5). The callback
//   validates it again and starts a flush with it only if a value still differs. An effect is
//   Flags.Runner|Flags.Persistent between live runs (a check keeps its children and cleanup) and
//   Flags.Runner during them (its teardown, and writes that reach it, as I6).
//
// Execution choices (FREEDOM-01; what this core does, not promises):
// - Sibling order: creation order (the stack drain). Several errors in one flush: the last one
//   thrown reaches the caller. Cross-source work follows the runner stack; applications must not
//   depend on its interleaving with pending siblings. Parent-first validation still applies.
// - Exact NaN notification counts and callback receivers are not promised. Callbacks must not
//   depend on `this`; use owner() where ownership is needed.
//
// Unsupported use and runtime limits:
// - Writes in a computed's getter, cycles and endless write loops (production). Dev builds throw
//   for a loop at a flush's millionth run, and for each run the flush still has queued.
// - After native stack exhaustion out of a write, flush, batch end or dispose, the graph is
//   unspecified, but the call returns by throwing (no hang): each retry of the flush consumes an
//   entry or unmarks a runner (`flush`, `climb`). A runner whose update overflowed misses that
//   write, and later ones that reach it only through a computed it read (that stays marked: marks
//   stop there) until something reads that computed. A batch whose end overflows, or a dispose
//   (also a failed first run's) whose teardown does, leaves `depth` above 0: nothing runs after it.
//   A trigger it cuts short can leave `queue` as the signal's value, its own lost: `set` one before
//   using the signal again. One in a read (a first read of a very deep chain) is boxed by a getter
//   it unwinds to, maybe before that getter's read was linked: it and what reads it can then throw
//   it for good, whatever changes. An application-thrown RangeError is an ordinary exception.
// - Between runs of a flush the owner is the last run's: computed getters validated there must
//   not create or ask owner() (dev errors). Ownership does not belong to a computed's evaluation.
//
// Lifecycle and delivery boundary details (see the public contract):
// - Cleanup reads are untracked. What a cleanup creates belongs to the ambient owner: during a
//   re-run's teardown, the effect re-running (I7); during explicit disposal, the caller's owner.
// - A trigger, then a set back to the value its readers read, before they run (in a batch or a
//   run) still runs them: an extra run, never a missed one. A sub that triggers its source on every
//   call is an endless write loop.
// - A sub's later call that writes its source and then throws is called again in the same flush.
//   A node whose creation rethrows an error from the flush that ends its own effect()/sub() is
//   disposed. A computed as a sub's source works as `get` reads it (its error reaches the writer).
//
// Known implementation limitations, not guarantees for other implementations:
// ../docs/signal-design.md#known-limitations-and-proposed-changes
// - Ids wrap after 2^30 runs; a retained old stamp can collide with a reused id (I4).
// - Under a disposed owner, a cleanup still creates under that owner: an open run's end disposes
//   it, but a teardown that disposed its own effect ends no run, so later creations can live on.
//   Dev builds throw for reactive creation there, except during a sub's call.
// - A `within` whose target is disposed during its fn: what fn then makes under it lives on until
//   the target is disposed again (dev builds throw at the creation or when fn returns, even where
//   an open run of the target, or of an owner above it, would dispose it).

// oxlint-disable no-bitwise no-param-reassign no-use-before-define
// Short names, `=== undefined` tests and chained assignments are deliberate (bytes; V8 speed), and
// dev checks read process.env.
// oxlint-disable id-length no-continue no-multi-assign no-negated-condition no-shadow
// oxlint-disable node/no-process-env unicorn/no-negated-condition unicorn/no-useless-undefined
// oxlint-disable unicorn/number-literal-case typescript/explicit-member-accessibility
// oxlint-disable typescript/non-nullable-type-assertion-style typescript/no-unsafe-call
// oxlint-disable typescript/prefer-optional-chain
// The const enums are plain bit flags and numbers:
// oxlint-disable oxc/bad-bitwise-operator

import {
  checkCleanupResult,
  checkCycle,
  checkedSchedule,
  checkNaN,
  checkRow,
  report,
  unwatched,
  valueName,
} from "./dev.ts";

// ── Types ──────────────────────────────────────────────────────────

declare const brand: unique symbol;
declare const writable: unique symbol;
declare const valueType: unique symbol;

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

/** Trigger needs the writable capability, not the type of a replacement value. */
type TriggerableSignal<T> = ReadonlySignal<T> & {
  readonly [writable]: (value: never) => void;
};

/** An opaque handle to a computed outcome. */
export interface Computed<out T> {
  readonly [brand]: "computed";
  readonly [valueType]: T;
}

/** Handle of an effect or sub, including their scheduled forms. */
export interface Effect {
  readonly [brand]: "effect";
}

export interface Scope {
  readonly [brand]: "scope";
}

/**
 * Arranges at most one later invocation of `run` per accepted request, outside every batch,
 * reactive callback and computed evaluation. Submission must not throw or perform reactive
 * operations. Return values and callback arguments are ignored. A disposed runner's request
 * may be abandoned; repeated or stale invocations are unsupported.
 * See SCHED-01 in docs/signal-semantics.md.
 */
export type Scheduler = (run: () => void) => unknown;

/** A context key: `provide` registers a `T` by it, `inject` finds one. */
export interface Context<in out T> {
  readonly [brand]: "context";
  /** Type only: `T` is written and read, so a key is invariant in it. */
  readonly [valueType]: (value: T) => T;
}

// ── Representation ──────────────────────────────────────────────────────────

/** Node kinds and states. */
const enum Flags {
  Signal = 0, // signal: no bits; test kinds with !(f & (Flags.Computed | Flags.Runner | Flags.Persistent))
  Computed = 1,
  Runner = 2, // runner: an effect or sub
  Persistent = 4, // keeps its children until disposed: scope (a fn), cleanup node (none); with Flags.Runner, a sub
  Marked = 8, // marked: a dependency may have changed since the last run or evaluation
  Disposed = 16,
  Thrown = 32, // computed: its getter threw; `v` is a box `{ v }` of the error
  Evaluating = 64, // dev builds only: a computed whose getter is running (cycle check)
}

/** Run identifiers wrap below 2^30 to stay small integers; None is no run's. */
const enum RunId {
  Mask = 0x3fffffff,
  None = -1,
}

/**
 * An object literal, made in one place (`track`) in this field order: with a class,
 * a GC after the last Link died deoptimized every function that used one (V8).
 */
interface Link {
  D: Node; // dependency
  S: Node; // subscriber
  v: unknown; // the value S read from D (I2)
  d: Link | undefined; // next dependency of S (continues S's `d`)
  p: Link | undefined; // previous (newer) subscriber of D
  n: Link | undefined; // next (older) subscriber of D (named apart from Node.s: sharing it stops JSC inlining run)
}

class Node {
  declare f: Flags; // bit flags
  declare v: unknown; // signal/computed: value (or error, Flags.Thrown); runner: its cleanup; running: cursor (I5)
  declare g: (() => unknown) | undefined; // computed getter; effect/sub fn; scope fn (body only)
  declare d: Link | undefined; // dependencies, in read order
  declare s: Link | Node | undefined; // signal/computed: subscriber links; runner: children
  declare o: Node | number | undefined; // signal/computed: stamp (I4); effect/sub/scope: reactive ancestor, climb target (I3)
  declare n: Node | undefined; // older sibling
  declare p: Node | undefined; // newer sibling, or the owner (I3)
  constructor(f: Flags, g: (() => unknown) | undefined, v: unknown, p: Node | undefined) {
    this.f = f;
    this.v = v;
    this.g = g;
    this.d = undefined;
    this.s = undefined;
    this.o = RunId.None;
    this.n = undefined;
    this.p = p;
  }
}

/** Scoped context tracking registry. */
type Registry = WeakMap<Node, { v: unknown }>;

// ── State ──────────────────────────────────────────────────────────

/** The effect, sub or computed whose reads subscribe it. */
let tracker: Node | undefined;

/** The owner of what is created now. */
let owner: Node | undefined;

/** The running reader's id (I4). */
let runId = 0;

/** The last run id handed out. */
let lastRunId = 0;

/** Batches, flushes, first runs and disposals in progress: runners wait while above 0 (I7). */
let depth = 0;

/** Runners to execute (a stack: the flush pops the newest entry); also a value no node holds (I2). */
const queue: (Node | undefined)[] = [];

let tail = 0;

/**
 * Walk stack (links), shared by markSubscribers and depsChanged; each walk pops back to where it
 * started.
 */
const stack: (Link | undefined)[] = [];

let sp = 0;

// ── Values ──────────────────────────────────────────────────────────

export const signal = <T>(value: T): Signal<T> =>
  new Node(Flags.Signal, undefined, value, undefined) as unknown as Signal<T>;

/**
 * A lazy memo of `fn`: valid cached reads preserve its value, including object identity. Reads
 * through get track dependencies; untracked reads are snapshots taken when the getter evaluates.
 * See ../docs/signal-semantics.md (COMP-01) for getter restrictions and cache validity.
 */
export const computed = <T>(fn: () => T): Computed<T> =>
  createNode(Flags.Computed | Flags.Marked, fn, undefined) as unknown as Computed<T>;

export const get = <T>(source: ReadonlySignal<T> | Computed<T>): T => {
  const s = source as unknown as Node;
  if (process.env.NODE_ENV !== "production") checkNode(s, "get", "a signal or computed");
  // Signals and current computeds take one test; dev builds also send disposed and running ones,
  // and runners (a cast reaches them: a tracked read would overwrite their climb target, `o`)
  if (
    s.f
    & (process.env.NODE_ENV !== "production"
      ? Flags.Marked
        | Flags.Thrown
        | Flags.Disposed
        | Flags.Evaluating
        | Flags.Runner
        | Flags.Persistent
      : Flags.Marked | Flags.Thrown)
  ) {
    return pull(s) as T;
  }
  const t = tracker;
  if (t !== undefined) track(s, t);
  return s.v as T;
};

export const set = <T>(signal: Signal<T>, value: NoInfer<T>): void => {
  const s = signal as unknown as Node;
  if (process.env.NODE_ENV !== "production") {
    if (inComputed()) report("critical", "set inside a computed");
    checkSignal(s, "set");
    checkNaN(s, value);
  }
  if (s.v !== value) {
    s.v = value;
    const l = s.s as Link | undefined;
    if (l !== undefined) {
      if (depth !== 0) {
        markSubscribers(l);
        // A run in progress that read it reads it again through the slow path (I4)
        s.o = RunId.None;
      } else notify(l, value);
    }
  }
};

/**
 * Notifies what read `signal` that its value changed in place: a `set` of a value no reader has
 * seen (its readers' links forget the value they read, I2), without replacing or comparing it.
 * Shallow: a computed that returns the same reference stops it. A list needs a new array instead.
 *
 * NOTE: It is recommended to use the documented "tick" recipe, as it is both faster and smaller
 * than this function. This is provided for convenience and simplicity.
 */
export const trigger = <T>(signal: TriggerableSignal<T>): void => {
  const s = signal as unknown as Node;
  // Before any write: a computed boxes this throw, and the signal must keep its value and its
  // readers' links the values they read
  if (process.env.NODE_ENV !== "production") {
    if (inComputed()) report("critical", "trigger inside a computed");
    checkSignal(s, "trigger");
  }
  const value = s.v;
  // No node holds `queue`: every reader's next check sees a changed value, and so does `set`
  for (let l = s.s as Link | undefined; l !== undefined; l = l.n) l.v = queue;
  s.v = queue;
  set(signal as Signal<T>, value as T);
};

// ── Runners and lifecycle ──────────────────────────────────────────────────────────

/** Runs `fn` now and again after the values it read change; a returned function is its cleanup. */
// oxlint-disable-next-line typescript/no-invalid-void-type
export const effect = (fn: () => void | (() => void)): Effect =>
  startNode(createNode(Flags.Runner, fn, undefined)) as unknown as Effect;

/**
 * Calls `fn(value)` untracked now and after each change of `source` (a signal, or a computed read
 * as `get` reads it); a write to it during `fn` calls `fn` again after it returns, until the value
 * is stable. What `fn` creates belongs to the sub, across calls, until the sub is disposed. A sub
 * is a persistent runner that keeps its children (Flags.Runner|Flags.Persistent) and stays marked
 * after its own writes (I6, `repair`).
 */
export const sub = <T>(source: ReadonlySignal<T> | Computed<T>, fn: (value: T) => void): Effect =>
  startNode(
    createNode(
      Flags.Runner | Flags.Persistent,
      (): void => {
        const value = get(source);
        // `startNode` or the flush gives the tracker back
        tracker = undefined;
        if (process.env.NODE_ENV !== "production") {
          subDepth++;
          try {
            fn(value);
          } finally {
            subDepth--;
          }
        } else fn(value);
      },
      undefined,
    ),
  ) as unknown as Effect;

/**
 * Runs `fn` once, untracked, as the owner of what it creates; a returned function
 * runs when the scope is disposed, after its children.
 */
// oxlint-disable-next-line typescript/no-invalid-void-type
export const scope = (fn: () => void | (() => void)): Scope =>
  startNode(createNode(Flags.Persistent, fn, undefined)) as unknown as Scope;

/** Calls `fn` when the current owner is disposed or, for an effect, before its next run. */
export const defer = (fn: () => void): void => {
  if (process.env.NODE_ENV !== "production" && owner === undefined) {
    report("warn", "defer outside an effect, sub, or scope; its fn is never called");
  }
  createNode(Flags.Persistent, undefined, fn);
};

/**
 * Disposes `handle` and what it owns: children first, then its cleanup. Idempotent. Cleanup
 * exceptions do not interrupt teardown; notifications caused by cleanup writes may throw when
 * this call delivers them. A body already running continues; its remaining disposal work is
 * finished when that run ends (LIFE-01 in ../docs/signal-semantics.md).
 */
export const dispose = (handle: Effect | Scope | Computed<unknown>): void => {
  const n = handle as unknown as Node;
  if (process.env.NODE_ENV !== "production") {
    if (inComputed()) report("critical", "dispose inside a computed");
    checkNode(n, "dispose", "an effect, sub, scope, or computed");
    if (!(n.f & (Flags.Computed | Flags.Runner | Flags.Persistent)))
      report("critical", "dispose of a signal");
    if (n.f & Flags.Computed && !(n.f & Flags.Disposed) && n.s !== undefined) {
      report("warn", "dispose of a computed that still has readers; a later get of it throws");
    }
  }
  depth++;
  disposeNode(n);
  leave();
};

export const batch = <T>(fn: () => T): T => {
  depth++;
  try {
    return fn();
  } finally {
    leave();
  }
};

/** Runs `fn` without subscribing; the owner stays. */
export const untracked = <T>(fn: () => T): T => {
  const prevTracker = tracker;
  tracker = undefined;
  try {
    return fn();
  } finally {
    tracker = prevTracker;
  }
};

// ── Scheduled ──────────────────────────────────────────────────────────

/**
 * Runs `fn` now, as `effect` does. After that, a change to a value it read asks `schedule` (default
 * `queueMicrotask`) to run it later instead: changes made before then coalesce, and it runs then
 * only if an observation remains unsatisfied (restored values without forced invalidation run
 * nothing). Its children and cleanup stay until that run or its disposal. In the flush that runs
 * it, it is an effect: a write that reaches it there runs it again in that flush, and its own
 * writes do not (I6). Coalescing pending changes does not promise at most one live run per
 * scheduler callback or animation frame.
 */
export const scheduledEffect = (
  // oxlint-disable-next-line typescript/no-invalid-void-type
  fn: () => void | (() => void),
  schedule: Scheduler = queueMicrotask,
): Effect => {
  let pending = false;
  const commit = (): void => {
    if (process.env.NODE_ENV !== "production") checkCallback();
    // Disposed: `disposeNode` dropped its dependencies, so nothing differs
    if (pending) {
      pending = false;
      if (depsChanged(n)) {
        // Live (I10) for the flush, even if it throws
        n.f ^= Flags.Persistent;
        try {
          flush(n);
        } finally {
          n.f ^= Flags.Persistent;
        }
      }
    }
  };
  const n = startNode(
    createNode(
      Flags.Runner,
      (): unknown => {
        const r = tracker as Node;
        if (!(r.f & Flags.Persistent)) return fn();
        // A check: the run's end preserves dependencies and stores the cleanup back.
        const cleanup = r.v;
        // Record pending after successful submission; a throwing scheduler is unsupported.
        if (!pending) {
          if (process.env.NODE_ENV !== "production") checkedSchedule(schedule, commit);
          else schedule(commit);
          pending = true;
        }
        return cleanup;
      },
      undefined,
    ),
  );
  n.f ^= Flags.Persistent;
  return n as unknown as Effect;
};

/**
 * Calls `fn(value)` now, as `sub` does. After that, a change to `source` asks `schedule` (default
 * `queueMicrotask`) to call it later instead: changes made before then coalesce into one call with
 * the latest value, and none if the value is restored without forced invalidation. What `fn`
 * creates belongs to it, across calls, until it is disposed. In the flush that calls it, it is a
 * sub: a write to `source` in `fn` calls `fn` again after it returns. Coalescing pending changes
 * does not promise at most one live call per scheduler callback or animation frame.
 */
export const scheduledSub = <T>(
  source: ReadonlySignal<T> | Computed<T>,
  fn: (value: T) => void,
  schedule: Scheduler = queueMicrotask,
): Effect => {
  // 0: idle, 1: pending, 2: live (I10)
  let state = 2;
  const commit = (): void => {
    if (process.env.NODE_ENV !== "production") checkCallback();
    // No pending test: a sub's flush leaves its link current (it calls fn again until the value is
    // stable), so an extra callback finds nothing changed, or calls fn early. Disposed:
    // `disposeNode` dropped its dependency, so nothing differs
    state = 0;
    if (depsChanged(n)) {
      state = 2;
      try {
        flush(n);
      } finally {
        state = 0;
      }
    }
  };
  const n = startNode(
    createNode(
      Flags.Runner | Flags.Persistent,
      (): void => {
        if (state & 2) {
          const value = get(source);
          tracker = undefined;
          if (process.env.NODE_ENV !== "production") {
            subDepth++;
            try {
              fn(value);
            } finally {
              subDepth--;
            }
          } else fn(value);
        } else if (!state) {
          if (process.env.NODE_ENV !== "production") checkedSchedule(schedule, commit);
          else schedule(commit);
          state = 1;
        }
      },
      undefined,
    ),
  );
  state = 0;
  return n as unknown as Effect;
};

// ── Ownership and context ──────────────────────────────────────────────────────────

/**
 * The effect, sub or scope that owns what is created now, if any: keep it to create under it later
 * (an event, timer or promise callback) with `within`.
 */
const getOwner = (): Effect | Scope | undefined => {
  if (process.env.NODE_ENV !== "production" && inComputed()) {
    report("critical", "owner inside a computed");
  }
  return owner as unknown as Effect | Scope | undefined;
};
export { getOwner as owner };

/**
 * The effect, sub or scope that owns `handle`, if any: undefined for a root, and for a node
 * disposed and detached. Teardown keeps it linked until detachment, which reentrant disposal may
 * finish before an outer cleanup returns. Not its climb target (`o`, I3): that skips scopes. Walks
 * the newer siblings (I3: the owner is the `p` whose newest child is the node walked from), so it
 * takes one step for its owner's newest child and one more per newer sibling, however they were
 * made.
 */
export const ownerOf = (handle: Effect | Scope | Computed<unknown>): Effect | Scope | undefined => {
  let n = handle as unknown as Node;
  let p = n.p;
  while (p !== undefined && p.s !== n) p = (n = p).p;
  return p as unknown as Effect | Scope | undefined;
};

/**
 * Runs `fn` untracked as the owner `target`: what it creates belongs to `target`, as if its run had
 * created it (an effect disposes it before its next run). Not batched, as a scope's body. Gives
 * back the owner and tracker it found, even if `fn` throws, and returns what `fn` returns. A
 * disposed `target`: does not call `fn` and returns undefined. Only `fn`'s synchronous part runs as
 * the owner: after an `await`, nothing owns.
 */
export const within = <T>(target: Effect | Scope, fn: () => T): T | undefined => {
  if (process.env.NODE_ENV !== "production") {
    if (inComputed()) report("critical", "within inside a computed");
    checkNode(target, "within", "an effect, sub, or scope");
    if (!((target as unknown as Node).f & (Flags.Runner | Flags.Persistent))) {
      report("critical", "within of a signal or computed");
    }
  }
  if ((target as unknown as Node).f & Flags.Disposed) return undefined;
  const prevTracker = tracker;
  const prevOwner = owner;
  tracker = undefined;
  owner = target as unknown as Node;
  try {
    if (process.env.NODE_ENV !== "production") {
      // Its caller chose the owner: no list's row check applies to what fn makes
      const value = unwatched(fn);
      // Disposed during fn, which made something under it after: unless a run of it (or of an
      // owner above it) is open, nothing disposes that; the check does not tell the cases apart
      if (
        (target as unknown as Node).f & Flags.Disposed
        && (target as unknown as Node).s !== undefined
      ) {
        report(
          "critical",
          "effect, sub, computed, scope, or defer under a within target disposed during its fn",
        );
      }
      return value;
    }
    return fn();
  } finally {
    tracker = prevTracker;
    owner = prevOwner;
  }
};

// A value found by ownership position rather than passed down: `provide` registers it on the
// current owner, `inject` returns the one of the nearest owner, from the current one up
// (`ownerOf`). Not reactive: inject subscribes nothing, and a provide reaches only later injects
// (provide a signal for a value that changes). A key is a WeakMap from owner to a box `{ v }`: an
// explicit undefined shadows, and a replace (a sub's later call) is a field write that adds no
// cleanup. The first provide on an owner defers the delete: an effect's before its re-run, a
// scope's or sub's at disposal. Weak: a key keeps no owner alive.

/** A new context key: two keys never share registrations, whatever their `T`. */
export const context = <T>(): Context<T> => new WeakMap() as unknown as Context<T>;

/**
 * Registers `value` for `key` on the current owner, for it and what it owns (the nearest one wins);
 * again on the same owner, replaces it for later injects. An explicit undefined shadows an
 * ancestor's value. Goes with the owner's disposal (an effect's: before its re-run). Makes no
 * owner.
 */
export const provide = <T>(key: Context<T>, value: NoInfer<T>): void => {
  if (process.env.NODE_ENV !== "production") {
    if (inComputed()) report("critical", "provide inside a computed");
    // Production builds throw too: the WeakMap's TypeError for an undefined key
    if (owner === undefined) report("critical", "provide outside an effect, sub, or scope");
  }
  const o = owner as Node;
  const m = key as unknown as Registry;
  const e = m.get(o);
  if (e !== undefined) e.v = value;
  else {
    // Before the set: a defer that throws leaves nothing registered
    defer(() => {
      m.delete(o);
    });
    m.set(o, { v: value });
  }
};

/**
 * The value of `key` the current owner or the nearest owner above it registered, or undefined if
 * none did (or nothing owns). Subscribes nothing: resolve once, while the owner is built, and keep
 * the result. One WeakMap get per owner climbed, plus ownerOf's steps over newer siblings.
 */
export const inject = <T>(key: Context<T>): T | undefined => {
  if (process.env.NODE_ENV !== "production" && inComputed()) {
    report("critical", "inject inside a computed");
  }
  const m = key as unknown as Registry;
  for (
    let n = owner;
    n !== undefined;
    n = ownerOf(n as unknown as Effect) as unknown as Node | undefined
  ) {
    const e = m.get(n);
    if (e !== undefined) return e.v as T;
  }
  return undefined;
};

// ── Dependency graph ──────────────────────────────────────────────────────────

/** `get` of a computed that is marked (or new) or holds an error. */
const pull = (n: Node): unknown => {
  if (process.env.NODE_ENV !== "production") {
    if (n.f & (Flags.Runner | Flags.Persistent))
      report("critical", "get of an effect, sub, or scope");
    if (n.f & Flags.Disposed) report("critical", "get of a disposed computed");
    if (n.f & Flags.Evaluating) report("critical", "cycle: a computed read itself");
  }
  if (n.f & Flags.Marked) refresh(n);
  const t = tracker;
  if (t !== undefined) track(n, t);
  if (n.f & Flags.Thrown) throw (n.v as { v: unknown }).v;
  return n.v;
};

/**
 * Subscribes running consumer `n` to source `s` at its cursor, unless this run did already (I4,
 * I5).
 */
const track = (s: Node, n: Node): void => {
  const cursor = n.v as Link | undefined;
  const next = cursor === undefined ? n.d : cursor.d;
  if (next !== undefined && next.D === s) {
    // Read here last run (static re-runs)
    next.v = s.v;
    n.v = next;
    s.o = runId;
  } else if (s.o !== runId) {
    // First read in this run, or again after a write voided its stamp (I2)
    s.o = runId;
    const first = s.s as Link | undefined;
    const l: Link = { D: s, S: n, v: s.v, d: next, p: undefined, n: first };
    if (first !== undefined) first.p = l;
    s.s = l;
    if (cursor === undefined) n.d = l;
    else cursor.d = l;
    n.v = l;
  }
};

/** Unlinks `l` and the dependencies after it from their dependencies' subscribers. */
const unlinkDeps = (l: Link | undefined): void => {
  for (; l !== undefined; l = l.d) {
    if (l.p === undefined) l.D.s = l.n;
    else l.p.n = l.n;
    if (l.n !== undefined) l.n.p = l.p;
  }
};

/**
 * Ends a run of `n` whose cursor is `last`: drops the dependencies after it
 * (not read again), if any.
 */
const trimDeps = (n: Node, last: Link | undefined): void => {
  const l = last === undefined ? n.d : last.d;
  if (l !== undefined) {
    if (last === undefined) n.d = undefined;
    else last.d = undefined;
    unlinkDeps(l);
  }
};

/**
 * Brings marked computed `c` up to date: evaluates it if it is new or a
 * dependency's value changed.
 */
const refresh = (c: Node): void => {
  if (c.d === undefined || depsChanged(c)) recompute(c);
  else c.f &= ~Flags.Marked;
};

/**
 * Evaluates computed `c` as a run of its own (I4), boxing a throw (Flags.Thrown): a new box each
 * time, so a throw is a change even from a return, or a throw, of the same value (I2). Then trims
 * its dependencies.
 */
const recompute = (c: Node): void => {
  const prevTracker = tracker;
  const prevRunId = runId;
  tracker = c;
  runId = lastRunId = (lastRunId + 1) & RunId.Mask;
  // Its value may change: a run in progress that read it reads it again through the slow path
  c.o = RunId.None;
  c.f &= ~(Flags.Marked | Flags.Thrown);
  c.v = undefined;
  if (process.env.NODE_ENV !== "production") {
    c.f |= Flags.Evaluating;
    evaluating++;
  }
  let value: unknown;
  try {
    value = (c.g as () => unknown)();
  } catch (error) {
    value = { v: error };
    c.f |= Flags.Thrown;
  }
  if (process.env.NODE_ENV !== "production") {
    c.f &= ~Flags.Evaluating;
    evaluating--;
  }
  tracker = prevTracker;
  runId = prevRunId;
  const last = c.v as Link | undefined;
  c.v = value;
  trimDeps(c, last);
};

/**
 * Validates `n` (I1, I2): whether a dependency's value differs from the one `n`
 * read, after  re-evaluating the marked computeds on the way (iteratively: chains
 * may be deep). Its caller unmarks `n`.
 */
const depsChanged = (n: Node): boolean => {
  const base = sp;
  let l = n.d;
  for (;;) {
    if (l === undefined) {
      // The node's dependencies are all as it read them; back to its reader's link
      if (sp === base) return false;
      l = stack[--sp] as Link;
    } else {
      const d = l.D;
      if (d.f & Flags.Marked) {
        d.f &= ~Flags.Marked;
        stack[sp++] = l;
        l = d.d;
      } else if (l.v === d.v) {
        l = l.d;
      } else {
        if (sp === base) return true;
        recompute(l.S);
        l = stack[--sp] as Link;
      }
    }
  }
};

/** Marks the subscriber of `l`, its older siblings and what reads them (I1); queues the runners. */
const markSubscribers = (l: Link): void => {
  const base = sp;
  for (;;) {
    const n = l.S;
    const f = n.f;
    if (!(f & Flags.Marked)) {
      n.f = f | Flags.Marked;
      if (f & Flags.Runner) queue[tail++] = n;
      else if (n.s !== undefined) {
        if (l.n !== undefined) stack[sp++] = l.n;
        l = n.s as Link;
        continue;
      }
    }
    if (l.n !== undefined) l = l.n;
    else if (sp === base) return;
    else l = stack[--sp] as Link;
  }
};

// ── Lifecycle and delivery ──────────────────────────────────────────────────────────

/** A new node, the newest child of the current owner (I3). */
const createNode = (f: Flags, g: (() => unknown) | undefined, v: unknown): Node => {
  const o = owner;
  if (process.env.NODE_ENV !== "production") {
    if (inComputed()) {
      report("critical", "effect, sub, computed, scope, or defer inside a computed");
    }
    // The owner disposed itself in this run: its end disposes what the rest creates, so only a
    // cleanup (it then runs) is meaningful. A sub's call is exempt, however deep the owner: it may
    // be a list's reconcile that cannot stop when a row's cleanup or effect disposed the sub; the
    // ends of the runs in progress dispose what the rest made, silently (a `within` target that
    // died during its fn may have no such end: `within` checks it when fn returns)
    if (o !== undefined && o.f & Flags.Disposed && subDepth === 0 && g !== undefined) {
      report("critical", "effect, sub, computed, or scope under a disposed owner");
    }
    // Unscoped: made straight under a re-running wiring (an effect or sub), and not a scope
    // (Flags.Persistent with a fn; a sub, Flags.Runner|Flags.Persistent, and a cleanup node,
    // Flags.Persistent with none, are not)
    checkRow(
      o,
      o !== undefined && (o.f & Flags.Runner) !== 0 && (f !== Flags.Persistent || g === undefined),
    );
  }
  const n = new Node(f, g, v, o);
  if (o !== undefined) {
    const first = o.s as Node | undefined;
    if (first !== undefined) {
      first.p = n;
      n.n = first;
    }
    o.s = n;
  }
  return n;
};

/**
 * First run of a new effect, sub or scope: no teardown or `trimDeps` (a first run only appends
 * links), and the tracker, owner and run id given back. An effect's or sub's holds the flush like
 * a batch (a scope's body does not: I7); if the run or the flush after it throws, the node is
 * disposed.
 */
const startNode = (n: Node): Node => {
  const prevTracker = tracker;
  const prevOwner = owner;
  const prevRunId = runId;
  const prevDepth = depth;
  // Its climb target (I3): its owner if that is an effect or sub, else its owner's
  n.o = prevOwner === undefined || prevOwner.f & Flags.Runner ? prevOwner : prevOwner.o;
  owner = n;
  if (n.f & Flags.Runner) {
    depth++;
    tracker = n;
    runId = lastRunId = (lastRunId + 1) & RunId.Mask;
  } else tracker = undefined;
  try {
    n.v = (n.g as () => unknown)();
    tracker = prevTracker;
    owner = prevOwner;
    runId = prevRunId;
    if (process.env.NODE_ENV !== "production") checkCleanupResult(n);
    // Disposed during its run: dispose what the rest of it linked and made, and its cleanup
    if (n.f & Flags.Disposed) disposeNode(n);
    else if (n.f & Flags.Marked) repair(n);
    if (n.f & Flags.Runner) leave();
    // A scope never runs again: it lets its fn (and what that holds) go
    else n.g = undefined;
  } catch (error) {
    tracker = prevTracker;
    owner = prevOwner;
    runId = prevRunId;
    depth = prevDepth;
    dispose(n as unknown as Effect);
    throw error;
  }
  return n;
};

/** Runs what a write outside batches and runs reaches, through its first subscriber link `l`. */
const notify = (l: Link, value: unknown): void => {
  // A differing direct observation proves eligibility. Restoration must check the other retained
  // observations: self-suppressed writes can leave them stale even with only one link here.
  if (l.n === undefined && l.S.f & Flags.Runner) {
    if (l.v !== value || depsChanged(l.S)) flush(l.S);
  } else {
    markSubscribers(l);
    if (tail !== 0) flush();
  }
};

/** Leaves a batch, first run or disposal: the outermost one runs what was queued. */
const leave = (): void => {
  if (--depth === 0 && tail !== 0) flush();
};

/**
 * Runs `r` (a write's only reader), then every queued runner, the newest entry first (siblings in
 * creation order). A throw does not stop it: every entry runs, then one error reaches the caller
 * (dev builds: past a million runs, each entry left throws instead of running: `run`).
 */
const flush = (r?: Node): void => {
  // Runs leave their tracker and owner set: the flush gives back the owner it found (a scope's
  // body that wrote stays the owner) and no tracker (I7)
  const o = owner;
  // No error yet: a private object, so a thrown undefined is rethrown too
  let error: unknown = queue;
  depth = 1;
  if (process.env.NODE_ENV !== "production") attempts = 0;
  for (;;) {
    try {
      if (r !== undefined) run(r);
      while (tail !== 0) {
        const pendingRunner = queue[--tail] as Node;
        queue[tail] = undefined;
        // Unmarked before any call: a stack overflow from here on leaves no popped runner marked
        if (pendingRunner.f & Flags.Marked) {
          pendingRunner.f &= ~Flags.Marked;
          update(pendingRunner);
        }
      }
      break;
      // `error` is the flush's result above
      // oxlint-disable-next-line unicorn/catch-error-name
    } catch (thrown) {
      r = undefined;
      error = thrown;
    }
  }
  tracker = undefined;
  owner = o;
  depth = 0;
  if (error !== queue) throw error;
};

/**
 * Brings effect or sub `r` (popped marked; the flush unmarked it) up to date once no effect or sub
 * above it is marked (parent-first): `climb` picks the one to validate.
 */
const update = (r: Node): void => {
  if (r.o !== undefined) r = climb(r);
  if (depsChanged(r)) run(r);
};

/**
 * The runner to bring up to date for unmarked `r`: `r` if no effect or sub above it is marked. Else
 * `r` and each marked one above it but the topmost wait in the queue again, marked (the higher, the
 * sooner), and the topmost, unmarked, is returned (an effect's re-run disposes what it owns; a sub
 * keeps it, and its fn may throw or mark itself or an owner again). No call in between: a throw
 * strands none, and a stack overflow cannot repeat a climb: each retry of the flush unmarks a
 * runner or consumes an entry.
 */
const climb = (r: Node): Node => {
  for (let o = r.o as Node | undefined; o !== undefined; o = o.o as Node | undefined) {
    if (o.f & Flags.Marked) {
      r.f |= Flags.Marked;
      queue[tail++] = r;
      r = o;
      r.f &= ~Flags.Marked;
    }
  }
  return r;
};

/**
 * Re-runs effect or sub `r` from a flush, as its tracker and owner (I7: nothing to give back; its
 * teardown's cleanups run as its own too): its teardown, if it has children or a cleanup (a sub
 * keeps them), then its fn, tracked. A live effect drops the dependencies it did not read again; a
 * sub has one fixed dependency and a scheduled effect's check preserves every dependency (I10).
 */
const run = (r: Node): void => {
  // Dev builds: an endless write loop throws (the bound is far above any loop that settles); the
  // flush's catch then drains the queue, each run left throwing here too
  if (process.env.NODE_ENV !== "production") {
    checkCycle(++attempts, "cycle: a flush ran effects and subs a million times");
  }
  tracker = owner = r;
  if ((r.s !== undefined || r.v !== undefined) && !(r.f & Flags.Persistent)) {
    teardown(r);
    // A cleanup disposed it
    if (r.f & Flags.Disposed) return;
  }
  runId = lastRunId = (lastRunId + 1) & RunId.Mask;
  // A scheduled check keeps the previous cleanup; live effects reset it.
  let cleanup: unknown = r.v;
  try {
    cleanup = (r.g as () => unknown)();
  } finally {
    const last = r.v as Link | undefined;
    r.v = cleanup;
    // Disposed during its run: dispose what the rest of it linked and made, and its cleanup
    if (r.f & Flags.Disposed) disposeNode(r);
    else {
      // Subs have one fixed dependency; scheduled effect checks preserve their entire live set.
      if (!(r.f & Flags.Persistent)) trimDeps(r, last);
      if (r.f & Flags.Marked) repair(r);
    }
  }
  if (process.env.NODE_ENV !== "production") checkCleanupResult(r);
};

/**
 * A write during runner `r`'s run reached it (I6): validates its marked dependencies and unmarks
 * an effect (its queue entry does nothing). A sub (Flags.Persistent) stays marked: its entry calls
 * fn again if the value moved.
 */
const repair = (r: Node): void => {
  if (!(r.f & Flags.Persistent)) r.f &= ~Flags.Marked;
  for (let l = r.d; l !== undefined; l = l.d) if (l.D.f & Flags.Marked) refresh(l.D);
};

/** Disposes `n`'s children and cleanup nodes, newest first, then calls its cleanup (I8, I9). */
const teardown = (n: Node): void => {
  while (n.s !== undefined) disposeNode(n.s as Node);
  const cleanup = n.v;
  n.v = undefined;
  // Not a function: undefined, or the cursor of a node disposed during its run
  if (typeof cleanup === "function") {
    const prevTracker = tracker;
    tracker = undefined;
    // I9: dropped in production (two copies: a catch binding would cost bytes there)
    if (process.env.NODE_ENV !== "production") {
      try {
        cleanup();
      } catch (error) {
        report("error", "a cleanup threw", error);
      }
    } else {
      try {
        cleanup();
      } catch {
        // dropped
        // TODO: Consider using reportError. Bad browser coverage but can be polyfilled.
        // reportError(error);
      }
    }
    tracker = prevTracker;
  }
};

/**
 * Disposes `n` and what it owns. Again (a cleanup below disposing an ancestor, or the end of a
 * run that disposed it), it finishes the teardown in progress and drops what was linked since.
 */
const disposeNode = (n: Node): void => {
  n.f = (n.f & ~Flags.Marked) | Flags.Disposed;
  unlinkDeps(n.d);
  n.d = undefined;
  if (!(n.f & Flags.Computed)) {
    // A runner lets its fn go; a computed keeps its getter (Flags.Disposed marks it dead): V8 recompiles the
    // getters of computeds whose `g` was written after creation
    n.g = undefined;
    teardown(n);
  }
  // Leaves its owner's list after its teardown, once (I8)
  const p = n.p;
  if (p !== undefined) {
    const older = n.n;
    n.p = undefined;
    if (p.s === n) p.s = older;
    else p.n = older;
    if (older !== undefined) older.p = p;
  }
};

// ── Development checks ──────────────────────────────────────────────────────────

// The core's own dev state; the checks it shares with the other tiers are in ./dev.ts.

/** Dev builds only: getters running (untracked inside one does not hide them). */
let evaluating = 0;

const inComputed = (): boolean => evaluating !== 0;

/** Dev builds only: sub calls in progress (creating under a disposed owner is allowed there). */
let subDepth = 0;

/** Dev builds only: runs in the current flush (an endless write loop throws: `run`). */
let attempts = 0;

/**
 * Dev builds only: throws unless `n` is a node of this core, which `op` takes as `kind` (its kinds
 * are checked after). A lite tier's signal, and a node of another copy of this module (a second
 * install, another realm), are not: their reads and writes would reach neither this core's tracker
 * nor its queue.
 */
const checkNode = (n: unknown, op: string, kind: string): void => {
  if (!(n instanceof Node)) {
    report(
      "critical",
      `${op} of ${valueName(n)}, not ${kind} of this stage1 core (a lite tier's, or another copy's, is not one)`,
    );
  }
};

/** Dev builds only, `set` and `trigger` (`op`): throws unless `s` is a signal of this core. */
const checkSignal = (s: Node, op: string): void => {
  checkNode(s, op, "a signal");
  if (s.f & (Flags.Computed | Flags.Runner | Flags.Persistent)) {
    report(
      "critical",
      `${op} of ${s.f & Flags.Computed ? "a computed" : "an effect, sub, or scope"}`,
    );
  }
};

/** Dev builds only: a scheduler's callback (a scheduled runner's commit) must run at rest. */
const checkCallback = (): void => {
  if (depth !== 0 || inComputed()) {
    report("critical", "a scheduler called back inside a batch, run, or computed");
  }
};
