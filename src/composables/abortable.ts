// abortable: a load that belongs to the run that starts it, with an AbortSignal of its own.
//
//   const user = task(() => abortable((abort) => fetchUser(get(id), abort))); // in a task
//
//   effect(() => { // by itself, with both handlers
//     abortable((abort) => fetchUser(get(id), abort), show, showError);
//   });
//
// When the owner ends (an effect, or a task, before its next run and on disposal; a scope on
// disposal), a load that has not landed is aborted, and its outcome goes nowhere: no handler is
// called, not with an AbortError either. So the latest run wins, without a flag.
//
// - `fn` is called at once, as its caller's code: what it reads before its first `await` is an
//   input (call it `untracked` if it reads signals that are none).
// - In a task, a plain value or a throw passes through at once, as if the task's `fn` produced it
//   directly; only a promise is waited for. With handlers, every outcome comes in a job, in the turn the load's own
//   promise settles, and a handler's throw is reported, never the other handler's error.
// - The load's outcome is what `await` would give (but for odd `then`s: ./_internal.ts): one that a
//   library set on a native promise is not asked, so nothing is told inside the call, twice, or in
//   a teardown. With handlers, `IDLE` is a value like any other: it is a task's.
// - The handlers are called with no owner: make reactive things there inside `within(parent, …)`.
// - Without handlers it is for a task, which asks whether its run is current where the load lands.
//   Anywhere else pass the handlers: your own `then` comes a microtask too late for that
//   (development builds warn), and so is what is chained on the promise or raced against it.
// - One call per run, around all the steps: `abortable(async (abort) => { … })`. After an `await`
//   nothing owns a call, and nothing aborts it (development builds warn). Between steps ask
//   `abort.aborted`. A load that awaits an inner abortable stops for good when the run ends, its
//   `finally` too: give the inner loads the outer abort signal instead.
// - In a `sub` or `scheduledSub` callback or a list's `create`, use `scope` per call and dispose
//   the last call's scope (a row's in `drop`): what a subscription's call makes lives until the
//   subscription is disposed. Development builds warn of a call made straight in one; a scope
//   that is never disposed hides the same mistake.
// - From an event, inside `within(parent, …)`: calls do not end each other, and each leaves a small
//   cleanup in `parent`. A newest-wins load from events is examples/latest.ts.
// - In a `scheduledEffect` callback the run ends when the next one runs, not at the write.
// - A load that has settled, and has not landed (a microtask), is aborted. In a task, the outcome
//   lands a microtask later than the load's own promise does (with handlers: in its turn).
// - The signal is for what is in flight: it says "dropped", and is not aborted once the load has
//   landed. A listener added under it outlives the load, and its owner (`defer(listen(…))` ends
//   with the run), and a wait on its `abort` must ask `aborted` first. A promise that several
//   callers share must not run under the first one's signal: make it in what they share
//   (`leaseScope`).
// - A save is not a load: the next run and the disposal abort it. Start it where the user asks for
//   it.
// - A load that throws may have started work: its abort signal aborts at the run's end.
// - Needs AbortController (Chrome 66, Firefox 57, Safari 12.1): without it, the load fails.
//
// Why it is written so. The other ways were tried, and fail a test (test/unit/abortable.test.ts and
// async-*.test.ts, test/e2e/retention.spec.ts):
// - Handlers, not a promise to chain on: a promise's `then` comes a microtask after the end was
//   last asked, so a superseded outcome gets through (one promise with two consumers, a batching
//   loader), and a call of both handlers through `.catch` makes one's throw the other's error.
// - All that a closure here may name is `handlers`, `failedController`, and `controller`: the
//   closures of one call share what they keep (V8), so one that named `fn`, an individual handler,
//   or the promise would keep it for as long as a load that never settles, or the aborted signal,
//   is held.
//   Drop the controller too: otherwise a held promise or a live owner keeps its signal's listeners.
// - A landing gives up the right before it tells: a handler that ends the run then finds nothing to
//   abort.
// - The intrinsic `then`: one that was set on the promise may throw, call back at once (a handler
//   would run tracked, in the run), or call back in the teardown.
// - In a task a plain value and a throw go straight through: told in a job, a gate inside `fn`
//   that closes and opens again in one turn would keep the last user's value.
// - The `defer` comes first, before the controller (where there is none, the call still ends with
//   its run) and `fn` (a load that ends its own run, or throws, is aborted).
//
// Dev checks read process.env, and their helpers sit after the code that uses them; the promise and
// then(ok, err) are deliberate, and so is what they pass on (a load's own reason):
// oxlint-disable node/no-process-env no-use-before-define promise/avoid-new

