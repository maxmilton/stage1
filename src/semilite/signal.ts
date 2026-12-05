// stage1/semilite: one graph for signals, computeds, effects and subscriptions, with the
// alien-signals/preact feature set: signal, computed, effect (a function it returns is its
// cleanup), sub (a subscription: a node with one fixed link, calling fn), batch, untracked,
// trigger and dispose, plus scheduledEffect and scheduledSub. Between ../lite/signal.ts (no graph)
// and ../signal.ts (owners, scopes, context). No owners: an effect made in another's run is
// independent, as in preact.
//
// - A node (signal, computed or effect) keeps the links of what reads it in `n`, newest first; the
//   newest link's `p` is the node, so unlinking needs no head case. A link records the value its
//   target read (`v`). A node's stamp `o` (the run's id) skips a read the run already linked; else
//   the run reuses the link after its cursor when it reads the same source (static re-runs).
// - A write marks what its links reach at once (`mark`: a chain in one frame, a branch recursing):
//   computeds pass it on, effects are pushed on `queue` (an effect's `q` is its mark). The pass
//   pops the queue newest first (creation order for sibling effects); a popped effect runs after
//   validating its dependencies (`changed`). Inside a batch or a pass, the outermost one's end
//   runs the queue. An effect does not run again for its own writes (`run`); a subscription does.
// - `q` is a computed's mark too, and stays false on a signal: a clean read is one field test. A
//   computed is lazy (made marked, no links); its getter's throw is kept (a Thrown, staying
//   marked) and rethrown to every reader until what it read changes (one that read nothing
//   evaluates again at each read): a reader that caught it depends on that, as marks stop at the
//   computed. Reading itself while it evaluates is unsupported (dev: throws). A disposed computed
//   keeps its last value.
// - The scheduled variants are an effect and a subscription whose runs outside a live one are
//   checks: they ask the scheduler and keep what the last live run left (dependencies with the
//   values it read, its cleanup; a subscription's record, or a trigger's void: its checks run as an
//   effect's, which leave records as they are). Their code is all in their exports: unused, they
//   cost nothing.
//
// oxlint-disable id-length no-use-before-define no-multi-assign no-param-reassign
// oxlint-disable typescript/no-non-null-assertion node/no-process-env
// oxlint-disable typescript/no-unnecessary-boolean-literal-compare oxclippy/bool-comparison
// oxlint-disable unicorn/explicit-length-check unicorn/number-literal-case no-continue no-bitwise
// oxlint-disable typescript/prefer-optional-chain

import { checkCycle, checkedSchedule, checkNaN, report, valueName } from "../dev.ts";

/**
 * A signal, computed or effect: one shape (made in this field order by `signal` and `node`), so
 * reads and walks see one hidden class.
 */
interface Node {
  /**
   * Signal or computed: its value. Effect: what its last run returned (a function: its cleanup).
   * While a computed or effect runs: its last link read (cursor).
   */
  v: unknown;
  /** Computed or effect: its mark; a computed whose last evaluation threw stays marked. */
  q: boolean;
  /** Newest link of a computed or effect reading it. */
  n: Link | undefined;
  /**
   * Id of the last run that read it (dedupes repeated reads); -1: none. Effect: -1; subscription:
   * -2 (a scheduled one: -1 outside its live runs).
   */
  o: number;
  /** Getter or body; undefined for a signal and after disposal. */
  f: (() => unknown) | undefined;
  /** Dependency links, in read order. */
  d: Link | undefined;
  /** Effect (true), signal or computed (false). */
  e: boolean;
}

