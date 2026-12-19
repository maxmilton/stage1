// Full signals combine dependency tracking with ownership. Dependency links connect sources
// to subscribers. The ownership tree determines which resources a rerun or disposal retires.
// The delivery queue holds runners that may need work. All three structures share `Node`.
//
// A differing write updates storage immediately. At rest, if the only subscriber is a
// runner, we can check it directly. Otherwise we mark candidates and queue runners.
// A queued runner may already be current or disposed by the time its turn arrives.
//
// See ../docs/signal-semantics.md for the contract and ../docs/signal-design.md for examples
// and limits. These implementation invariants assume the native stack has room to finish.
//
// I1  Marking follows newly marked computeds to their subscribers and stops at targets
//     already marked. Validation clears marks on descent. If it stops at the first mismatch,
//     later dependencies can stay marked until a live run or scheduled commit.
// I2  Each link records one observed outcome or the private force sentinel. A run can
//     retain several links to one source if it reads again after a write. One mismatch
//     establishes that a candidate needs work. All observations must match to prove it
//     current. A mismatch alone cannot initiate delivery.
// I3  Each runner knows its nearest runner ancestor, skipping scopes. Checking marked
//     ancestors first lets an effect replace its descendants before they run. A
//     subscription keeps its children across calls. `ownerOf` follows the actual tree.
// I4  The source stamp `o` has two uses. Before ID reuse (LIMIT-04), a match with `runId`
//     means this run already linked the source. Nested runs restore the enclosing ID
//     but can overwrite the source's stamp. Recomputing a source resets its stamp.
//     A held write to an observed signal marks existing paths and replaces the read
//     stamp with `Id.Propagated`. This makes a later read track again. Later held
//     writes can skip that walk until a tracked read, a matching comparison during
//     validation, or self-write repair reopens a path.
// I5  While collecting dependencies, the target's `v` starts undefined and points to
//     the last link collected. Only the prefix through that cursor belongs to this run.
//     On exit `v` holds the outcome or cleanup, even if execution stopped at a throw.
// I6  An effect marked during its own run clears its mark at completion. It then refreshes
//     marked dependencies so later writes can reach it again (I1). Its links keep what
//     it actually read. A subscription stays marked so its own writes can cause another call.
// I7  While `depth` is positive, writes cannot start a nested flush. The outermost batch,
//     initial runner call, or disposal drains queued work on exit. A flush drains its
//     own queue. `scope` and `within` set an owner without raising `depth`. A computed
//     read can set a tracker even at depth zero.
// I8  Teardown drains children and deferred cleanups together, newest first, then calls
//     the owner's returned cleanup. A child stays linked through teardown so reentrant
//     disposal can finish the remaining work.
// I9  Cleanup failures cannot interrupt teardown. Delivery caused by cleanup writes can
//     still throw when the outermost hold ends.
// I10 Scheduled checks preserve the last live observations, cleanup, and children. A
//     scheduled effect uses `F.Persistent` between live passes. While `F.Requested` is set,
//     marking and direct delivery skip the runner. Its computeds still need invalidation
//     for other readers. The host callback clears the request and revalidates before
//     starting a live pass.

// oxlint-disable no-bitwise no-param-reassign no-use-before-define
// Short names, `=== undefined` tests and chained assignments are deliberate (bytes; V8 speed), and
// dev checks read process.env.
// oxlint-disable id-length no-continue no-multi-assign no-negated-condition no-shadow
// oxlint-disable node/no-process-env unicorn/no-negated-condition unicorn/no-useless-undefined
// oxlint-disable typescript/explicit-member-accessibility
// oxlint-disable typescript/non-nullable-type-assertion-style typescript/no-unsafe-call
// oxlint-disable typescript/prefer-optional-chain
// The const enums are plain bit flags and numbers:
// oxlint-disable oxc/bad-bitwise-operator

import {
  checkCycle,
  checkedSchedule,
  checkNaN,
  checkReturn,
  checkRow,
  report,
  unwatched,
  valueName,
} from "./dev.ts";

