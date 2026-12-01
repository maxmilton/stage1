// The lite tier's signals: subs only (no graph, no owners). A write made while a callback runs is
// queued and delivered after that callback returns, as the full tier's subs do: no write calls a
// sub back inside a callback (I1), and a finite, converging cascade uses no recursive delivery.
//
// Public contract and tier profiles: ../../docs/signal-semantics.md.
// Design rationale, testing policy and known limitations: ../../docs/signal-design.md.
// The I-numbers below describe this implementation; they do not constrain other representations.
//
// Every sub records the value it was last called with, and a delivery is one compare of that record
// with its signal's current value. A signal holds its first sub itself (callback `g`, record `c`),
// so a one-sub signal allocates nothing more and is that sub's handle. Later subs are nodes, doubly
// linked after the signal, newest first.
//
// A write at rest starts a pass (`flush`): it walks the signal, calling the first sub, then the
// nodes, each when its record differs, storing the value before the call; then it pops the queue,
// newest entry first, and walks each popped signal the same way, until the queue is empty. While
// `held` is set (a pass is calling back, a batch is open, or a first call is held), a write only
// pushes its signal, once per write. A batch only holds the pass: its outermost end starts one on
// its newest entry. `sub` holds its first call like a batch: the writes it makes, to its own signal
// too, are delivered after it returns (at rest, before `sub` returns; inside a callback or batch,
// by the pass or batch end that holds it).
//
// Errors: each callback runs in its own `try`; a pass keeps the last error caught and rethrows it
// once the queue is empty. `sub` disposes its sub whenever it throws: when the first call threw
// (before the pass that delivers that call's writes, so it is never called again), and when that
// pass threw (the caller gets no handle).
//
// Dev checks sit behind `process.env.NODE_ENV !== "production"`: a production build (which must
// define it, e.g. `define: { "process.env.NODE_ENV": '"production"' }` in Bun.build) drops them
// whole, so they cost no bytes there after terser or swc (Bun's minifier alone leaves 4 B in a
// bundle with `batch`: a declaration split in two).
//
// Implementation invariants, at the phases described (native stack exhaustion excluded):
// - I1 Held: at a completed delivery boundary `held` and `dirty` are false and the queue is empty
//   (after native stack exhaustion, see I6). A pass sets `held` for each call, clears it afterwards,
//   and runs no user code between calls; every callback runs with `held` set (in a pass, or a first
//   call `sub` holds). So
//   no write starts a pass inside a callback: no callback is re-entered by a write, and no pass
//   runs inside another.
// - I2 Dirty: `dirty` is false only if the queue is empty and the running pass has caught nothing:
//   every push and every caught error sets it, and only a pass that found the queue empty clears
//   it. So a non-empty queue implies `dirty` (the ends of a batch and of a failed first call test
//   the length alone).
// - I3 Records: a walk re-reads the value per sub, so it never delivers a stale one, and a signal
//   pushed again or restored before its turn reaches only the subs whose record differs from its
//   value: none, but a sub created after an earlier write, which recorded the intermediate value.
//   So a sub whose call writes its own signal is called again after it returns, once the pass
//   reaches that entry. A `trigger` sets every record of its signal to `queue`: no signal holds it
//   (unless a RangeError cut a trigger short), so each of its subs differs.
// - I4 Slot: `g` is undefined until the first sub, then that sub's callback, `noop` once it is
//   disposed; it never returns to undefined (a disposed slot is never reused, so disposing the
//   signal handle again stays a no-op). So `g === undefined` implies no nodes, `h.g === fn` tells
//   whether the sub `sub(s, fn)` returned as `h` is live (for `fn` other than `noop`), and a
//   queued signal has a `g`.
// - I5 Nodes are prepended, so a walk never reaches one created after the walk started its nodes. A
//   disposed node has callback `noop` and keeps its next pointer, so a walk standing on it, or
//   reaching it through another disposed node, goes on to the nodes that followed it. Its `p` is
//   cleared: nothing reads it again, and a held handle then reaches no disposed sub made after it
//   (live ones stay reachable through the older node it keeps, as from the signal). Signals have
//   no `p` (reading it gives undefined) and disposed nodes have it undefined, so `p` tells a linked
//   node, which dispose unlinks, from everything else.
// - I6 Stack overflow: a pass sets `held` only around each call (set before its `try`, cleared
//   after it, with no call or loop in between but the callback's), because V8 can throw RangeError
//   at a loop's back-edge or OSR entry, outside every `try` (a `finally` in that loop's frame does
//   not run either): `held` is false at those points, so such a throw only ends the pass early,
//   and later writes still start passes. A batch and a held first call clear or restore `held` in
//   a `finally` of their own loop-free frame before any other call.
// - I7 Scheduled subs (`scheduledSub`): a sub whose callback calls fn in its first call, the pass
//   that delivers that call's writes, and the pass its scheduler's callback starts (live); any
//   other call only asks the scheduler once. Its record works as every sub's (stored before each
//   call), so it holds the signal's value at rest. Unless disposed (`noop`), the scheduler's
//   callback starts a pass on a head of the sub's own, whose record is the value fn last got and
//   whose value the signal's: it calls this sub alone, only if the value differs (so a change
//   undone calls nothing), in O(1) however many subs the signal has. A call that gets the value of
//   the call before it can only follow a trigger (I3: the record was that value, which the walk
//   calls past only once voided), so the delivered value becomes `queue`. The converse does not
//   hold: a trigger that shares a batch or callback with a set can go unnoticed (the FIXME in
//   `scheduledSub`).
//
// Execution choices (FREEDOM-01; what this core does, not promises):
// - Sibling order: the first sub, then the nodes newest first; across signals, the newest queue
//   entry first. Several errors in one pass: the last one caught reaches the caller (a batch end's
//   replaces its body's; a pass's after a failed first call replaces that call's).
// - A source walk finishes its pending siblings before newly queued sources. Applications must
//   not depend on that interleaving, exact NaN notification counts, or callbacks' `this`.
//
// Unsupported use and runtime limits:
// - Endless write loops hang in production, a sub writing NaN to its own signal included
//   (`set(s, Number(v))`: NaN never equals its record). Dev builds throw from each callback after a
//   pass's millionth call, so the pass drains and rethrows; the subs it skipped keep their old
//   records (a later write of the same value does not reach them), and a legitimate pass of more
//   than a million calls throws too.
// - After native stack exhaustion a write may go undelivered: its pass or batch end could not
//   start, its walk was cut short, or an overflow at the pass's entry lost the entry popped for it
//   (those subs lag until their signal's next write). Entries left queued ride with the next pass
//   (they left `dirty` set), which also clears a `dirty` left set on an empty queue. A trigger it
//   cuts short can leave `queue` as the signal's value, its own lost: `set` one before using the
//   signal again. An application-thrown RangeError is an ordinary callback exception.
// - A scheduler that calls back inside a callback or batch (before returning, say) starts a pass
//   inside another, against I1: dev builds throw. A request's callback must not be called twice,
//   even after another request has been made; callback identity may be reused.
//
// Delivery details and implementation limitations:
// - A trigger, then a set back to the value a sub was last called with, before it is called (in a
//   batch or a callback) still calls it: an extra call, never a missed one (a scheduled sub can
//   miss one: I7). That scheduled-trigger gap is a known limitation, not shared full/lite behavior:
//   ../../docs/signal-design.md#known-limitations-and-proposed-changes.
//   A sub that triggers its own signal on every call is an endless write loop.
// - Queue growth: one entry per write made while `held` that changes a signal with a sub (a
//   batch's writes, a callback's), so a batch of n such writes holds n entries until its end; the
//   queue keeps its peak capacity. This storage policy is not an API requirement.
//
// Values compare with === (NaN counts as changed; dev builds warn once per signal of NaN set over
// NaN). Property names are short because minifiers keep them; `v, s, g` sit at the same offsets in
// signals and nodes.
//
// `=== undefined` and `=== false` / `=== true` tests are deliberate: V8 compiles a strict compare
// with undefined or a boolean to one pointer compare, where a truthiness test on a module `var`
// (bundlers turn module `let`/`const` into `var`) is a full ToBoolean, off the write path too
// (measured: truthy tests in `sub` cost V8 sub_dispose_churn 4–11%, in batch's end batch_s1 8%).
// A length tests truthy at no measured cost (batch's end). Chained assignments are deliberate
// (bytes); callbacks are typed Function.
// oxlint-disable id-length no-use-before-define no-multi-assign no-param-reassign max-depth
// oxlint-disable typescript/no-non-null-assertion node/no-process-env
// oxlint-disable typescript/no-unnecessary-boolean-literal-compare oxclippy/bool-comparison
// oxlint-disable unicorn/explicit-length-check
// oxlint-disable typescript/no-unsafe-function-type typescript/no-unsafe-call typescript/ban-types

