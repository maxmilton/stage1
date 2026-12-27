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
// Short fields, explicit undefined checks and chained assignments help size and speed.
// oxlint-disable id-length no-continue no-multi-assign no-negated-condition no-shadow
// oxlint-disable node/no-process-env unicorn/no-negated-condition unicorn/no-useless-undefined
// oxlint-disable typescript/explicit-member-accessibility
// oxlint-disable typescript/non-nullable-type-assertion-style typescript/no-unsafe-call
// oxlint-disable typescript/prefer-optional-chain
// Both const enums compile to numbers.
// oxlint-disable oxc/bad-bitwise-operator

import {
  checkCycle,
  checkedSchedule,
  checkNaN,
  checkReturn,
  checkRow,
  report,
  subscriptions,
  unwatched,
  valueName,
} from "./dev.ts";

// oxlint-disable typescript/prefer-literal-enum-member unicorn/prefer-math-trunc
const enum F {
  Signal = 0, // No kind bits. Test the kind separately from state flags.
  Computed = 1 << 0,
  Runner = 1 << 1, // Effect or subscription.
  Persistent = 1 << 2, // Scope, cleanup, subscription or scheduled effect between live runs.
  Marked = 1 << 3, // New computed or possible dependency change.
  Disposed = 1 << 4,
  Thrown = 1 << 5, // The computed's `v` holds a box containing the thrown payload.
  Check = 1 << 6, // Scheduled subscription outside its live pass.
  Requested = 1 << 7, // The host owes this runner a check.
  Evaluating = 1 << 8, // Development only. A computed in evaluation or validation.
} // oxlint-enable typescript/prefer-literal-enum-member unicorn/prefer-math-trunc
/** Run IDs wrap below 2^30 to stay small integers. Negative stamps never name a run (LIMIT-04). */
const enum Id {
  Mask = 0x3fffffff,
  None = -1,
  Propagated = -2, // Held write already marked existing paths (I4).
}

/**
 * Keep one literal shape in `track`. With a class, V8 deoptimised callers after GC collected
 * the last link.
 */
interface Link {
  S: Node; // source (dependency)
  T: Node; // target (subscriber)
  v: unknown; // Observed outcome (including a failure box) or the private queue after a trigger.
  d: Link | undefined; // Next dependency of T, in read order.
  p: Link | undefined; // Newer subscriber link of S.
  n: Link | undefined; // Older link of S. Naming it `s` like Node.s blocked JSC inlining of `run`.
}