/** Encodes node kinds and states. */
// oxlint-disable typescript/prefer-literal-enum-member unicorn/prefer-math-trunc
const enum F {
  Signal = 0, // signal: no bits; test kinds with !(f & (F.Computed | F.Runner | F.Persistent))
  Computed = 1 << 0,
  Runner = 1 << 1, // effect or subscription
  Persistent = 1 << 2, // scope or cleanup; with F.Runner: subscription or scheduled effect between live runs
  Marked = 1 << 3, // a dependency may have changed since the last run or evaluation
  Disposed = 1 << 4,
  Thrown = 1 << 5, // computed: its getter threw; `v` is a box `{ v }` of the error
  Check = 1 << 6, // scheduled subscription outside its live pass
  Requested = 1 << 7, // the host owes this runner a check
  Evaluating = 1 << 8, // dev builds only: a computed in evaluation or validation
} // oxlint-enable typescript/prefer-literal-enum-member unicorn/prefer-math-trunc
/** Run ids wrap below 2^30 to stay small integers; None is no run's. */
const enum Id {
  Mask = 0x3fffffff,
  None = -1,
  Propagated = -2, // Held write already marked existing paths (I4).
}

/**
 * An object literal, made in one place (`track`) in this field order: with a class, a GC after the
 * last Link died deoptimized every function that used one (V8).
 */
interface Link {
  S: Node; // source (dependency)
  T: Node; // target (subscriber)
  v: unknown; // the value the target read from the source (I2)
  d: Link | undefined; // next dependency of T (continues T's `d`)
  p: Link | undefined; // previous (newer) subscriber link of S
  n: Link | undefined; // next (older) subscriber link of S (named apart from Node.s: sharing it stops JSC inlining run)
}

class Node {
  declare f: F; // bit flags
  declare v: unknown; // signal/computed: value (or error, F.Thrown); runner: its cleanup; running: cursor (I5)
  declare g: (() => unknown) | undefined; // computed getter; runner fn; scope fn (body only)
  declare d: Link | undefined; // dependency links, in read order
  declare s: Link | Node | undefined; // source: subscriber links; owner: children
  declare o: Node | number | undefined; // source: stamp (I4); runner/scope: nearest ancestor runner (I3)
  declare n: Node | undefined; // older sibling
  declare p: Node | undefined; // newer sibling, or the owner (I3)
  constructor(f: F, g: (() => unknown) | undefined, v: unknown, p: Node | undefined) {
    this.f = f;
    this.v = v;
    this.g = g;
    this.d = undefined;
    this.s = undefined;
    this.o = Id.None;
    this.n = undefined;
    this.p = p;
  }
}

declare const brand: unique symbol;
declare const writable: unique symbol;
declare const valueType: unique symbol;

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

/** An opaque handle to a computed outcome. */
export interface Computed<out T> {
  readonly [brand]: "computed";
  readonly [valueType]: T;
}

export interface Effect {
  readonly [brand]: "effect";
}

export interface Scope {
  readonly [brand]: "scope";
}

/** The owner of what is created now. */
let owner: Node | undefined;
/** The target whose reads are being tracked. */
let tracker: Node | undefined;
/** The running target's id (I4). */
let runId = 0;
/** The last run id handed out. */
let lastRunId = 0;
/** Batches, flushes, first runs and disposals in progress: runners wait while above 0 (I7). */
let depth = 0;
/** Runners to execute (a stack: the flush pops the newest entry); also a value no node holds (I2). */
const queue: (Node | undefined)[] = [];
let tail = 0;
/** Walk stack (links), shared by mark and changed; each walk pops back to where it started. */
const stack: (Link | undefined)[] = [];
let sp = 0;

export const signal = <T>(value: T): Signal<T> =>
  new Node(F.Signal, undefined, value, undefined) as unknown as Signal<T>;

/** A new node, the newest child of the current owner (I3). */
const create = (f: F, g: (() => unknown) | undefined, v: unknown): Node => {
  const o = owner;
  if (process.env.NODE_ENV !== "production") {
    if (inComputed()) {
      report("critical", "effect, sub, computed, scope, or defer inside a computed");
    }
    // The owner disposed itself in this run: its end disposes what the rest creates, so only a
    // cleanup (it then runs) is meaningful. A subscription's call is exempt, however deep the owner: it may
    // be a list's reconcile that cannot stop when a row's cleanup or effect disposed the subscription; the
    // ends of the runs in progress dispose what the rest made, silently (an owner disposed during
    // `within` may have no such end: `within` checks it when fn returns)
    if (o !== undefined && o.f & F.Disposed && subDepth === 0 && g !== undefined) {
      report("critical", "effect, sub, computed, or scope under a disposed owner");
    }
    // Unscoped: made straight under a re-running wiring (an effect or subscription), and not a scope
    // (F.Persistent with a fn; a subscription, F.Runner|F.Persistent, and a cleanup node, F.Persistent with none, are not)
    checkRow(
      o,
      o !== undefined && (o.f & F.Runner) !== 0 && (f !== F.Persistent || g === undefined),
    );
  }
  const n = new Node(f, g, v, o);
  if (o !== undefined) {
    const h = o.s as Node | undefined;
    if (h !== undefined) {
      h.p = n;
      n.n = h;
    }
    o.s = n;
  }
  return n;
};