import { checkCycle, checkNaN, report, valueName } from "../dev.ts";
// A disposed sub's callback: list apps ship it already
import { noop } from "../utils.ts";

declare const brand: unique symbol;
export interface Signal<T> {
  /** The current value. Write with `set`. */
  readonly v: T;
  readonly [brand]: "signal";
}
/** A sub's handle: what `sub` returns, for `dispose`. */
export interface Effect {
  readonly [brand]: "effect";
}

/** A signal, and the slot of its first sub. */
interface Head {
  /** The current value. */
  v: unknown;
  /** The newest node. */
  s: Node | undefined;
  /** The first sub's callback: undefined until it exists, `noop` once disposed (I4). */
  g: Function | undefined;
  /** The value of the first sub's last call (stored before the call). */
  c: unknown;
  /** Never set. */
  p?: undefined;
}

/** A sub after the first. */
interface Node {
  /** The value of its last call (stored before the call). */
  v: unknown;
  /** The next (older) node. A disposed node keeps it. */
  s: Node | undefined;
  /** The callback; `noop` once disposed. */
  g: Function;
  /** The previous (newer) node, or the signal; undefined once disposed. */
  p: Head | Node | undefined;
}

/** True while a pass calls back, a batch is open or a first call is held: writes then queue (I1). */
let held = false;
/**
 * Signals with subs written while `held`, once per write; the pass pops them. Also the pass's
 * "nothing thrown" value (private, so no user code can throw it) and a trigger's record (I3).
 */