class Node {
  declare f: F; // Node kind and state.
  declare v: unknown; // Source outcome, cleanup or dependency cursor during tracking (I5).
  declare g: (() => unknown) | undefined; // Computed getter, runner body or one-shot scope body.
  declare d: Link | undefined; // Dependencies in read order.
  declare s: Link | Node | undefined; // Subscriber links on sources, children on owners.
  declare o: Node | number | undefined; // Source stamp (I4) or nearest ancestor runner (I3).
  declare n: Node | undefined; // Older sibling.
  declare p: Node | undefined; // Newer sibling or owner (I3).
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

/** A writable signal view. `T` bounds reads and `W` bounds writes. By default `W` is `never`. */
export interface AnySignal<out T = unknown, in W extends T = never> extends ReadonlySignal<T> {
  readonly [writable]: (value: W) => void;
}

/** A writable signal, invariant in its value type. */
export interface Signal<in out T> extends ReadonlySignal<T> {
  /** Type only. A writable alias cannot widen the value type. */
  readonly [writable]: (value: T) => void;
}

/** An opaque handle to a computed outcome. Read it with `get`. */
export interface Computed<out T> {
  readonly [brand]: "computed";
  readonly [valueType]: T;
}

/** A signal or computed that can be read with `get` or observed with `sub` or `scheduledSub`. */
export type Source<T> = ReadonlySignal<T> | Computed<T>;

/** A handle for disposing an effect or subscription, including scheduled runners. */
export interface Effect {
  readonly [brand]: "effect";
}

/** A handle for disposing a scope and everything it owns. */
export interface Scope {
  readonly [brand]: "scope";
}

/** Current owner for newly created resources. */
let owner: Node | undefined;
/** The target whose reads are being tracked. */
let tracker: Node | undefined;
/** ID of the current tracking frame (I4). */
let runId = 0;
/** Nested runs restore `runId` but never roll back this counter. */
let lastRunId = 0;
/** Batches, flushes, initial runner calls and disposals block nested flushes (I7). */
let depth = 0;
/** Candidate stack. The array itself doubles as the private force and no-error sentinel. */
const queue: (Node | undefined)[] = [];
let tail = 0;
/** Nested graph walks share this stack. Each stops at its own starting depth. */
const stack: (Link | undefined)[] = [];
let sp = 0;

/** Creates a writable signal. Read it with `get` or `.v` and write it with `set`. */
export const signal = <T>(value: T): Signal<T> =>
  new Node(F.Signal, undefined, value, undefined) as unknown as Signal<T>;

const create = (f: F, g: (() => unknown) | undefined, v: unknown): Node => {
  const o = owner;
  const n = new Node(f, g, v, o);
  if (process.env.NODE_ENV !== "production") {
    if (inComputed()) {
      report("critical", "effect, sub, computed, scope, or defer inside a computed");
    }
    // An active owner drains late cleanups on exit. A subscription may also need to finish
    // reconciling rows after a child disposed it. Suppress this diagnostic throughout that
    // call. `within` checks for surviving children separately (LIMIT-02).
    if (o !== undefined && o.f & F.Disposed && subDepth === 0 && g !== undefined) {
      report("critical", "effect, sub, computed, or scope under a disposed owner");
    }
    // Only a scope has exactly F.Persistent and a body. A deferred cleanup has no body,
    // and a subscription also has F.Runner. Neither gives the row its own lifetime.
    checkRow(
      o,
      o !== undefined && (o.f & F.Runner) !== 0 && (f !== F.Persistent || g === undefined),
    );
    if (f & F.Runner && f & F.Persistent) subscriptions.add(n);
  }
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
 * Caches the result or thrown value of `fn` on demand. Tracked reads determine when the
 * cache needs validation. A valid cache preserves object identity and untracked samples.
 * Getters must not write or trigger signals, create runners, computeds or scopes, dispose
 * resources, register cleanups or access ownership or context.
 */
export const computed = <T>(fn: () => T): Computed<T> =>
  create(F.Computed | F.Marked, fn, undefined) as unknown as Computed<T>;

/**
 * A first run only appends links. Hold delivery for runners, but let a scope's writes drain
 * immediately unless already held. If creation or its drain throws, the caller gets no handle,
 * so dispose the node before propagating the error.
 */
const init = (n: Node): Node => {
  const po = owner;
  const pt = tracker;
  const pr = runId;
  const d = depth;
  // Skip scopes when recording the nearest runner that gets priority during delivery (I3).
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
    // A self-disposed scope needs a hold for late cleanup even when its body ran at rest.
    if (n.f & F.Disposed) dispose(n as unknown as Effect | Scope);
    else if (n.f & F.Marked) repair(n);
    if (n.f & F.Runner) leave();
    // Release the one-shot scope body and its captures.
    else n.g = undefined;
  } catch (error) {
    owner = po;
    tracker = pt;
    runId = pr;
    depth = d;
    dispose(n as unknown as Effect | Scope);
    throw error;
  }
  return n;
};

/**
 * Runs now and tracks synchronous reads. Before a live rerun, dispose owned resources and
 * call the previous cleanup untracked. Writes during teardown or execution do not by
 * themselves cause another run.
 */
// oxlint-disable-next-line typescript/no-invalid-void-type
export const effect = (fn: () => void | (() => void)): Effect =>
  init(create(F.Runner, fn, undefined)) as unknown as Effect;

/**
 * Calls `fn` untracked with the source's value now and on later changes or triggers.
 * A failed computed read throws before `fn` starts. Self-writes can cause another call
 * after `fn` returns. Owned resources survive subsequent calls.
 */
export const sub = <T>(source: Source<T>, fn: (value: T) => void): Effect =>
  init(
    create(
      F.Runner | F.Persistent,
      (): void => {
        const value = get(source);
        // Only the source read belongs to the subscription. The enclosing run restores tracking.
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
 * Runs `fn` once, untracked, without batching its writes. The scope owns resources created
 * in the call and runs any returned cleanup after its children on disposal.
 */
// oxlint-disable-next-line typescript/no-invalid-void-type
export const scope = (fn: () => void | (() => void)): Scope =>
  init(create(F.Persistent, fn, undefined)) as unknown as Scope;

/** Registers `fn` on the current owner for untracked cleanup at disposal or before a rerun. */
export const defer = (fn: () => void): void => {
  if (process.env.NODE_ENV !== "production" && owner === undefined) {
    report("warn", "defer without an owner from effect, sub, or scope; its fn is never called");
  }
  create(F.Persistent, undefined, fn);
};

/** Reads a signal or computed. A tracked read records the outcome even if the computed throws. */
export const get = <T>(source: Source<T>): T => {
  const n = source as unknown as Node;
  if (process.env.NODE_ENV !== "production") checkNode(n, "get", "a signal or computed");
  // Keep successful cached reads on the signal path. Reject runners and scopes in development
  // before tracking could overwrite their ancestor pointer with a read stamp.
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

/** Track before rethrowing so a reader that catches the failure can observe recovery. */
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
    next.v = source.v;
    target.v = next;
    source.o = runId;
  } else if (source.o !== runId) {
    // Insert before the unused suffix. Later reads can still reuse it until `trim`.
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

/** Drop the unconsumed suffix. An empty run leaves the cursor undefined and drops all links. */
const trim = (target: Node, last: Link | undefined): void => {
  const at = last ?? target;
  const l = at.d;
  if (l !== undefined) {
    at.d = undefined;
    unlink(l);
  }
};

/** A marked computed without links is new. A dependency-free failure stays cached. */
const refresh = (c: Node): void => {
  if (c.d === undefined || changed(c)) recompute(c);
  else c.f &= ~F.Marked;
};

/**
 * Cache each fresh failure in its own box. Repeated reads compare equal even for a thrown
 * NaN, while returning the same payload or throwing it again produces a different outcome.
 * Keep the dependencies read before a throw.
 */
const recompute = (c: Node): void => {
  const pt = tracker;
  const pr = runId;
  tracker = c;
  runId = lastRunId = (lastRunId + 1) & Id.Mask;
  // Clear the stamp so an enclosing run can record the new outcome alongside the old one.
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

/** Clear the slot so unused stack capacity cannot retain a graph. */
const popLink = (): Link => {
  const link = stack[--sp] as Link;
  stack[sp] = undefined;
  return link;
};

/**
 * One mismatch is enough. Descend through marked computeds without using the native stack,
 * then compare each refreshed outcome with its subscriber's observation (I1, I2).
 */
const changed = (target: Node): boolean => {
  const base = sp;
  let l = target.d;
  for (;;) {
    if (l === undefined) {
      if (sp === base) return false;
      // This computed can reuse its cache. Resume at the subscriber's link.
      l = popLink();
      if (process.env.NODE_ENV !== "production") l.S.f &= ~F.Evaluating;
    } else {
      const source = l.S;
      if (source.f & F.Marked) {
        source.f &= ~F.Marked;
        // A getter deeper in the walk can close a cycle by reading the computed under validation.
        if (process.env.NODE_ENV !== "production") source.f |= F.Evaluating;
        stack[sp++] = l;
        l = source.d;
      } else if (l.v === source.v) {
        // An equal comparison can leave this path clean. The next held write must reach it.
        if (source.o === Id.Propagated) source.o = Id.None;
        l = l.d;
      } else {
        if (sp === base) return true;
        // The mismatch belongs to a computed. Its output may still satisfy the subscriber.
        recompute(l.T);
        l = popLink();
        if (process.env.NODE_ENV !== "production") l.S.f &= ~F.Evaluating;
      }
    }
  }
};

/** Follow newly marked computeds downstream, saving sibling links only at branches (I1). */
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

/**
 * Skips writes equal under `===`. Otherwise updates storage immediately. Delivery waits for
 * runner callbacks, batches and disposal. At rest, `set` drains synchronous work before
 * returning or propagating a delivery error.
 */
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
        // Skip only the walk if an earlier held write already marked these paths.
        if (s.o === Id.Propagated) return;
        mark(l);
        // Replace the read stamp so a later tracked read records the new value (I4).
        s.o = Id.Propagated;
      } else notify(l, value);
    }
  }
};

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

const leave = (): void => {
  if (--depth === 0 && tail !== 0) flush();
};

/**
 * The optional direct runner has already passed validation. Drain queued candidates even
 * after a failure, then rethrow one error. Entries can outlive their marks after disposal,
 * self-write repair or an ancestor taking its turn early.
 */
const flush = (runner?: Node): void => {
  // Restore the caller's owner once per flush. A scope or `within` may be active,
  // but no supported write starts a flush with tracking active (I7).
  const po = owner;
  // Using a private sentinel lets us rethrow even `undefined`.
  let error: unknown = queue;
  depth = 1;
  if (process.env.NODE_ENV !== "production") attempts = 0;
  for (;;) {
    try {
      if (runner !== undefined) run(runner);
      while (tail !== 0) {
        const queued = queue[--tail] as Node;
        queue[tail] = undefined;
        // Clear before the call so even a stack overflow on entry leaves this runner unmarked.
        if (queued.f & F.Marked) {
          queued.f &= ~F.Marked;
          update(queued);
        }
      }
      break;
      // oxlint-disable-next-line unicorn/catch-error-name
    } catch (thrown) {
      // Resume the queue without retrying a failed direct call.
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
 * Give the highest marked ancestor the first chance to replace its descendants. Requeue each
 * displaced runner before user code can throw. A subscription keeps its children, and an
 * effect may validate as current.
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
 * Only a live effect tears down resources and trims dependencies. Subscriptions keep their
 * children and fixed source link. A scheduled effect's check preserves its last live state (I10).
 */
const run = (runner: Node): void => {
  // Bound development flushes by attempts. The guard can also stop a large finite cascade.
  if (process.env.NODE_ENV !== "production") {
    checkCycle(++attempts, "cycle: a flush made a million runner calls");
  }
  owner = tracker = runner;
  if ((runner.s !== undefined || runner.v !== undefined) && !(runner.f & F.Persistent)) {
    teardown(runner);
    if (runner.f & F.Disposed) return;
  }
  runId = lastRunId = (lastRunId + 1) & Id.Mask;
  // Keep the last live cleanup even if scheduler submission throws.
  let cleanup: unknown = runner.v;
  try {
    cleanup = (runner.g as () => unknown)();
  } finally {
    const last = runner.v as Link | undefined;
    runner.v = cleanup;
    // Finish disposal even if the body threw after collecting new links.
    if (runner.f & F.Disposed) destroy(runner);
    else {
      if (!(runner.f & F.Persistent)) trim(runner, last);
      if (runner.f & F.Marked) repair(runner);
    }
  }
  if (process.env.NODE_ENV !== "production") checkReturn(runner);
};

/**
 * Clear an effect's mark first so its own write cannot redeliver it. Leave a subscription
 * eligible to converge. Reopen propagation and refresh marked computeds without replacing
 * what the runner actually observed (I6).
 */
const repair = (runner: Node): void => {
  if (!(runner.f & F.Persistent)) runner.f &= ~F.Marked;
  for (let l = runner.d; l !== undefined; l = l.d) {
    if (l.S.o === Id.Propagated) l.S.o = Id.None;
    if (l.S.f & F.Marked) refresh(l.S);
  }
};

/** Tear down children and deferred cleanups newest first, then run the owner's cleanup (I8). */
const teardown = (n: Node): void => {
  while (n.s !== undefined) destroy(n.s as Node);
  const cleanup = n.v;
  n.v = undefined;
  // Clear before invoking user code. Reentrant disposal must not call the cleanup twice.
  // During tracking the same slot can hold a link instead of a cleanup.
  if (typeof cleanup === "function") {
    const pt = tracker;
    tracker = undefined;
    // Cleanup inherits the rerunning effect or the explicit disposer's current owner.
    // Separate catches avoid a production error binding.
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
        // Cleanup failures must not interrupt teardown or replacement (I9).
      }
    }
    tracker = pt;
  }
};

/**
 * Reentrant disposal can finish an ancestor's teardown. Calling `destroy` again at run
 * completion also releases anything collected after disposal.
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
  // Stay linked through teardown. Reentrant disposal may have detached this node already (I8).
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
 * Stops future delivery and disposes owned resources newest first, then runs the returned
 * cleanup. Repeated disposal is harmless. An active body may finish. Cleanups run untracked
 * under the caller's current owner. Cleanup failures do not interrupt teardown, but delivery
 * caused by cleanup writes can throw when disposal releases the hold.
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

/**
 * Runs `fn` and returns its result. Writes update storage immediately and initial callbacks
 * run synchronously. Deferred notifications drain when the outermost hold ends, even on a
 * throw. The batch ends before any async continuation.
 */
export const batch = <T>(fn: () => T): T => {
  depth++;
  try {
    return fn();
  } finally {
    leave();
  }
};

/** Runs `fn` without tracking its reads in the enclosing target. Preserves ownership. */
export const untracked = <T>(fn: () => T): T => {
  const prev = tracker;
  tracker = undefined;
  try {
    return fn();
  } finally {
    tracker = prev;
  }
};

/** Returns the current owner, if any. Capture it to enter the same owner later with `within`. */
const getOwner = (): Effect | Scope | undefined => {
  if (process.env.NODE_ENV !== "production" && inComputed()) {
    report("critical", "owner inside a computed");
  }
  return owner as unknown as Effect | Scope | undefined;
};
export { getOwner as owner };

/**
 * Returns the immediate owner, including scopes, or `undefined` for a root or detached node.
 * Ownership remains visible through teardown until detachment. Reentrant disposal can finish
 * detaching a node before its cleanup returns.
 */
export const ownerOf = (handle: Effect | Scope | Computed<unknown>): Effect | Scope | undefined => {
  let n = handle as unknown as Node;
  let p = n.p;
  // `o` skips scopes. Follow newer siblings until `p` points to the owner of the newest child.
  while (p !== undefined && p.s !== n) p = (n = p).p;
  return p as unknown as Effect | Scope | undefined;
};

/**
 * Runs `fn` synchronously under `handle`, untracked and without starting a batch. Returns its
 * result, or `undefined` without calling it if the owner is already disposed. The previous
 * owner and tracker are restored on return or throw. Ownership does not cross `await`.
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
      // An explicit owner overrides the list's row ownership check.
      const value = unwatched(fn);
      // `within` has no completion teardown. Diagnose surviving children even if an
      // active outer run might eventually dispose them (LIMIT-02).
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
 * Invalidates existing direct observations after an in-place change. Later writes and
 * rereads in the same run do not cancel the force. Computed outputs still compare normally.
 * Use a new array for list items.
 */
export const trigger = <T>(signal: AnySignal<T>): void => {
  const s = signal as unknown as Node;
  // Check before touching storage or links. A computed can cache the diagnostic as a failure.
  if (process.env.NODE_ENV !== "production") {
    if (inComputed()) report("critical", "trigger inside a computed");
    checkSignal(s, "trigger");
  }
  const value = s.v;
  // The private queue cannot match a user value. Put it in storage too so `set` takes the
  // changed-write path and restores the real value before any callback.
  for (let l = s.s as Link | undefined; l !== undefined; l = l.n) l.v = queue;
  s.v = queue;
  set(signal as Signal<T>, value as T);
};

/**
 * Invoke `run` at most once per request, later, outside batches, reactive callbacks and
 * computed getters. Submission must not throw or perform reactive work. Callback identity
 * can be reused, so never replay an old request. Disposed jobs may be abandoned. Return
 * values and callback arguments are ignored.
 */
export type Scheduler = (run: () => void) => unknown;

/**
 * Capture only the runner and its mode bit so disposal releases user code even if the host
 * keeps the callback. Live effects clear Persistent for replacement. Subscriptions clear Check
 * and keep Persistent throughout the drain.
 */
const commitFor = (n: Node, toggle: F.Check | F.Persistent) => (): void => {
  if (process.env.NODE_ENV !== "production") checkCallback();
  if (!(n.f & F.Requested)) return;
  // Clear the request even when restoration cancels delivery. Disposed runners have no links.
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
 * Runs immediately as an effect. Later changes share a pending request (`queueMicrotask`
 * by default). The effect keeps its resources until disposal or a live rerun. The host
 * callback skips the rerun if all observations match again.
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
 * Starts like `sub`. Later changes share a pending request (`queueMicrotask` by default).
 * Restoring the last live observation suppresses delivery unless forced. Self-writes can
 * cause further calls during a live pass. Owned resources survive across calls.
 */
export const scheduledSub = <T>(
  source: Source<T>,
  fn: (value: T) => void,
  schedule: Scheduler = queueMicrotask,
): Effect => {
  const n = create(
    F.Runner | F.Persistent,
    () => {
      if (!(n.f & F.Check)) {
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
// Each key maps owners weakly to boxes. A box distinguishes a missing registration from an
// explicit `undefined` and lets a subscription replace the value without adding another cleanup.

/** An independent key for providing and looking up a value by owner. */
export interface Context<in out T> {
  readonly [brand]: "context";
  /** Type only. The key is invariant in `T` because `provide` writes it and `inject` reads it. */
  readonly [valueType]: (value: T) => T;
}

type Registry = WeakMap<Node, { v: unknown }>;

/** Creates a distinct key even when other keys have the same value type. */
export const context = <T>(): Context<T> => new WeakMap() as unknown as Context<T>;

/**
 * Registers `value` on the current owner. Providing again replaces it for later lookups.
 * An explicit `undefined` shadows outer registrations. Removal follows cleanup order, so
 * provide a value before creating children that need it during teardown.
 */
export const provide = <T>(key: Context<T>, value: NoInfer<T>): void => {
  if (process.env.NODE_ENV !== "production") {
    if (inComputed()) report("critical", "provide inside a computed");
    // Without an owner the production WeakMap write also throws.
    if (owner === undefined)
      report("critical", "provide without an owner from effect, sub, or scope");
  }
  const o = owner as Node;
  const m = key as unknown as Registry;
  const e = m.get(o);
  if (e !== undefined) e.v = value;
  else {
    // Register removal first so a failed `defer` cannot leave a value behind.
    defer(() => {
      m.delete(o);
    });
    m.set(o, { v: value });
  }
};

/**
 * Searches from the current owner outward for the nearest registration. Returns `undefined`
 * if none exists. Lookup is untracked. Provide a signal to share a changing value.
 */
export const inject = <T>(key: Context<T>): T | undefined => {
  if (process.env.NODE_ENV !== "production" && inComputed()) {
    report("critical", "inject inside a computed");
  }
  const m = key as unknown as Registry;
  // Each step to the next owner also walks the current node's newer siblings.
  for (
    let n = owner;
    n !== undefined;
    n = ownerOf(n as unknown as Effect | Scope) as unknown as Node | undefined
  ) {
    const e = m.get(n);
    if (e !== undefined) return e.v as T;
  }
  return undefined;
};

// ── Dev Builds ───────────────────────────────────────────────────────────────

/** Count active getters independently of the tracker so `untracked` cannot hide one. */
let evaluating = 0;
const inComputed = (): boolean => evaluating !== 0;
/** Subscription nesting depth for the reconciliation exception in `create`. */
let subDepth = 0;
/** Runner attempts in the current flush, including scheduler checks. */
let attempts = 0;

/** Check module identity before checking the kind. Another copy has its own tracker and queue. */
const checkNode = (n: unknown, op: string, kind: string): void => {
  if (!(n instanceof Node)) {
    report(
      "critical",
      `${op} of ${valueName(n)}, not ${kind} of this stage1 core (a lite tier's, or another copy's, is not one)`,
    );
  }
};

const checkSignal = (n: Node, op: string): void => {
  checkNode(n, op, "a signal");
  if (n.f & (F.Computed | F.Runner | F.Persistent)) {
    report("critical", `${op} of ${n.f & F.Computed ? "a computed" : "an effect, sub, or scope"}`);
  }
};

const checkCallback = (): void => {
  if (depth !== 0 || inComputed()) {
    report("critical", "a scheduler called back inside a batch, run, or computed");
  }
};