/**
 * A lazy memo of `fn`: valid cached reads preserve its value, including object identity. Reads
 * through `get` track dependencies; untracked reads are snapshots taken when the getter evaluates.
 * See ../docs/signal-semantics.md (COMP-01) for getter restrictions and cache validity.
 */
export const computed = <T>(fn: () => T): Computed<T> =>
  create(F.Computed | F.Marked, fn, undefined) as unknown as Computed<T>;

/**
 * First run of a new effect, subscription or scope: no teardown or trim (a first run only appends
 * links), and the tracker, owner and run id given back. An effect or subscription holds the flush
 * during its initial call, like a batch (a scope's body does not: I7); if the run or the flush
 * after it throws, the node is disposed.
 */
const init = (n: Node): Node => {
  const po = owner;
  const pt = tracker;
  const pr = runId;
  const d = depth;
  // Nearest ancestor runner (I3): its owner if that is a runner, else its owner's ancestor runner
  n.o = po === undefined || po.f & F.Runner ? po : po.o;
  owner = n;
  if (n.f & F.Runner) {
    depth++;
    tracker = n;
    runId = lastRunId = (lastRunId + 1) & Id.Mask;
  } else tracker = undefined;
  try {
    n.v = (n.g as () => unknown)();
    owner = po;
    tracker = pt;
    runId = pr;
    if (process.env.NODE_ENV !== "production") checkReturn(n);
    // Disposed during its run: dispose what the rest of it linked and made, and its cleanup
    if (n.f & F.Disposed) destroy(n);
    else if (n.f & F.Marked) repair(n);
    if (n.f & F.Runner) leave();
    // A scope never runs again: it lets its fn (and what that holds) go
    else n.g = undefined;
  } catch (error) {
    owner = po;
    tracker = pt;
    runId = pr;
    depth = d;
    dispose(n as unknown as Effect);
    throw error;
  }
  return n;
};

/**
 * Runs now and tracks synchronous reads. A live rerun replaces owned resources and the
 * returned cleanup. Writes during this run do not by themselves cause another run (RUN-02).
 */
// oxlint-disable-next-line typescript/no-invalid-void-type
export const effect = (fn: () => void | (() => void)): Effect =>
  init(create(F.Runner, fn, undefined)) as unknown as Effect;

/**
 * Observes one source and calls fn untracked. The initial observation is synchronous.
 * Later calls retain owned resources and can converge after a self-write. A failed
 * computed read throws before fn starts.
 */