const queue: Head[] = [];
/**
 * Set by every queued write and every error a pass catches; cleared when a pass ends (I2). False:
 * the queue is empty and the running pass has caught nothing.
 */
let dirty = false;

// The exports are typed by annotation, so their bodies take signals and nodes with no local alias

export const signal: <T>(value: T) => Signal<T> = (value: unknown) =>
  ({ v: value, s: undefined, g: undefined, c: undefined }) as never;

/** Reads a signal; same as `.v`. */
export const get: <T>(signal: Signal<T>) => T = ((s: Head): unknown => {
  if (process.env.NODE_ENV !== "production") checkSignal(s, "get");
  return s.v;
}) as never;

/**
 * Stores `value` when it differs (===) from the signal's value. At rest it then calls the signal's
 * subs, and those of the signals their calls write, before returning, and rethrows one of their
 * errors; inside a callback or batch it queues the signal until that callback returns or the
 * outermost batch ends.
 */
export const set: <T>(signal: Signal<T>, value: NoInfer<T>) => void = ((
  s: Head,
  value: unknown,
): void => {
  if (process.env.NODE_ENV !== "production") {
    checkSignal(s, "set");
    checkNaN(s, value);
  }
  if (s.v !== value) {
    s.v = value;
    if (s.g !== undefined) {
      if (held === false) flush(s);
      else {
        queue.push(s);
        dirty = true;
      }
    }
  }
}) as never;

/**
 * Calls `fn` with the signal's value now and after each change, until disposed. Writes the first
 * call makes are delivered after it returns (a write to the signal calls `fn` again): at rest
 * before `sub` returns; inside a callback or batch when that callback returns or the outermost
 * batch ends. If the first call throws, the sub is disposed before those writes are delivered and
 * the error rethrown; at rest, if their delivery throws, the sub is disposed too (inside a
 * callback or batch, the write or batch end delivering them rethrows it, and the sub stays).
 */
export const sub: <T>(signal: Signal<T>, fn: (value: T) => void) => Effect = ((
  s: Head,
  fn: Function,
): Head | Node => {
  if (process.env.NODE_ENV !== "production") checkSignal(s, "sub");
  // A free slot means no nodes, so `next` is undefined then
  const next = s.s;
  const x: Head | Node =
    s.g === undefined ? ((s.g = fn), (s.c = s.v), s) : (s.s = { v: s.v, s: next, g: fn, p: s });
  if (next !== undefined) next.p = x as Node;
  // Inside a callback or batch (`held` set: callbacks restore it in their own frames) the holder
  // delivers the first call's writes, and the catch only disposes and rethrows. At rest the call is
  // held like a batch; the finally clears `held` before any other call (I6: an overflow at `fn`'s
  // entry is inside the inner `try`, and the calls the catch makes run with `held` clear), the sub
  // is disposed before the pass that delivers the first call's writes, and a throw from that pass
  // disposes it too (the catch then finds the queue drained, unless an overflow cut that pass
  // short: it drains the rest). One catch and no saved flag: no value lives across the call (V8:
  // sub_first). The catch is cold, so it tests the length alone (I2)
  try {
    if (held === true) fn(s.v);
    else {
      held = true;
      try {
        fn(s.v);
      } finally {
        held = false;
      }
      if (dirty === true && queue.length !== 0) flush(queue.pop()!);
    }
  } catch (error) {
    dispose(x as never);
    if (held === false && queue.length) flush(queue.pop()!);
    throw error;
  }
  return x;
}) as never;

