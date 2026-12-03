// reloadable: a function with its own `reload`, which invalidates its tracked callers.
//
//   const load = reloadable(() => fetchUser(get(id)));
//   const user = task(load); // or an effect, or a computed
//   button.onclick = load.reload;
//
// - In a task a reload is a run like any other: the latest wins, an `abortable` load in flight is
//   aborted, and the value is kept while it loads. An idle task (`IDLE`) asks `fn` again.
// - Reload invalidates every tracked caller: make one per task to reload one task.
// - It owns nothing and needs no owner: make it where `reload` is needed, outside the task's scope
//   too. With no subscribers to its tick, `reload` runs nothing; in a batch, two are one.
//   Holding only `reload` keeps its tick, not the discarded loader and its captures.
// - `reload` is a write: one made while `fn` runs does not run it again, and in a computed it
//   throws in development builds. A `transaction` does not stage it: called in one, it loads at
//   once, by the values there were. It returns nothing: what a reload gave is in the task.
// - Call it where reads are tracked (a `task`, `effect`, `scheduledEffect` or `computed` callback),
//   not inside `untracked`, a `sub` or `scheduledSub` callback, a `scope` body, or after an `await`:
//   nothing then subscribes to its tick, and `reload` runs nothing (development builds warn, if
//   it was never called otherwise). Put the `untracked` in `fn`: `reloadable(() => untracked(load))`.
// - Reloads that keep coming faster than a load takes land nothing until they stop.
//
// Why it is written so (test/unit/reloadable.test.ts): the tick is read before `fn`, which may
// throw; `reload` does not call `fn`, its tick's subscribers do; it writes a counter: `trigger` is
// more code for an app that does not use it; and it names no `this`, so that it can be a handler.

// Dev checks read process.env, and their helpers and state sit after the code that uses them:
// oxlint-disable node/no-process-env no-use-before-define

import { report } from "../dev.ts";
import { get, set, type Signal, signal } from "../signal.ts";

/** What `reloadable` returns: `fn`, and what invalidates its tracked callers. */
export interface Reloadable<out T> {
  (): T;
  readonly reload: () => void;
}

/** `fn` with a `reload`, which invalidates every effect, task, and computed that tracked its tick. */
export const reloadable = <T>(fn: () => T): Reloadable<T> => {
  const tick = signal(0);
  const run = (): T => {
    // First: an fn that throws can be reloaded too
    get(tick);
    if (process.env.NODE_ENV !== "production") checkCall(tick);
    return fn();
  };
  run.reload = reload(tick);
  return run;
};

// A separate call context: V8's closures of one call share what they keep, and a detached reload
// handler must not keep the loader or a disposed subscriber alive (test/e2e/retention.spec.ts).
const reload =
  (tick: Signal<number>): (() => void) =>
  (): void => {
    if (process.env.NODE_ENV !== "production") checkReload(tick);
    set(tick, tick.v + 1);
  };

// ── Dev Builds ───────────────────────────────────────────────────────────────

/** Dev builds only: the ticks of what was called, and whether any call of it was tracked. */
const calls = /* @__PURE__ */ new WeakMap<Signal<number>, boolean>();

/** Dev builds only: notes a call, which has just read its `tick`. */
const checkCall = (tick: Signal<number>): void => {
  // The signal's `s` points to its first subscriber link; a nonempty list proves a tracked read
  // oxlint-disable-next-line id-length
  const { s: firstLink } = tick as unknown as { readonly s: unknown };
  calls.set(tick, (calls.get(tick) ?? false) || firstLink !== undefined);
};

/**
 * Dev builds only: warns of a reload that runs nothing as no call of it was ever tracked; not of
 * one with no call yet, or whose subscribers have been disposed. Once, until the next call.
 */
const checkReload = (tick: Signal<number>): void => {
  if (!(calls.get(tick) ?? true)) {
    calls.delete(tick);
    report(
      "warn",
      "reload of what was only called untracked; it runs nothing (call it in a task, effect, or computed)",
    );
  }
};