export const sub = <T>(source: ReadonlySignal<T> | Computed<T>, fn: (value: T) => void): Effect =>
  init(
    create(
      F.Runner | F.Persistent,
      (): void => {
        const value = get(source);
        // `init` or the flush gives the tracker back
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
 * Runs `fn` once, untracked, as the owner of what it creates; a returned function runs when the
 * scope is disposed, after its children.
 */
// oxlint-disable-next-line typescript/no-invalid-void-type
export const scope = (fn: () => void | (() => void)): Scope =>
  init(create(F.Persistent, fn, undefined)) as unknown as Scope;

/** Calls `fn` when the current owner is disposed or, for an effect, before its next run. */
export const defer = (fn: () => void): void => {
  if (process.env.NODE_ENV !== "production" && owner === undefined) {
    report("warn", "defer without an owner from effect, sub, or scope; its fn is never called");
  }
  create(F.Persistent, undefined, fn);
};

export const get = <T>(source: ReadonlySignal<T> | Computed<T>): T => {
  const n = source as unknown as Node;
  if (process.env.NODE_ENV !== "production") checkNode(n, "get", "a signal or computed");
  // Signals and current computeds take one test; dev builds also send disposed and running ones,
  // and runners (a cast reaches them: a tracked read would overwrite their ancestor runner, `o`)
  if (
    n.f
    & (process.env.NODE_ENV !== "production"
      ? F.Marked | F.Thrown | F.Disposed | F.Evaluating | F.Runner | F.Persistent
      : F.Marked | F.Thrown)
  ) {
    return pull(n) as T;
  }
  const target = tracker;
  if (target !== undefined) track(n, target);
  return n.v as T;
};

/** `get` of a computed that is marked (or new) or holds an error. */
const pull = (n: Node): unknown => {
  if (process.env.NODE_ENV !== "production") {
    if (n.f & (F.Runner | F.Persistent)) report("critical", "get of an effect, sub, or scope");
    if (n.f & F.Disposed) report("critical", "get of a disposed computed");
    if (n.f & F.Evaluating) report("critical", "cycle: a computed read itself");
  }
  if (n.f & F.Marked) refresh(n);
  const target = tracker;
  if (target !== undefined) track(n, target);
  if (n.f & F.Thrown) throw (n.v as { v: unknown }).v;
  return n.v;
};

/**
 * Reuse the next link for a stable read order. Otherwise a matching stamp skips a repeated
 * read until ID reuse (I4). Nested runs can displace a stamp. A write or reevaluation
 * invalidates it so a later read can retain a different outcome alongside the first.
 */
const track = (source: Node, target: Node): void => {
  const c = target.v as Link | undefined;
  const next = c === undefined ? target.d : c.d;
  if (next !== undefined && next.S === source) {
    // Read here last run (static re-runs)
    next.v = source.v;
    target.v = next;
    source.o = runId;
  } else if (source.o !== runId) {
    // Insert before the uncollected suffix. trim removes whatever this run never consumes.
    source.o = runId;
    const h = source.s as Link | undefined;
    const l: Link = { S: source, T: target, v: source.v, d: next, p: undefined, n: h };
    if (h !== undefined) h.p = l;
    source.s = l;
    if (c === undefined) target.d = l;
    else c.d = l;
    target.v = l;
  }
};

/** Unlinks `l` and the following dependency links from their sources' subscriber lists. */
const unlink = (l: Link | undefined): void => {
  for (; l !== undefined; l = l.d) {
    if (l.p === undefined) l.S.s = l.n;
    else l.p.n = l.n;
    if (l.n !== undefined) l.n.p = l.p;
  }
};

/** Trims dependency links after `last`, the final cursor of `target`'s run. */
const trim = (target: Node, last: Link | undefined): void => {
  const at = last ?? target;
  const l = at.d;
  if (l !== undefined) {
    at.d = undefined;
    unlink(l);
  }
};

/** Brings marked computed `c` up to date: evaluates it if it is new or a dependency's value changed. */
const refresh = (c: Node): void => {
  if (c.d === undefined || changed(c)) recompute(c);
  else c.f &= ~F.Marked;
};

/**
 * Evaluates computed `c` as a run of its own (I4), boxing a throw (F.Thrown): a new box each time,
 * so a throw is a change even from a return, or a throw, of the same value (I2). Then trims its
 * dependencies.
 */
const recompute = (c: Node): void => {
  const pt = tracker;
  const pr = runId;
  tracker = c;
  runId = lastRunId = (lastRunId + 1) & Id.Mask;
  // Its value may change: a run in progress that read it reads it again through the slow path
  c.o = Id.None;
  c.f &= ~(F.Marked | F.Thrown);
  c.v = undefined;
  if (process.env.NODE_ENV !== "production") {
    c.f |= F.Evaluating;
    evaluating++;
  }
  let value: unknown;
  try {
    value = (c.g as () => unknown)();
  } catch (error) {
    value = { v: error };
    c.f |= F.Thrown;
  }
  if (process.env.NODE_ENV !== "production") {
    c.f &= ~F.Evaluating;
    evaluating--;
  }
  tracker = pt;
  runId = pr;
  const last = c.v as Link | undefined;
  c.v = value;
  trim(c, last);
};

/** Release the graph, retaining only stack capacity between walks. */
const popLink = (): Link => {
  const link = stack[--sp] as Link;
  stack[sp] = undefined;
  return link;
};

/**
 * Validates `target` (I1, I2): whether a dependency's value differs from the one it read, after
 * re-evaluating the marked computeds on the way (iteratively: chains may be deep).
 * Its caller unmarks the target.
 */
const changed = (target: Node): boolean => {
  const base = sp;
  let l = target.d;
  for (;;) {
    if (l === undefined) {
      // The target's dependencies are all as it read them; back to the link of its subscriber
      if (sp === base) return false;
      l = popLink();
      if (process.env.NODE_ENV !== "production") l.S.f &= ~F.Evaluating;
    } else {
      const source = l.S;
      if (source.f & F.Marked) {
        source.f &= ~F.Marked;
        // Dev builds: a computed being validated counts as evaluating, so a getter run below that
        // reads it (a cycle closed after the first read) is reported
        if (process.env.NODE_ENV !== "production") source.f |= F.Evaluating;
        stack[sp++] = l;
        l = source.d;
      } else if (l.v === source.v) {
        // An equal comparison can leave this path clean. The next held write must reach it.
        if (source.o === Id.Propagated) source.o = Id.None;
        l = l.d;
      } else {
        if (sp === base) return true;
        recompute(l.T);
        l = popLink();
        if (process.env.NODE_ENV !== "production") l.S.f &= ~F.Evaluating;
      }
    }
  }
};

/** Marks the targets of `l` and older subscriber links, and downstream targets (I1); queues runners. */
const mark = (l: Link): void => {
  const base = sp;
  for (;;) {
    const target = l.T;
    const f = target.f;
    // A request covers all later invalidations until its callback checks the live links.
    if (!(f & (F.Marked | F.Requested))) {
      target.f = f | F.Marked;
      if (f & F.Runner) queue[tail++] = target;
      else if (target.s !== undefined) {
        if (l.n !== undefined) stack[sp++] = l.n;
        l = target.s as Link;
        continue;
      }
    }
    if (l.n !== undefined) l = l.n;
    else if (sp === base) return;
    else l = popLink();
  }
};

export const set = <T>(signal: AnySignal<unknown, T>, value: NoInfer<T>): void => {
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
        // I4: no new observation or completed validation needs another walk yet.
        if (s.o === Id.Propagated) return;
        mark(l);
        // A run in progress that read it reads it again through the slow path (I4)
        s.o = Id.Propagated;
      } else notify(l, value);
    }
  }
};