/** Stops a sub. Idempotent: a disposed node has no `p`, so disposing again only stores `noop`. */
export const dispose: (handle: Effect) => void = ((x: Node): void => {
  if (process.env.NODE_ENV !== "production") checkHandle(x);
  x.g = noop;
  if (x.p !== undefined) {
    const next = (x.p.s = x.s);
    if (next !== undefined) next.p = x.p;
    x.p = undefined;
  }
}) as never;

/**
 * Defers notifications to the end of the outermost batch (inside a callback, until that callback
 * returns).
 */
export const batch = <T>(fn: () => T): T => {
  const was = held;
  held = true;
  try {
    return fn();
  } finally {
    held = was;
    // The end's error replaces the body's (unspecified which wins)
    // Tests the length alone: a batch has nearly always queued (a non-empty queue is dirty: I2)
    if (was === false && queue.length) flush(queue.pop()!);
  }
};

/**
 * Dev builds only: throws unless `s` is a signal of this tier, told by its shape: `signal` makes
 * every signal with a `c` field, and nothing else has one (a later sub's node, a stage1 node). A
 * signal of another copy of this module passes (a shape check cannot tell copies apart).
 */
const checkSignal = (s: unknown, op: string): void => {
  if (typeof s !== "object" || s === null || !("c" in s)) {
    report(
      "critical",
      `${op} of ${valueName(s)}, not a stage1/lite signal (a stage1 signal or computed is not one, nor is a later sub's handle)`,
    );
  }
};

/**
 * Dev builds only, `dispose`: throws unless `x` is a sub's handle: a signal that holds a sub (or
 * held one: idempotent), or a later sub's node (a `p` field, which a stage1 node, with its `f`,
 * also has).
 */
const checkHandle = (x: unknown): void => {
  if (typeof x === "object" && x !== null && "c" in x) {
    if ((x as Head).g === undefined) report("critical", "dispose of a signal that has no sub");
  } else if (typeof x !== "object" || x === null || !("p" in x) || "f" in x) {
    report(
      "critical",
      `dispose of ${valueName(x)}, not a stage1/lite sub's handle (a stage1 effect, sub, or scope is not one)`,
    );
  }
};

/** Dev builds only: calls the running pass made (an endless write loop throws: `checkPass`). */
let calls = 0;
/** Dev builds only: inside a callback's `try`, so the pass drains (each call left throws too). */
const checkPass = (): void => {
  checkCycle(++calls, "cycle: a pass called subs a million times");
};

// A pass: walks `s`, then, while `dirty` (anything queued or caught), pops and walks until the
// queue is empty (newest first); rethrows the last error after. A walk calls the first sub, then
// every node, each when its record differs from the signal's value; two steps, so each sees one
// shape. `held` is set only around each call (I6). One walk serves the write and the drain (one
// loop: smaller, and what JSC inlines); one `dirty` test sits on the at-rest path.
const flush = (s: Head): void => {
  let error: unknown = queue;
  if (process.env.NODE_ENV !== "production") calls = 0;
  for (;;) {
    if (s.c !== s.v) {
      held = true;
      try {
        if (process.env.NODE_ENV !== "production") checkPass();
        s.g!((s.c = s.v));
      } catch (error_) {
        error = error_;
        dirty = true;
      }
      held = false;
    }
    for (let x = s.s; x !== undefined; x = x.s) {
      if (x.v !== s.v) {
        held = true;
        try {
          if (process.env.NODE_ENV !== "production") checkPass();
          x.g((x.v = s.v));
        } catch (error_) {
          error = error_;
          dirty = true;
        }
        held = false;
      }
    }
    if (dirty === false) return;
    // Test the length first: a never-pushed array pops slowly on JSC (exit churn)
    if (queue.length === 0) break;
    s = queue.pop()!;
  }
  dirty = false;
  if (error !== queue) throw error;
};

// After the core and before scheduledSub: Bun's minifier merges adjacent top-level consts into one
// `var`, which a dead one between live ones splits (+4 B after Bun alone). So an app that uses
// neither, or trigger alone, pays nothing; one that uses scheduledSub but not trigger pays the 4 B