/** One dependency: `T` read `S`. Made in one place (`track`), in this field order. */
interface Link {
  S: Node; // source (dependency)
  T: Node; // target (subscriber)
  /** The value T read from S, or `queue` after a trigger of S. */
  v: unknown;
  /** T's next dependency. */
  d: Link | undefined;
  /** Newer link of S, or S itself for the newest; older link of S. */
  p: Node | Link;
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

/** A writable signal view: T bounds what can be read, and W what can be written. */
export interface AnySignal<out T = unknown, in W extends T = never> extends ReadonlySignal<T> {
  readonly [writable]: (value: W) => void;
}

/** A writable signal, invariant in its value type. */
export interface Signal<in out T> extends ReadonlySignal<T> {
  /** Type only: writable aliases cannot widen the value type. */
  readonly [writable]: (value: T) => void;
}

/** An opaque handle to a computed outcome: read it with get. */
export interface Computed<out T> {
  readonly [brand]: "computed";
  readonly [valueType]: T;
}

/** An effect or subscription handle, returned by `effect()` and `sub()`. */
export interface Effect {
  readonly [brand]: "effect";
}

/** True throughout a pass or batch. */
let held = false;
/** Marked effects, run newest first; also the error and trigger sentinel. */
const queue: Node[] = [];
/** The computed or effect whose reads are tracked. */
let tracker: Node | undefined;
/** The running computed's or effect's id, and the last id handed out (wrap below 2^30). */
let runId = 0;
let lastRunId = 0;

// Annotated exports let their bodies take internal shapes without per-call aliases.

/** Creates a writable value. Read .v or get; write through set. */
export const signal = <T>(value: T): Signal<T> =>
  ({
    v: value,
    q: false,
    n: undefined,
    o: -1,
    f: undefined,
    d: undefined,
    e: false,
  }) satisfies Node as unknown as Signal<T>;

/** Reads a signal or computed; inside an effect or computed, also depends on it. */
export const get: <T>(source: ReadonlySignal<T> | Computed<T>) => T = ((s: Node): unknown => {
  if (process.env.NODE_ENV !== "production") {
    checkNode(s, "get", true);
    if (evaluating.has(s)) report("critical", "cycle: a computed read itself");
  }
  if (s.q === true) pull(s);
  if (tracker !== undefined) track(s);
  return s.v;
}) as never;

// TODO: Refactpr this out?
/** A computed's error, boxed: a new box each time, so a throw is a change even from a return. */
class Thrown {
  declare public v: unknown;
  public constructor(error: unknown) {
    this.v = error;
  }
}

/**
 * get's step for a marked (or new) computed: brings it up to date. If it threw, the reader depends
 * on what it read (marks stop at a marked computed), and gets the error.
 */
const pull = (c: Node): void => {
  refresh(c);
  if (c.v instanceof Thrown) {
    if (tracker !== undefined) for (let l = c.d; l !== undefined; l = l.d) track(l.S);
    throw c.v.v;
  }
};

/** Reads in fn do not make the running effect or computed depend on them. */
export const untracked = <T>(fn: () => T): T => {
  const prev = tracker;
  tracker = undefined;
  try {
    return fn();
  } finally {
    tracker = prev;
  }
};

const node = (fn: () => unknown, effect: boolean): Node => {
  const n: Node = {
    v: undefined,
    q: !effect,
    n: undefined,
    o: -1,
    f: fn,
    d: undefined,
    e: effect,
  };
  if (process.env.NODE_ENV !== "production" && !effect) computeds.add(n);
  return n;
};

/** A lazy memo: fn runs on the first get, then again only after a value it read changed. */
export const computed = <T>(fn: () => T): Computed<T> => node(fn, false) as unknown as Computed<T>;

/**
 * Runs fn now and again after values it read change, once per pass; writes it makes are delivered
 * after it returns. A first run that throws disposes it. A function fn returns is its cleanup:
 * called untracked before its next run and on disposal. A cleanup's throw reaches the caller, and
 * the run it preceded does not happen (the next change runs it).
 */
// oxlint-disable-next-line typescript/no-invalid-void-type
export const effect = (fn: () => void | (() => void)): Effect => init(node(fn, true));

/**
 * Calls fn with the source's value now and after it changes, including its own writes. A
 * subscription is an effect node (`o` = -2) with one link, made here; its run calls fn (`deliver`),
 * untracked.
 */
export const sub = <T>(source: ReadonlySignal<T> | Computed<T>, fn: (value: T) => void): Effect => {
  const s = source as unknown as Node;
  if (process.env.NODE_ENV !== "production") checkNode(s, "sub", true);
  const e = node(fn as () => unknown, true);
  e.o = -2;
  const h = s.n;
  const l: Link = { S: s, T: e, v: undefined, d: undefined, p: s, n: h };
  if (h !== undefined) h.p = l;
  s.n = e.d = l;
  // Its first call is untracked too
  const pt = tracker;
  tracker = undefined;
  try {
    return init(e);
  } finally {
    tracker = pt;
  }
};

/** Runs a new effect or subscription; if that throws, disposes it and rethrows. */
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
 * Links the tracker to `source` at its cursor, unless its run did already: the stamp test comes
 * first, so a repeated read costs one compare.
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

/** Drops the dependencies of `n` after `last` (all when undefined): the ones its run did not read. */
const trim = (n: Node, last: Link | undefined): void => {
  const at = last ?? n;
  const l = at.d;
  if (l !== undefined) {
    at.d = undefined;
    unlinkDeps(l);
  }
};

/** Brings marked computed `c` up to date; a thrown one stays marked until what it read changes. */
const refresh = (c: Node): void => {
  if (c.d === undefined || changed(c)) recompute(c);
  else if (!(c.v instanceof Thrown)) c.q = false;
};

/**
 * Evaluates computed `c`. A throw is kept, boxed, with the links read before it, and leaves `c`
 * marked: reads rethrow it (`pull`).
 */
const recompute = (c: Node): void => {
  if (process.env.NODE_ENV !== "production") evaluating.add(c);
  const pt = tracker;
  const pr = runId;
  let value: unknown;
  tracker = c;
  runId = lastRunId = (lastRunId + 1) & 0x3fffffff;
  // Its value may change: a run in progress that read it reads it again through the slow path
  c.o = -1;
  c.q = false;
  c.v = undefined;
  try {
    value = c.f!();
  } catch (error) {
    value = new Thrown(error);
    c.q = true;
  }
  tracker = pt;
  runId = pr;
  const last = c.v as Link | undefined;
  c.v = value;
  trim(c, last);
  if (process.env.NODE_ENV !== "production") evaluating.delete(c);
};

/**
 * Whether a dependency of `target` differs from the value it read, after bringing the marked
 * computeds on the way up to date (recursively, as a first evaluation reads a chain).
 */
const changed = (target: Node): boolean => {
  for (let l = target.d; l !== undefined; l = l.d) {
    const source = l.S;
    if (source.q === true) refresh(source);
    if (l.v !== source.v) return true;
  }
  return false;
};

/** Marks the targets of `l` and older links, and what they reach; pushes effects on `queue`. */
const mark = (l: Link | undefined): void => {
  while (l !== undefined) {
    const target = l.T;
    if (target.q === false) {
      target.q = true;
      if (target.e) queue.push(target);
      else if (l.n === undefined) {
        // A chain continues in this frame: only branches recurse
        l = target.n;
        continue;
      } else mark(target.n);
    }
    l = l.n;
  }
};

/**
 * Runs effect `e`. A write of its own that reached it marked it: it does not run again for that
 * (its queue entry finds it unmarked), and the computeds the write marked on the way are brought
 * up to date, so later writes mark through them again. Its links keep the values it read, so a
 * later change re-runs it.
 */
const run = (e: Node): void => {
  if (e.o === -2) {
    deliver(e);
    return;
  }
  cleanup(e);
  // Its cleanup disposed it
  if (e.f === undefined) return;
  const pt = tracker;
  const pr = runId;
  tracker = e;
  runId = lastRunId = (lastRunId + 1) & 0x3fffffff;
  let returned: unknown;
  try {
    returned = e.f();
  } finally {
    tracker = pt;
    runId = pr;
    const last = e.v as Link | undefined;
    e.v = returned;
    // Disposed during this run (its cursor reset): what it read after, and its cleanup, go now
    if ((e as { f: Node["f"] }).f === undefined) {
      // oxlint-disable-next-line unicorn/no-useless-undefined
      trim(e, undefined);
      cleanup(e);
    } else trim(e, last);
  }
  if (e.q === true) {
    e.q = false;
    for (let l = e.d; l !== undefined; l = l.d) {
      if (l.S.q === true) refresh(l.S);
    }
  }
};

/**
 * A subscription's run: calls fn with its source's current value, recorded in its link. Its own
 * writes mark it again, so they are delivered after. A computed source that threw stays marked, and
 * marks stop at it: the subscription reads it again as a tracked get, which links it to what it
 * read and throws; its next call drops those links.
 */
const deliver = (e: Node): void => {
  const l = e.d!;
  const s = l.S;
  trim(e, l);
  if (s.q === true) {
    refresh(s);
    // It threw (refresh leaves it marked only then)
    // oxlint-disable-next-line typescript/no-unnecessary-condition
    if (s.q === true) {
      const pt = tracker;
      const pr = runId;
      tracker = e;
      runId = lastRunId = (lastRunId + 1) & 0x3fffffff;
      e.v = l;
      try {
        pull(s);
      } finally {
        tracker = pt;
        runId = pr;
      }
    }
  }
  (e.f as (value: unknown) => void)((l.v = s.v));
};

/**
 * Calls effect `e`'s cleanup (what its last run returned, if a function) untracked, once. Clears
 * `v`: during a run, its cursor, so the reads after a disposal link where its run's end finds them.
 */
const cleanup = (e: Node): void => {
  const c = e.v;
  e.v = undefined;
  if (typeof c === "function") untracked(c as () => void);
};

/** A queued effect's turn (a disposed one is unmarked): unless already up to date, it runs. */
const runPending = (e: Node): void => {
  if (e.q === true) {
    e.q = false;
    if (process.env.NODE_ENV !== "production") checkPass();
    if (changed(e)) run(e);
  }
};

/**
 * Stores a changed value (===). At rest runs the effects it reaches before returning, then
 * rethrows one of their errors if any; inside a batch or pass, the outermost one's end runs them.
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

/**
 * set's tail for a source with links: marks what they reach, and at rest runs the marked effects.
 * At rest, a sole dependent effect runs at once.
 */
const notify = (s: Node, value: unknown): void => {
  const l = s.n!;
  // A run in progress that read it reads it again through the slow path
  s.o = -1;
  if (held === false) {
    if (l.n === undefined && l.T.e === true) {
      if (l.v !== value || changed(l.T)) flush(l.T);
    } else {
      mark(l);
      flush();
    }
    // Its sole dependent already marked (a batch's further writes to one computed's sources)
  } else if (l.n !== undefined || l.T.q === false) mark(l);
};

const leave = (wasHeld: boolean): void => {
  held = wasHeld;
  if (wasHeld === false && queue.length !== 0) flush();
};

/** Defers effects to the end of the outermost batch (or pass). */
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
 * One pass: runs `runner` if given, then the queue, newest first. A throw does not stop it: every
 * entry runs, then one error reaches the caller.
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
 * Notifies what reads a signal whose value was mutated in place (`s.v.push(1); trigger(s)`): each
 * reader's record is voided, so it runs or re-evaluates.
 */
export const trigger: <T>(signal: AnySignal<T>) => void = ((s: Node): void => {
  if (process.env.NODE_ENV !== "production") checkNode(s, "trigger");
  for (let l = s.n; l !== undefined; l = l.n) l.v = queue;
  if (s.n !== undefined) notify(s, queue);
}) as never;

/**
 * Stops an effect or subscription, or unlinks a computed from its dependencies (it keeps its
 * value).
 */
export const dispose: (handle: Effect | Computed<unknown>) => void = ((n: Node): void => {
  if (process.env.NODE_ENV !== "production") checkHandle(n);
  unlinkDeps(n.d);
  n.d = n.f = undefined;
  // Unmarked: a get of a disposed computed does not evaluate, a queued effect does not run
  n.q = false;
  // Resets an effect's cursor too, so its run's end finds what it reads after this. (A store to
  // `e` instead costs JSC's set: bun write1 ×1.2.)
  if (n.e) cleanup(n);
}) as never;

/**
 * For each accepted request, calls `run` at most once, later, outside every batch, pass and
 * computed: `queueMicrotask`, `requestAnimationFrame`, `setTimeout`, or a queue drained from one of
 * those. Calling back before returning is unsupported (dev checks catch it). Submission must not
 * throw or do reactive work. Return values and callback arguments are ignored.
 */
export type Scheduler = (run: () => void) => unknown;

/**
 * Runs `fn` now, as `effect` does. After that, a change to a value it read asks `schedule`
 * (default `queueMicrotask`) to run it later instead: changes made before then coalesce, and it
 * runs then only if a value it read still differs (a change undone in between runs nothing). Its
 * cleanup stays until that run or its disposal. In the pass that runs it, it is an effect: a
 * write that reaches it there runs it again in that pass, and its own writes do not.
 */
export const scheduledEffect = (
  // oxlint-disable-next-line typescript/no-invalid-void-type
  fn: () => void | (() => void),
  schedule: Scheduler = queueMicrotask,
): Effect => {
  // 0: idle, 1: asked, 2: live (its first run, and the pass its callback starts)
  let state = 2;
  let cleanupFn: unknown;
  // What the node holds as its cleanup: a check's run calls it first, so it keeps fn's
  const gate = (): void => {
    if (state === 2 || e.f === undefined) {
      const c = cleanupFn;
      cleanupFn = undefined;
      if (typeof c === "function") (c as () => void)();
    }
  };
  const commit = (): void => {
    if (process.env.NODE_ENV !== "production") checkCallback();
    // Disposed: dispose dropped its dependencies, so nothing differs
    if (state === 1) {
      state = 0;
      if (changed(e)) {
        state = 2;
        try {
          flush(e);
        } finally {
          state = 0;
        }
      }
    }
  };
  const e = node((): unknown => {
    if (state === 2) cleanupFn = fn();
    else {
      // A check: fn does not run. The cursor at its last link keeps every dependency, with the
      // values its last live run read, so the callback runs it only if one still differs
      let l = e.d;
      if (l !== undefined) {
        while (l.d !== undefined) l = l.d;
        e.v = l;
      }
      // Asked only once the call returns: one that throws leaves the next change to ask again
      if (state === 0) {
        if (process.env.NODE_ENV === "production") schedule(commit);
        else checkedSchedule(schedule, commit);
        state = 1;
      }
    }
    return gate;
  }, true);
  init(e);
  state = 0;
  return e as unknown as Effect;
};

/**
 * Calls `fn(value)` now, as `sub` does. After that, a change to `source` asks `schedule` (default
 * `queueMicrotask`) to call it later instead: changes made before then coalesce into one call with
 * the latest value, and none if the value is back to the one `fn` last got (unless a trigger voided
 * it, or a computed source threw since). In the pass that calls it, it is a subscription: a write
 * to `source` in `fn` calls `fn` again after it returns. A computed source's error reaches the
 * callback's caller.
 */
export const scheduledSub = <T>(
  source: ReadonlySignal<T> | Computed<T>,
  fn: (value: T) => void,
  schedule: Scheduler = queueMicrotask,
): Effect => {
  if (process.env.NODE_ENV !== "production") checkNode(source, "scheduledSub", true);
  // 0: idle, 1: asked, 2: live (its first call, and the pass its callback starts)
  let state = 2;
  const commit = (): void => {
    if (process.env.NODE_ENV !== "production") checkCallback();
    // No asked test: an extra callback finds nothing changed. Disposed: no link, nothing differs
    state = 0;
    if (changed(h)) {
      state = 2;
      // A subscription for this pass
      h.o = -2;
      try {
        flush(h);
      } finally {
        h.o = -1;
        state = 0;
      }
    }
  };
  const h = sub(source, (value) => {
    if (state === 2) fn(value);
    else {
      // A check, an effect's run (`o` = -1): it leaves its link's record as it is (what fn last
      // got, or a trigger's void), and its cursor keeps the link (what a source's throw linked
      // goes: the callback finds that source changed, and links it again)
      h.v = h.d;
      if (state === 0) {
        if (process.env.NODE_ENV === "production") schedule(commit);
        else checkedSchedule(schedule, commit);
        state = 1;
      }
    }
  }) as unknown as Node;
  h.o = -1;
  state = 0;
  return h as unknown as Effect;
};

// ── Dev Builds ───────────────────────────────────────────────────────────────

/** Dev only: a signal, or (readable) a computed; not an effect. (A lite signal has a `q` too.) */
const checkNode = (s: unknown, op: string, readable?: boolean): void => {
  if (
    typeof s !== "object"
    || s === null
    || !("e" in s)
    || (s as Node).e
    || (readable !== true && computeds.has(s as Node))
  ) {
    report(
      "critical",
      `${op} of ${valueName(s)}, not a stage1/semilite ${readable === true ? "signal or computed" : "signal"}`,
    );
  }
};

/** Dev only: what computed(), effect() and sub() return. */
const checkHandle = (x: unknown): void => {
  if (!computeds.has(x as Node) && (x as Partial<Node> | null | undefined)?.e !== true) {
    report(
      "critical",
      `dispose of ${valueName(x)}, not a stage1/semilite effect, sub, or computed`,
    );
  }
};

/** Dev only: a scheduler's callback (a scheduled effect's or subscription's) must come at rest. */
const checkCallback = (): void => {
  if (held || tracker !== undefined) {
    report("critical", "a scheduler called back inside a batch, run, or computed");
  }
};

/** Dev only: effect runs in the current pass, to bound endless write loops. */
let attempts = 0;

/** Dev only: inside the pass's try so an over-limit pass drains before throwing. */
const checkPass = (): void => {
  checkCycle(++attempts, "cycle: a pass ran effects a million times");
};

/**
 * Dev only: what computed() made (a signal has the same shape; an effect's or subscription's `e` is
 * true). A set of every effect would keep the capacity a million past subscriptions grew.
 */
const computeds = new WeakSet<Node>();

/** Dev only: computeds whose getter is running. */
const evaluating = new Set<Node>();