/** At rest, check a sole runner directly or mark the reachable candidates and drain. */
const notify = (l: Link, value: unknown): void => {
  // A sole subscriber can have other dependencies. Restoring this value proves nothing
  // about observations left stale by a self-write (OBS-02).
  if (l.n === undefined && ((l.T.f & (F.Runner | F.Requested)) as F) === F.Runner) {
    if (l.v !== value || changed(l.T)) flush(l.T);
  } else {
    mark(l);
    if (tail !== 0) flush();
  }
};

/** Leaves a batch, first run or disposal: the outermost one runs what was queued. */
const leave = (): void => {
  if (--depth === 0 && tail !== 0) flush();
};

/**
 * Executes `runner` if supplied, then every queued runner, newest entry first (siblings
 * in creation order). A throw does not stop it: every entry runs, then one error reaches the caller
 * (dev builds: past a million runs, each entry left throws instead of running: `run`).
 */
const flush = (runner?: Node): void => {
  // Runs leave their tracker and owner set: the flush gives back the owner it found (a scope's
  // body that wrote stays the owner) and no tracker (I7)
  const po = owner;
  // No error yet: a private object, so a thrown undefined is rethrown too
  let error: unknown = queue;
  depth = 1;
  if (process.env.NODE_ENV !== "production") attempts = 0;
  for (;;) {
    try {
      if (runner !== undefined) run(runner);
      while (tail !== 0) {
        const queued = queue[--tail] as Node;
        queue[tail] = undefined;
        // Unmarked before any call: a stack overflow from here on leaves no popped runner marked
        if (queued.f & F.Marked) {
          queued.f &= ~F.Marked;
          update(queued);
        }
      }
      break;
      // `error` is the flush's result above
      // oxlint-disable-next-line unicorn/catch-error-name
    } catch (thrown) {
      runner = undefined;
      error = thrown;
    }
  }
  owner = po;
  tracker = undefined;
  depth = 0;
  if (error !== queue) throw error;
};

/**
 * Validate the topmost marked ancestor first. Requeue displaced runners before any user call:
 * an effect can replace its descendants, a subscription keeps them and either may throw. Each
 * retry of the flush consumes an entry or unmarks a runner, even on stack overflow.
 */
const update = (runner: Node): void => {
  for (
    let ancestor = runner.o as Node | undefined;
    ancestor !== undefined;
    ancestor = ancestor.o as Node | undefined
  ) {
    if (ancestor.f & F.Marked) {
      runner.f |= F.Marked;
      queue[tail++] = runner;
      runner = ancestor;
      runner.f &= ~F.Marked;
    }
  }
  if (changed(runner)) run(runner);
};

/**
 * Re-runs `runner` from a flush, as its tracker and owner (I7: nothing to give back; its teardown's
 * cleanups run as its own too): its teardown, if it has children or a cleanup (a subscription keeps
 * them), then its fn. A live effect drops the dependencies it did not read again; a subscription
 * has one fixed dependency and a scheduled effect's check preserves every dependency (I10).
 */
