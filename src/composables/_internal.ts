// Shared by the signal cores and composables. Keep this module dependency-free.

/**
 * For `task` and `abortable` without handlers, return a promise for a thenable or
 * `undefined` for a plain value. Check `then` first so plain values need no global
 * `Promise`. Even a native promise counts as a plain value if its `then` is not callable.
 *
 * - `Promise.resolve` passes an ordinary native promise through without adding a job. Callers use the
 *   intrinsic reaction method even if the promise has its own `then`.
 * - For thenables outside this realm's `Promise` class, bind `then` to preserve the receiver and read
 *   it only once. `Promise.resolve` calls the bound function in a job.
 * - Wrapping a `Promise` instance (e.g. a subclass) can read its `then` getter twice.
 *
 * With handlers, `abortable` uses `Promise.resolve` directly. A native promise that
 * passes through it delivers its outcome even with a non-callable `then`.
 * See test/unit/async-outcome.test.ts.
 */
export const loadPromise = <T>(result: unknown): Promise<T> | undefined => {
  // oxlint-disable-next-line typescript/unbound-method -- bind it to the original receiver below
  const then = (result as PromiseLike<T> | undefined)?.then;
  if (typeof then !== "function") return undefined;
  if (!(result instanceof Promise)) {
    // oxlint-disable-next-line no-param-reassign unicorn/no-thenable -- called in a job
    result = { then: Function.prototype.bind.call(then, result) as typeof then };
  }
  return Promise.resolve(result as PromiseLike<T>);
};

/** Global error handlers run synchronously. Keep them out of teardown and compensation. */
export const reportLater = (error: unknown): void => {
  try {
    // oxlint-disable-next-line typescript/no-confusing-void-expression typescript/no-unnecessary-condition -- compact arrows, optional host API
    globalThis.queueMicrotask(() => globalThis.reportError?.(error));
  } catch {
    // Reporting is best-effort.
  }
};
