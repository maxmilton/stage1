// For task and abortable without handlers, returning undefined tells the caller to use
// the result as a plain value. Check for a callable `then` first so plain values need
// no global Promise. Even a native promise with a non-callable `then` counts as a value.
// - Promise.resolve passes an ordinary native promise through without adding a job.
//   Callers use the intrinsic reaction method even if the promise has its own `then`.
// - For thenables outside this realm's Promise class, preserve the receiver and read
//   `then` only once. Promise.resolve invokes the bound function in a job.
// - A Promise instance that Promise.resolve wraps (e.g. a subclass) may expose its `then`
//   getter twice.
// With handlers, abortable uses Promise.resolve directly. A native promise that passes
// through it delivers its outcome even with a non-callable `then`.
// See test/unit/async-outcome.test.ts.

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