const run = (runner: Node): void => {
  // Dev builds: an endless write loop throws (the bound is far above any loop that settles); the
  // flush's catch then drains the queue, each run left throwing here too
  if (process.env.NODE_ENV !== "production") {
    checkCycle(++attempts, "cycle: a flush made a million runner calls");
  }
  owner = tracker = runner;
  if ((runner.s !== undefined || runner.v !== undefined) && !(runner.f & F.Persistent)) {
    teardown(runner);
    // A cleanup disposed it
    if (runner.f & F.Disposed) return;
  }
  runId = lastRunId = (lastRunId + 1) & Id.Mask;
  // A scheduled check keeps the previous cleanup; live effects reset it.
  let cleanup: unknown = runner.v;
  try {
    cleanup = (runner.g as () => unknown)();
  } finally {
    const last = runner.v as Link | undefined;
    runner.v = cleanup;
    // Disposed during its run: dispose what the rest of it linked and made, and its cleanup
    if (runner.f & F.Disposed) destroy(runner);
    else {
      // Subscriptions have one fixed dependency; scheduled effect checks preserve their entire live set.
      if (!(runner.f & F.Persistent)) trim(runner, last);
      if (runner.f & F.Marked) repair(runner);
    }
  }
  if (process.env.NODE_ENV !== "production") checkReturn(runner);
};

/**
 * A write during `runner`'s run reached it (I6): validates its marked dependencies and unmarks an
 * effect (its queue entry does nothing). A subscription (F.Persistent) stays marked: its entry
 * calls fn again if the value moved.
 */
const repair = (runner: Node): void => {
  if (!(runner.f & F.Persistent)) runner.f &= ~F.Marked;
  for (let l = runner.d; l !== undefined; l = l.d) {
    if (l.S.o === Id.Propagated) l.S.o = Id.None;
    if (l.S.f & F.Marked) refresh(l.S);
  }
};

/** Disposes `n`'s children and cleanup nodes, newest first, then calls its cleanup (I8, I9). */
const teardown = (n: Node): void => {
  while (n.s !== undefined) destroy(n.s as Node);
  const cleanup = n.v;
  n.v = undefined;
  // Not a function: undefined, or the cursor of a node disposed during its run
  if (typeof cleanup === "function") {
    const pt = tracker;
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
    tracker = pt;
  }
};

/**
 * Disposes `n` and what it owns. Again (a cleanup below disposing an ancestor, or the end of a
 * run that disposed it), it finishes the teardown in progress and drops what was linked since.
 */
const destroy = (n: Node): void => {
  n.f = (n.f & ~F.Marked) | F.Disposed;
  unlink(n.d);
  n.d = undefined;
  n.g = n.o = undefined;
  if (n.f & F.Computed) {
    // A remaining reader can still validate its old links before dropping this dependency.
    // Clearing the outcome then would manufacture a change on an unrelated restoration.
    if (n.s === undefined) n.v = undefined;
  } else teardown(n);
  // Leaves its owner's list after its teardown, once (I8)
  const p = n.p;
  if (p !== undefined) {
    const older = n.n;
    n.p = n.n = undefined;
    if (p.s === n) p.s = older;
    else p.n = older;
    if (older !== undefined) older.p = p;
  }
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
    if (!(n.f & (F.Computed | F.Runner | F.Persistent))) report("critical", "dispose of a signal");
    if (n.f & F.Computed && !(n.f & F.Disposed) && n.s !== undefined) {
      report("warn", "dispose of a computed that still has subscribers; a later get of it throws");
    }
  }
  depth++;
  destroy(n);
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
  const prev = tracker;
  tracker = undefined;
  try {
    return fn();
  } finally {
    tracker = prev;
  }
};

/**
 * The current owner's handle, if any (from `effect`, `sub`, their scheduled variants or `scope`):
 * keep it to create under that owner later (an event, timer or promise callback) with `within`.
 */
const getOwner = (): Effect | Scope | undefined => {
  if (process.env.NODE_ENV !== "production" && inComputed()) {
    report("critical", "owner inside a computed");
  }
  return owner as unknown as Effect | Scope | undefined;
};
export { getOwner as owner };

/**
 * The owner of `handle` (from `effect`, `sub`, their scheduled variants, `scope` or `computed`),
 * if any: undefined for a root, and for a node disposed and detached. Teardown keeps it linked
 * until detachment, which reentrant disposal may finish before an outer cleanup returns. Unlike
 * the ancestor runner (`o`, I3), this includes scopes. Walks the newer siblings (I3: the owner
 * is the `p` whose newest child is the node walked from), so it takes one step for its owner's
 * newest child and one more per newer sibling, however they were made.
 */