/**
 * Calls the subs of a signal whose value was changed in place (`s.v.push(1); trigger(s)`), as a
 * `set` of a value no sub was called with would. A list needs a new array instead.
 *
 * NOTE: It is recommended to use the documented "tick" recipe, as it is both faster and smaller
 * than this function. This is provided for convenience and simplicity.
 */
export const trigger: <T>(signal: Signal<T>) => void = ((s: Head): void => {
  // Before any write: the records must keep the values their subs were called with
  if (process.env.NODE_ENV !== "production") checkSignal(s, "trigger");
  const value = s.v;
  // No signal holds `queue`: every record now differs from the value, and `v` from it for `set`. A
  // signal's `v` sits where a node's record does, so one walk from the signal voids both
  s.c = queue;
  for (let x: Head | Node | undefined = s; x !== undefined; x = x.s) x.v = queue;
  set(s as never, value);
}) as never;

/**
 * For each accepted request, calls `run` at most once, later, outside every callback and batch:
 * `queueMicrotask`, `requestAnimationFrame`, `setTimeout`, or a queue drained from one of those.
 * Calling back before returning or repeating an old request is unsupported (dev checks catch
 * calls during reactive execution). Callback identity may be reused across requests.
 * Submission must perform no reactive work. A failed request must throw before retaining the
 * callback. Return values and callback arguments are ignored. See ../../docs/signal-semantics.md.
 */
export type Scheduler = (run: () => void) => unknown;

/**
 * Calls `fn(value)` now, as `sub` does. After that, a change asks `schedule` (default
 * `queueMicrotask`) to call it later instead: changes made before then coalesce into one call with
 * the latest value, and none if the value is back to the one `fn` last got (a trigger still calls
 * it, unless the same batch or callback also sets the signal). That call runs in a pass, as a
 * sub's: writes `fn` makes are delivered after it returns, and one to the signal calls `fn` again
 * then. Disposing it drops a pending call. Coalescing pending changes does not promise at most
 * one live call per scheduler callback or animation frame.
 */
export const scheduledSub: <T>(
  signal: Signal<T>,
  fn: (value: T) => void,
  schedule?: Scheduler,
) => Effect = ((s: Head, fn: Function, schedule: Scheduler = queueMicrotask): Head | Node => {
  if (process.env.NODE_ENV !== "production") checkSignal(s, "scheduledSub");
  // The value fn last got (`queue` after a trigger), and the value of the call before
  let last: unknown;
  let seen: unknown;
  // 0: idle, 1: pending, 2: live (I7)
  let state = 2;
  const call = (value: unknown): void => {
    if (state === 2) fn((last = seen = value));
    else {
      // FIXME: A trigger goes unnoticed when the same batch or callback also sets the signal (one
      // call delivers both, so the value differs from `seen`). If the value then ends at the object
      // fn last got, fn is not called and its view is stale (stage1's scheduledSub calls it). Two
      // ways there, with A the object fn last got:
      //   batch(() => { A.n = 1; trigger(s); set(s, B); }); set(s, A);
      //   set(s, B); batch(() => { set(s, A); A.n = 1; trigger(s); });
      // A later trigger repairs it; a tick never meets it
      if (value === seen) last = queue;
      seen = value;
      // After the call: one that throws leaves the next change to ask again
      if (state === 0) {
        schedule(commit);
        state = 1;
      }
    }
  };
  // A head of its own, so the call is a pass of one sub (O(1): a walk of `s` would visit every sub
  // of it per call). Its record is the value fn last got, its value the signal's: the pass calls
  // only when they differ. The sub's own record already holds the value (every pass of `s` stores
  // it), so a write fn makes to the signal calls fn again
  // From `signal`, so `flush` sees one shape; its value is stored before each pass
  const p: Head = signal(queue) as never;
  p.g = call;
  // No pending test: an extra call finds the record equal to the value, or calls fn early
  const commit = (): void => {
    if (process.env.NODE_ENV !== "production" && held === true) {
      report("critical", "a scheduler called back inside a callback or batch");
    }
    // Read only here, after `sub` returned. Disposed (`noop`): the pending call is dropped
    if (h.g === call) {
      p.c = last;
      p.v = s.v;
      state = 2;
      try {
        flush(p);
      } finally {
        state = 0;
      }
    }
  };
  const h: Head | Node = sub(s as never, call as never) as never;
  state = 0;
  return h;
}) as never;
