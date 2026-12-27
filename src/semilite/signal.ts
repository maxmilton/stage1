// Semilite has signals, computeds, effects, and subscriptions without an ownership tree.
// Rerunning or disposing an effect does not dispose runners it created. Observation,
// batching, and scheduling follow the same rules as full.
// See ../../docs/signal-semantics.md for the contract and ../../docs/signal-design.md
// for the design and limits.
//
// A differing write updates storage immediately. At rest, if the only subscriber is a
// runner, we can check it directly. Otherwise marking follows computeds to their
// subscribers and queues runners. Marking follows a chain in one stack frame and
// recurses at branches. Validation can recurse down a chain to refresh marked computeds
// before comparing their outcomes with the candidate's recorded observations.
//
// Writes during a callback or batch cannot start a nested pass. The current pass or
// outermost caller drains the queue, checking each marked runner before it runs.
// An effect suppresses its own redelivery and repairs marked paths even if it throws.
// A subscription can run again after writing its source. It has one fixed link and
// its callback runs untracked. Only effects and computeds collect dynamic dependencies.
//
// One node shape serves sources and runners. The newest subscriber link points back to
// its source. Both sources and links expose `n`, so unlinking needs no special head case.
// A source's stamp `o` lets repeated reads skip linking and held writes skip repeated
// propagation (full I4, LIMIT-04). A runner uses `o` for its delivery mode.
//
// Computeds evaluate on demand and cache both returns and throws, even with no dependencies.
// A signal or clean successful computed has no flags. Failure and invalidation have separate
// bits so a failed computed can still pass marks on to its subscribers.
//
// Scheduled runners start live. A scheduling check only requests work, so it needs no
// tracking frame and keeps the live links and cleanup. While a request is pending the
// runner can stay marked without a queue entry. The host callback releases the mark
// and revalidates the last live observations before starting a live pass.

// oxlint-disable id-length no-use-before-define no-multi-assign no-param-reassign
// oxlint-disable typescript/no-non-null-assertion node/no-process-env
// oxlint-disable typescript/no-unnecessary-boolean-literal-compare oxclippy/bool-comparison
// oxlint-disable unicorn/explicit-length-check no-continue no-bitwise
// oxlint-disable typescript/prefer-optional-chain
// Source stamps and runner modes share `o`. The node kind determines how to read it.
// oxlint-disable typescript/no-unsafe-enum-comparison

import { checkCycle, checkedSchedule, checkNaN, report, valueName } from "../dev.ts";

/**
 * Live delivery uses Effect or Subscription. Scheduled runners switch to Check between
 * live passes and Requested while the host owes a callback.
 */
const enum Mode {
  Subscription = -2,
  Effect = -1,
  Check = 0,
  Requested = 1,
}
// oxlint-disable typescript/prefer-literal-enum-member unicorn/prefer-math-trunc
const enum F {
  Clean = 0,
  Marked = 1 << 0,
  Thrown = 1 << 1, // A computed's value is a box of its thrown payload.
  Runner = 1 << 2, // Effect or subscription.
  // A requested runner can keep this mark without a queue entry.
  Pending = Runner | Marked,
} // oxlint-enable typescript/prefer-literal-enum-member unicorn/prefer-math-trunc

// Id.None and Mode.Effect deliberately share a value so `node` can initialise both kinds.
const enum Id {
  None = -1,
  Propagated = -3,
}

/** Keep the field order identical in `signal` and `node` so reads and walks see one shape. */
interface Node {
  /** Source outcome or effect cleanup. During tracking, the last link collected so far. */
  v: unknown;
  /** Runner kind, invalidation and cached failure flags. */
  f: F;
  /** Newest subscriber link. */
  n: Link | undefined;
  /**
   * Source stamp or runner mode. A held write replaces the read stamp with Id.Propagated
   * until a tracked read, matching comparison or self-write repair reopens the path.
   */
  o: number;
  /** Getter or runner body. Absent on signals and cleared on disposal. */
  g: (() => unknown) | undefined;
  /** Dependency links, in read order. */
  d: Link | undefined;
}