import { report, taskRunners } from "../dev.ts";
import { defer, owner } from "../signal.ts";
import { loadPromise } from "./_internal.ts";
import type { Idle } from "./task.ts";

type Handler = (outcome: never) => void;

/**
 * Calls `fn` with an abort signal that aborts when the current owner ends (an effect: before it
 * runs again, too), unless the load has landed. Its outcome goes to `ok` or `err` or, without them,
 * to the task whose `fn` returns this; nowhere once the owner has ended.
 */
export const abortable: {
  <T>(fn: (abort: AbortSignal) => T | Idle | PromiseLike<T | Idle>): T | Idle | Promise<T | Idle>;
  <T>(
    fn: (abort: AbortSignal) => T | PromiseLike<T>,
    ok: (value: T) => void,
    err: (error: unknown) => void,
  ): void;
} = (fn: (abort: AbortSignal) => unknown, ...callbacks: [] | [Handler, Handler]): unknown => {
  const ok = callbacks[0];
  if (process.env.NODE_ENV !== "production") checkOwner(ok);
  // Whom to tell; undefined once the load has landed or the owner has ended. Clear this and the
  // controller slots when their rights end: a held promise then keeps nobody from the ended run.
  let handlers: (Handler | undefined)[] | undefined = callbacks;
  // Only a synchronous throw keeps the controller past the landing, until its owner ends.
  let failedController: AbortController | undefined;
  const land =
    (which: 0 | 1) =>
    (outcome: unknown): void => {
      const handler = handlers?.[which];
      // Release the handlers and ordinary controller before a handler can end the run.
      handlers = undefined;
      controller = failedController;
      handler?.(outcome as never);
    };
  let controller: AbortController | undefined;
  if (process.env.NODE_ENV === "production" || owner() !== undefined) {
    defer(() => {
      // First detach the slots: what the abort leads to finds that the call has ended.
      const current = controller;
      // oxlint-disable-next-line no-multi-assign -- release all three slots before aborting
      handlers = controller = failedController = undefined;
      current?.abort();
    });
  }
  let result: unknown;
  let promise: Promise<unknown> | undefined;
  try {
    controller = new AbortController();
    result = fn(controller.signal);
    promise = ok ? Promise.resolve(result) : loadPromise(result);
  } catch (error) {
    if (!ok) throw error;
    // Even after the landing, cleanup must abort work started before the throw
    failedController = controller;
    // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- the loader's reason
    promise = Promise.reject(error);
  }
  if (!promise) {
    // oxlint-disable-next-line no-multi-assign -- no landing or abort right survives a plain value
    handlers = controller = undefined;
    return result;
  }
  // Intrinsic reactions run in a job, so after the settlers below are there
  // oxlint-disable-next-line promise/spec-only -- use the intrinsic reaction method
  void Promise.prototype.then.call(promise, land(0), land(1));
  return ok
    ? undefined
    : new Promise((...settlers) => {
        // Unless load ended the owner: then it never settles
        if (handlers) handlers = settlers;
      });
};

/** Dev builds only: warns where a call would not end, or where its promise would outrun its end. */
const checkOwner = (ok: unknown): void => {
  // The core's flags: F.Runner (2) and F.Persistent (4) are both set on subscriptions.
  // oxlint-disable-next-line id-length
  const node = owner() as unknown as { readonly f: number } | undefined;
  if (node === undefined) {
    report(
      "warn",
      "abortable that nothing owns (after an await, or in an event handler); nothing aborts it",
    );
    // oxlint-disable-next-line no-bitwise
  } else if ((node.f & 6) === 6) {
    report(
      "warn",
      "abortable under an owner from sub; its next callback does not end this load (dispose a scope per call, or use effect)",
    );
  } else if (ok === undefined && !taskRunners.has(node)) {
    report(
      "warn",
      "abortable without handlers outside a task; a superseded outcome can get through (pass ok and err)",
    );
  }
};
