// Tie a load to the current owner. An effect (including a task) ends its run on disposal
// or just before its next execution. A scheduled rerun can happen well after the write.
//
//   const user = task(() => abortable((abort) => fetchUser(get(id), abort)));
//   effect(() => {
//     abortable((abort) => fetchUser(get(id), abort), show, showError);
//   });
//
// Delivery
// - `fn` runs immediately. Its synchronous reads inherit the caller's tracking context.
// - Without handlers, return the result directly from a task. Plain values and throws
//   pass through synchronously. For a thenable, the load's promise reaction settles the
//   returned promise. If teardown runs first, even after the load settles, the returned
//   promise stays pending forever. The task checks again before publishing.
// - Elsewhere pass both handlers. Even a plain value or synchronous throw reaches its
//   handler in a promise job, without an owner. Teardown before delivery suppresses both
//   handlers. Chaining your own `then` leaves a gap between the check and your code.
//   A handler that throws rejects the reaction promise and can cause an unhandled rejection.
// - After ordinary delivery, teardown no longer aborts the signal. A listener registered
//   with that signal can outlive the owner. Use `defer(listen(…))` to end it with the run.
//   A synchronous throw may leave work in flight, so teardown still aborts that controller
//   even if the error handler already ran.
//
// Lifetime
// - Call before awaiting, while there is an owner. Wrap a sequence in one `abortable`,
//   pass its signal to each step and check `abort.aborted` between steps. If you await
//   an inner `abortable` and teardown leaves its promise pending, the outer function
//   never resumes, even to run its `finally`.
// - A subscription keeps its resources across callbacks. For latest-only delivery, dispose
//   the previous call's scope and start a new one. For a list row, dispose it in `drop`.
//   Event handlers using `within(parent, …)` share a lifetime. Calls can overlap and each
//   registers cleanup. See examples/sign-up/latest.ts for replacement on each event.
// - Give shared work a shared owner (e.g. `leaseScope`). Use a separate lifetime for saves
//   that should survive a change of inputs.
//
// Implementation
// - Register teardown before constructing the controller or calling `fn`. The constructor
//   can fail and the load can dispose its own owner.
// - V8 can share closure captures across a call. Keep handlers and controllers in clearable
//   slots. Capturing `fn`, a handler or the promise directly can retain the whole run.
// - Use the intrinsic `then` so a patched method cannot deliver synchronously or twice.
//   See ./_internal.ts, test/unit/abortable.test.ts and test/e2e/retention.spec.ts.

// oxlint-disable node/no-process-env no-use-before-define promise/avoid-new

import { report, taskRunners } from "../dev.ts";
import { defer, owner } from "../signal.ts";
import { loadPromise } from "./_internal.ts";
import type { Idle } from "./task.ts";

type Handler = (outcome: never) => void;

/**
 * Calls `fn` with an AbortSignal. If the owner ends before delivery, the signal aborts
 * and neither handler runs. The load must honor the signal to stop its work.
 * Without handlers, return the result from a task. A dropped promise stays pending.
 */
export const abortable: {
  <T>(fn: (abort: AbortSignal) => T | Idle | PromiseLike<T | Idle>): T | Idle | Promise<T | Idle>;
  <T>(
    fn: (abort: AbortSignal) => T | PromiseLike<T>,
    ok: (value: NoInfer<T>) => void,
    err: (error: unknown) => void,
  ): void;
} = (fn: (abort: AbortSignal) => unknown, ...callbacks: [] | [Handler, Handler]): unknown => {
  const ok = callbacks[0];
  if (process.env.NODE_ENV !== "production") checkOwner(ok);
  // Clear these shared slots so a retained promise can release the callbacks and controller.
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
      // Detach before aborting. Abort listeners can run synchronously.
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
  // Without handlers, the executor below stores resolve and reject before this reaction runs.
  // oxlint-disable-next-line promise/spec-only -- use the intrinsic reaction method
  void Promise.prototype.then.call(promise, land(0), land(1));
  return ok
    ? undefined
    : new Promise((...settlers) => {
        // If the load already ended its owner, leave the promise pending.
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