/** Keep the same field order in `track` and `sub`. Each subscription creates one fixed link. */
interface Link {
  S: Node; // source (dependency)
  T: Node; // target (subscriber)
  /** Observed outcome (including a failure box) or the private queue after a trigger. */
  v: unknown;
  /** T's next dependency. */
  d: Link | undefined;
  /** Newer subscriber link, or the source itself at the head of the list. */
  p: Node | Link;
  /** Older subscriber link. */
  n: Link | undefined;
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

/** True throughout a pass, batch, initial run, or disposal. */
let held = false;
/** Candidate stack. The array itself doubles as the private force and no-error sentinel. */
const queue: Node[] = [];
/** The computed or effect collecting dependencies. Subscriptions use their fixed link. */
let tracker: Node | undefined;
/** Nested runs restore `runId` only. IDs wrap below 2^30 (LIMIT-04). */
let runId = 0;
let lastRunId = 0;

// Annotated exports let their bodies take internal shapes without per-call aliases.

/** Creates a writable signal. Read it with `get` or `.v` and write it with `set`. */
export const signal = <T>(value: T): Signal<T> =>
  ({
    v: value,
    f: F.Clean,
    n: undefined,
    o: Id.None,
    g: undefined,
    d: undefined,
  }) satisfies Node as unknown as Signal<T>;

/** Reads a signal or computed. A tracked read records the outcome even if the computed throws. */
export const get: <T>(source: Source<T>) => T = ((s: Node): unknown => {
  if (process.env.NODE_ENV !== "production") {
    checkNode(s, "get", true);
    if (evaluating.has(s)) report("critical", "cycle: a computed read itself");
  }
  if (s.f !== F.Clean) pull(s);
  if (tracker !== undefined) track(s);
  return s.v;
}) as never;

/** Track before rethrowing so a reader that catches the failure can observe recovery. */
const pull = (c: Node): void => {
  if (c.f & F.Marked) refresh(c);
  if (c.f & F.Thrown) {
    if (tracker !== undefined) track(c);
    throw (c.v as { v: unknown }).v;
  }
};

/** Runs `fn` without tracking its reads in the enclosing effect or computed. */
export const untracked = <T>(fn: () => T): T => {
  const prev = tracker;
  tracker = undefined;
  try {
    return fn();
  } finally {
    tracker = prev;
  }
};

const node = (fn: () => unknown, f: F.Marked | F.Runner): Node => {
  const n: Node = {
    v: undefined,
    f,
    n: undefined,
    o: Id.None,
    g: fn,
    d: undefined,
  };
  if (process.env.NODE_ENV !== "production" && f === F.Marked) computeds.add(n);
  return n;
};

/**
 * Caches the result or thrown value of `fn` on demand. Tracked reads determine when the
 * cache needs validation. A valid cache preserves object identity and untracked samples.
 * Getters must not write or trigger signals, create runners or computeds, or dispose resources.
 */
export const computed = <T>(fn: () => T): Computed<T> =>
  node(fn, F.Marked) as unknown as Computed<T>;

/**
 * Runs now and tracks synchronous reads. Writes during teardown or execution do not by
 * themselves cause another run. The returned cleanup runs untracked before replacement or
 * on disposal. Cleanup failures do not cancel replacement. Nested runners are independent.
 */
// oxlint-disable-next-line typescript/no-invalid-void-type
export const effect = (fn: () => void | (() => void)): Effect => init(node(fn, F.Runner));

/**
 * Calls `fn` untracked with the source's value now and on later changes or triggers.
 * A failed computed read throws before `fn` starts. Self-writes can cause another call
 * after `fn` returns.
 */
export const sub = <T>(source: Source<T>, fn: (value: T) => void): Effect => {
  const s = source as unknown as Node;
  if (process.env.NODE_ENV !== "production") checkNode(s, "sub", true);
  const e = node(fn as () => unknown, F.Runner);
  e.o = Mode.Subscription;
  const h = s.n;
  const l: Link = { S: s, T: e, v: undefined, d: undefined, p: s, n: h };
  if (h !== undefined) h.p = l;
  s.n = e.d = l;
  // A nested initial call must not add its callback's reads to the outer tracker.
  const pt = tracker;
  tracker = undefined;
  try {
    return init(e);
  } finally {
    tracker = pt;
  }
};

/** Dispose on initial call or drain failure because the caller receives no handle. */
const init = (e: Node): Effect => {
  const wasHeld = held;
  held = true;
  try {
    run(e);
    leave(wasHeld);
  } catch (error) {
    dispose(e as unknown as Effect);
    leave(wasHeld);
    throw error;
  }
  return e as unknown as Effect;
};

/**
 * Check the stamp before looking at the cursor. A match skips linking until ID reuse (LIMIT-04).
 * Nested tracking can displace the stamp. A write or reevaluation clears the match so a later
 * read can retain a different outcome alongside the first.
 */
const track = (source: Node): void => {
  if (source.o !== runId) {
    source.o = runId;
    const target = tracker!;
    const c = target.v as Link | undefined;
    const next = c === undefined ? target.d : c.d;
    if (next !== undefined && next.S === source) {
      next.v = source.v;
      target.v = next;
    } else {
      // Insert before the unused suffix. Later reads can still reuse it until `trim`.
      const h = source.n;
      const l: Link = { S: source, T: target, v: source.v, d: next, p: source, n: h };
      if (h !== undefined) h.p = l;
      source.n = l;
      if (c === undefined) target.d = l;
      else c.d = l;
      target.v = l;
    }
  }
};

/** Unlinks `l` and the following dependency links from their sources. */
const unlinkDeps = (l: Link | undefined): void => {
  for (; l !== undefined; l = l.d) {
    l.p.n = l.n;
    if (l.n !== undefined) l.n.p = l.p;
  }
};

/** Drop the unconsumed suffix. An empty run leaves the cursor undefined and drops all links. */
const trim = (n: Node, last: Link | undefined): void => {
  const at = last ?? n;
  const l = at.d;
  if (l !== undefined) {
    at.d = undefined;
    unlinkDeps(l);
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
  if (process.env.NODE_ENV !== "production") evaluating.add(c);
  const pt = tracker;
  const pr = runId;
  let value: unknown;
  tracker = c;
  runId = lastRunId = (lastRunId + 1) & 0x3fffffff;
  // Clear the stamp so an enclosing run can record the new outcome alongside the old one.
  c.o = Id.None;
  c.f = F.Clean;
  c.v = undefined;
  try {
    value = c.g!();
  } catch (error) {
    value = { v: error };
    c.f = F.Thrown;
  }
  tracker = pt;
  runId = pr;
  const last = c.v as Link | undefined;
  c.v = value;
  trim(c, last);
  if (process.env.NODE_ENV !== "production") evaluating.delete(c);
};

/**
 * Refresh marked computeds on demand. One mismatch establishes eligibility, but proving a
 * candidate current requires every observation to match.
 */
const changed = (target: Node): boolean => {
  for (let l = target.d; l !== undefined; l = l.d) {
    const source = l.S;
    if (source.f & F.Marked) refresh(source);
    if (l.v !== source.v) return true;
    // A satisfied path can now go clean. A later held write must mark it again.
    if (source.o === Id.Propagated) source.o = Id.None;
  }
  return false;
};

/** Follow newly marked computeds downstream and queue runners. */
const mark = (l: Link | undefined): void => {
  while (l !== undefined) {
    const target = l.T;
    const flags = target.f;
    if (!(flags & F.Marked)) {
      // oxlint-disable-next-line oxc/bad-bitwise-operator
      target.f = flags | F.Marked;
      if (flags & F.Runner) queue.push(target);
      else if (l.n === undefined) {
        // Continue chains in this frame. Recurse only when a sibling remains.
        l = target.n;
        continue;
      } else mark(target.n);
    }
    l = l.n;
  }
};

/**
 * Only live effects collect dependencies and replace cleanup. Subscriptions use `deliver`.
 * A check calls the scheduling wrapper. A requested runner waits for the host callback.
 */
const run = (e: Node): void => {
  if (e.o !== Mode.Effect) {
    if (e.o === Mode.Subscription) deliver(e);
    else if (e.o === Mode.Check) e.g!();
    return;
  }
  if (e.v !== undefined) {
    cleanup(e);
    if (e.g === undefined) return;
  }
  const pt = tracker;
  const pr = runId;
  tracker = e;
  runId = lastRunId = (lastRunId + 1) & 0x3fffffff;
  let returned: unknown;
  try {
    returned = e.g!();
  } finally {
    tracker = pt;
    runId = pr;
    const last = e.v as Link | undefined;
    e.v = returned;
    // If disposal reset the cursor, drop any links and cleanup collected since then.
    const disposed = e.g === undefined;
    trim(e, disposed ? undefined : last);
    if (disposed) cleanup(e);
    else if (e.f === F.Pending) {
      // Suppress self-redelivery even on a throw. Reopen paths for later writes without
      // replacing the observations that can expose a mismatch at the next check.
      e.f = F.Runner;
      for (let l = e.d; l !== undefined; l = l.d) {
        if (l.S.o === Id.Propagated) l.S.o = Id.None;
        if (l.S.f & F.Marked) refresh(l.S);
      }
    }
  }
};

/**
 * Record the outcome before calling the subscriber or rethrowing a computed failure.
 * A self-write can mark the subscription again for another turn.
 */
const deliver = (e: Node): void => {
  const l = e.d!;
  const s = l.S;
  if (s.f & F.Marked) refresh(s);
  // The fixed link bypasses `track`, so reopen propagation explicitly.
  if (s.o === Id.Propagated) s.o = Id.None;
  l.v = s.v;
  if (s.f & F.Thrown) throw (s.v as { v: unknown }).v;
  (e.g as (value: unknown) => void)(s.v);
};

/**
 * Clear `v` before calling user code so reentrant disposal cannot repeat cleanup. During an
 * active run this also resets the cursor, letting completion find any links added after disposal.
 */
const cleanup = (e: Node): void => {
  const c = e.v;
  e.v = undefined;
  if (typeof c === "function") {
    const pt = tracker;
    tracker = undefined;
    try {
      (c as () => void)();
    } catch (error) {
      if (process.env.NODE_ENV !== "production") report("error", "a cleanup threw", error);
    }
    tracker = pt;
  }
};

/** Stale queue entries lose their mark on disposal or self-write repair. */
const runPending = (e: Node): void => {
  if (e.f === F.Pending) {
    e.f = F.Runner;
    if (process.env.NODE_ENV !== "production") checkPass();
    if (changed(e)) run(e);
  }
};

/**
 * Skips writes equal under `===`. Otherwise updates storage immediately. Delivery waits for
 * runner callbacks, batches and disposal. At rest, `set` drains synchronous work before
 * returning or propagating a delivery error.
 */
export const set: <T>(signal: AnySignal<unknown, T>, value: NoInfer<T>) => void = ((
  s: Node,
  value: unknown,
): void => {
  if (process.env.NODE_ENV !== "production") {
    checkNode(s, "set");
    checkNaN(s, value);
  }
  if (s.v !== value) {
    s.v = value;
    if (s.n !== undefined) notify(s, value);
  }
}) as never;

const notify = (s: Node, value: unknown): void => {
  const l = s.n!;
  if (held === false) {
    if (l.n === undefined && l.T.f & F.Runner) {
      // A restored value can still expose a stale observation of another source (OBS-02).
      if (l.v !== value || changed(l.T)) flush(l.T);
    } else {
      mark(l);
      flush();
    }
  } else if (s.o !== Id.Propagated) {
    // Invalidate the read stamp and coalesce held writes until a path reopens (full I4).
    s.o = Id.Propagated;
    mark(l);
  }
};

const leave = (wasHeld: boolean): void => {
  held = wasHeld;
  if (wasHeld === false && queue.length !== 0) flush();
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

/**
 * The optional direct runner has already passed validation. Drain queued candidates even
 * after a failure, then rethrow one error.
 */
const flush = (runner?: Node): void => {
  let error: unknown = queue;
  if (process.env.NODE_ENV !== "production") attempts = 0;
  held = true;
  if (runner !== undefined) {
    try {
      run(runner);
    } catch (error_) {
      error = error_;
    }
  }
  while (queue.length !== 0) {
    try {
      runPending(queue.pop()!);
    } catch (error_) {
      error = error_;
    }
  }
  held = false;
  if (error !== queue) throw error;
};

/**
 * Invalidates existing direct observations after an in-place change. Later writes and
 * rereads in the same run do not cancel the force. Computed outputs still compare normally.
 * Use a new array for list items.
 */
export const trigger: <T>(signal: AnySignal<T>) => void = ((s: Node): void => {
  if (process.env.NODE_ENV !== "production") checkNode(s, "trigger");
  for (let l = s.n; l !== undefined; l = l.n) l.v = queue;
  // `notify` checks the invalidated links against real storage, which stays untouched.
  if (s.n !== undefined) notify(s, queue);
}) as never;

/**
 * Stops a runner or disconnects a computed from its dependencies. Nested runners keep their
 * own lifetimes. Cleanup writes update storage immediately, but delivery waits until cleanup
 * finishes and can throw when the hold ends.
 */
export const dispose: (handle: Effect | Computed<unknown>) => void = ((n: Node): void => {
  if (process.env.NODE_ENV !== "production") checkHandle(n);
  unlinkDeps(n.d);
  n.d = n.g = undefined;
  // Cancel queued work but retain the kind so repeated disposal takes the same path.
  n.f &= F.Runner;
  if (!n.f) {
    // Existing readers still need the outcome to validate their old links.
    if (n.n === undefined) n.v = undefined;
  } else if (n.v !== undefined) {
    // Hold delivery through cleanup even when disposal starts at rest.
    const wasHeld = held;
    held = true;
    cleanup(n);
    leave(wasHeld);
  }
}) as never;

/**
 * Invoke `run` at most once per request, later, outside batches, reactive callbacks and
 * computed getters. Submission must not throw or perform reactive work. Callback identity
 * can be reused, so never replay an old request. Disposed jobs may be abandoned. Return
 * values and callback arguments are ignored.
 */
export type Scheduler = (run: () => void) => unknown;

/** Keep user code behind `n.g` so disposal releases it even if the host keeps the callback. */
const commitFor = (n: Node, mode: Mode.Effect | Mode.Subscription) => (): void => {
  if (process.env.NODE_ENV !== "production") checkCallback();
  if (n.o !== Mode.Requested) return;
  // Release the mark before validation, even if restoration cancels delivery.
  n.o = Mode.Check;
  n.f = F.Runner;
  // Disposal unlinks all dependencies, so a retained callback then finds no mismatch.
  if (changed(n)) {
    n.o = mode;
    try {
      flush(n);
    } finally {
      n.o = Mode.Check;
    }
  }
};

/**
 * Runs immediately as an effect. Later changes share a pending request (`queueMicrotask`
 * by default). The effect keeps its cleanup until disposal or a live rerun. The host
 * callback skips the rerun if all observations match again.
 */
export const scheduledEffect = (
  // oxlint-disable-next-line typescript/no-invalid-void-type
  fn: () => void | (() => void),
  schedule: Scheduler = queueMicrotask,
): Effect => {
  // oxlint-disable-next-line typescript/consistent-return
  const e = node((): unknown => {
    if (e.o === Mode.Effect) return fn();
    if (process.env.NODE_ENV === "production") schedule(commit);
    else checkedSchedule(schedule, commit);
    // Keep the mark without a queue entry until the host revalidates the runner.
    e.o = Mode.Requested;
    e.f = F.Pending;
  }, F.Runner);
  const commit = commitFor(e, Mode.Effect);
  init(e);
  e.o = Mode.Check;
  return e as unknown as Effect;
};

/**
 * Starts like `sub`. Later changes share a pending request (`queueMicrotask` by default).
 * Restoring the last live observation suppresses delivery unless forced. Self-writes can
 * cause further calls during a live pass.
 */
export const scheduledSub = <T>(
  source: Source<T>,
  fn: (value: T) => void,
  schedule: Scheduler = queueMicrotask,
): Effect => {
  if (process.env.NODE_ENV !== "production") checkNode(source, "scheduledSub", true);
  // `sub` can invoke the wrapper throughout its initial drain, before `h` is assigned.
  // oxlint-disable-next-line prefer-const oxclippy/needless-late-init
  let h: Node | undefined;
  h = sub(source, (value) => {
    if (h === undefined || h.o === Mode.Subscription) fn(value);
    else {
      if (process.env.NODE_ENV === "production") schedule(commit);
      else checkedSchedule(schedule, commit);
      h.o = Mode.Requested;
      h.f = F.Pending;
    }
  }) as unknown as Node;
  const commit = commitFor(h, Mode.Subscription);
  h.o = Mode.Check;
  return h as unknown as Effect;
};

// ── Dev Builds ───────────────────────────────────────────────────────────────

/** Full nodes also have `f` but carry `s`. Shape checks cannot distinguish module copies. */
const isNode = (x: unknown): x is Node =>
  typeof x === "object" && x !== null && "f" in x && !("s" in x);

const checkNode = (s: unknown, op: string, readable?: boolean): void => {
  if (!isNode(s) || (s.f & F.Runner) !== 0 || (readable !== true && computeds.has(s))) {
    report(
      "critical",
      `${op} of ${valueName(s)}, not a stage1/semilite ${readable === true ? "signal or computed" : "signal"}`,
    );
  }
};

const checkHandle = (x: unknown): void => {
  if (!isNode(x) || ((x.f & F.Runner) === 0 && !computeds.has(x))) {
    report(
      "critical",
      `dispose of ${valueName(x)}, not a stage1/semilite effect, sub, or computed`,
    );
  }
};

const checkCallback = (): void => {
  if (held || tracker !== undefined) {
    report("critical", "a scheduler called back inside a batch, run, or computed");
  }
};

/** Count queued candidates before validation, including those that prove current. */
let attempts = 0;

/** Throw inside the pass's catch boundary so an over-limit pass still drains. */
const checkPass = (): void => {
  checkCycle(++attempts, "cycle: a pass checked a million runner candidates");
};

/**
 * Signals and clean computeds share flags. Remember only computeds since F.Runner already
 * identifies effects and subscriptions.
 */
const computeds = /* @__PURE__ */ new WeakSet<Node>();

/** Active getters, including those currently inside `untracked`. */
const evaluating = /* @__PURE__ */ new Set<Node>();