export const ownerOf = (handle: Effect | Scope | Computed<unknown>): Effect | Scope | undefined => {
  let n = handle as unknown as Node;
  let p = n.p;
  while (p !== undefined && p.s !== n) p = (n = p).p;
  return p as unknown as Effect | Scope | undefined;
};

/**
 * Runs `fn` untracked as the owner identified by `handle`: what it creates belongs to that owner,
 * as if its run had created it (an effect disposes it before its next run). Not batched, as a
 * scope's body. Gives back the owner and tracker it found, even if `fn` throws, and returns what
 * `fn` returns. A disposed owner: does not call `fn` and returns undefined. Only `fn`'s synchronous
 * part runs as the owner: after an `await`, nothing owns.
 */
export const within = <T>(handle: Effect | Scope, fn: () => T): T | undefined => {
  if (process.env.NODE_ENV !== "production") {
    if (inComputed()) report("critical", "within inside a computed");
    checkNode(handle, "within", "an effect, sub, or scope");
    if (!((handle as unknown as Node).f & (F.Runner | F.Persistent))) {
      report("critical", "within of a signal or computed");
    }
  }
  if ((handle as unknown as Node).f & F.Disposed) return undefined;
  const po = owner;
  const pt = tracker;
  owner = handle as unknown as Node;
  tracker = undefined;
  try {
    if (process.env.NODE_ENV !== "production") {
      // Its caller chose the owner: no list's row check applies to what fn makes
      const value = unwatched(fn);
      // Disposed during fn, which made something under it after: unless a run of it (or of an
      // owner above it) is open, nothing disposes that; the check does not tell the cases apart
      if (
        (handle as unknown as Node).f & F.Disposed
        && (handle as unknown as Node).s !== undefined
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
    owner = po;
    tracker = pt;
  }
};

/**
 * Forces existing direct observations after an in-place change. A computed still compares
 * its own output normally. Use a new array for list items.
 */
export const trigger = <T>(signal: AnySignal<T>): void => {
  const s = signal as unknown as Node;
  // Before any write: a computed boxes this throw, and the signal must keep its value and its
  // subscribers' links the values they read
  if (process.env.NODE_ENV !== "production") {
    if (inComputed()) report("critical", "trigger inside a computed");
    checkSignal(s, "trigger");
  }
  const value = s.v;
  // The private queue cannot be a user outcome. Void the observations, then make set
  // restore storage before it can deliver. Force survives replacement until a live run.
  for (let l = s.s as Link | undefined; l !== undefined; l = l.n) l.v = queue;
  s.v = queue;
  set(signal as Signal<T>, value as T);
};

/**
 * For each accepted request, calls `run` at most once, later, outside every batch, run and
 * computed: `queueMicrotask`, `requestAnimationFrame`, `setTimeout`, or a queue drained from one of
 * those. Calling back before returning or repeating an old request is unsupported (dev checks catch
 * calls during reactive execution). Callback identity may be reused across requests. Submission
 * must not throw or perform reactive work; it runs inside the runner's check. Return values and
 * callback arguments are ignored.
 */
export type Scheduler = (run: () => void) => unknown;

/**
 * Keep only the runner and its mode bit in the host callback. Disposal clears its body,
 * including the user callback and scheduler. A dead runner has no dependencies to validate.
 * A live effect clears Persistent for replacement. A live subscription clears Check alone.
 */
const commitFor = (n: Node, toggle: F.Check | F.Persistent) => (): void => {
  if (process.env.NODE_ENV !== "production") checkCallback();
  if (!(n.f & F.Requested)) return;
  n.f &= ~F.Requested;
  if (changed(n)) {
    n.f ^= toggle;
    try {
      flush(n);
    } finally {
      n.f ^= toggle;
    }
  }
};

/**
 * Starts as an ordinary effect. Between live passes, coalesces invalidations into a
 * request and keeps the previous resources until replacement or disposal. The host
 * callback rechecks all outstanding observations before live delivery (SCHED-01).
 */
export const scheduledEffect = (
  // oxlint-disable-next-line typescript/no-invalid-void-type
  fn: () => void | (() => void),
  schedule: Scheduler = queueMicrotask,
): Effect => {
  const n = create(
    F.Runner,
    () => {
      if (!(n.f & F.Persistent)) return fn();
      if (process.env.NODE_ENV === "production") schedule(commit);
      else checkedSchedule(schedule, commit);
      n.f |= F.Requested;
      return n.v;
    },
    undefined,
  );
  const commit = commitFor(n, F.Persistent);
  // Creation includes any synchronous drain before init returns.
  init(n);
  n.f |= F.Persistent;
  return n as unknown as Effect;
};

/**
 * Observes the source now, as sub does. Later requests coalesce until commit. Restoring
 * the last live observation suppresses delivery unless it was forced. Owned resources
 * survive across calls. During a live pass, self-writes can cause further calls (SCHED-01).
 */
export const scheduledSub = <T>(
  source: ReadonlySignal<T> | Computed<T>,
  fn: (value: T) => void,
  schedule: Scheduler = queueMicrotask,
): Effect => {
  const n = create(
    F.Runner | F.Persistent,
    () => {
      if (!(n.f & F.Check)) {
        const value = get(source);
        // `init` or the flush gives the tracker back
        tracker = undefined;
        if (process.env.NODE_ENV !== "production") {
          subDepth++;
          try {
            fn(value);
          } finally {
            subDepth--;
          }
        } else fn(value);
      } else {
        if (process.env.NODE_ENV === "production") schedule(commit);
        else checkedSchedule(schedule, commit);
        n.f |= F.Requested;
      }
    },
    undefined,
  );
  const commit = commitFor(n, F.Check);
  init(n);
  n.f |= F.Check;
  return n as unknown as Effect;
};

// ── Context ──────────────────────────────────────────────────────────────────
// A value found by ownership position rather than passed down: `provide` registers it on the
// current owner, `inject` returns the one of the nearest owner, from the current one up
// (`ownerOf`). Not reactive: `inject` subscribes nothing, and a `provide` reaches only later
// `inject` calls (pass a signal to `provide` for a value that changes). A key is a WeakMap from
// owner to a box `{ v }`: an explicit undefined shadows, and a replace (a subscription's later
// call) is a field write that adds no cleanup. The first `provide` on an owner registers the
// deletion with `defer`: an effect's before its re-run, a scope's or subscription's at disposal.
// Weak: a key keeps no owner alive.

/** A context key: `provide` registers a `T` by it, `inject` finds one. */
export interface Context<in out T> {
  readonly [brand]: "context";
  /** Type only: `T` is written and read, so a key is invariant in it. */
  readonly [valueType]: (value: T) => T;
}

type Registry = WeakMap<Node, { v: unknown }>;

/** A new context key: two keys never share registrations, whatever their `T`. */
export const context = <T>(): Context<T> => new WeakMap() as unknown as Context<T>;

/**
 * Registers `value` for `key` on the current owner, for it and what it owns (the nearest one wins);
 * again on the same owner, replaces it for later `inject` calls. An explicit undefined shadows an
 * ancestor's value. Goes with the owner's disposal (an effect's: before its re-run). Makes no
 * owner.
 */
export const provide = <T>(key: Context<T>, value: NoInfer<T>): void => {
  if (process.env.NODE_ENV !== "production") {
    if (inComputed()) report("critical", "provide inside a computed");
    // Production builds throw too: the WeakMap's TypeError for an undefined key
    if (owner === undefined)
      report("critical", "provide without an owner from effect, sub, or scope");
  }
  const o = owner as Node;
  const m = key as unknown as Registry;
  const e = m.get(o);
  if (e !== undefined) e.v = value;
  else {
    // Before `m.set`: a `defer` call that throws leaves nothing registered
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

// ── Dev Builds ───────────────────────────────────────────────────────────────

// The core's own dev state; the checks it shares with the other tiers are in ./dev.ts.

/** Dev builds only: getters running (untracked inside one does not hide them). */
let evaluating = 0;
const inComputed = (): boolean => evaluating !== 0;
/**
 * Dev builds only: subscription calls in progress (creating under a disposed owner is allowed
 * there).
 */
let subDepth = 0;
/** Dev builds only: run attempts in the current flush (an endless write loop throws: `run`). */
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

/** Dev builds only, `set` and `trigger` (`op`): throws unless `n` is a signal of this core. */
const checkSignal = (n: Node, op: string): void => {
  checkNode(n, op, "a signal");
  if (n.f & (F.Computed | F.Runner | F.Persistent)) {
    report("critical", `${op} of ${n.f & F.Computed ? "a computed" : "an effect, sub, or scope"}`);
  }
};

/** Dev builds only: a scheduler's callback (a scheduled runner's commit) must run at rest. */
const checkCallback = (): void => {
  if (depth !== 0 || inComputed()) {
    report("critical", "a scheduler called back inside a batch, run, or computed");
  }
};
