// Normalizes a thenable result from task or abortable to a promise. Undefined means a plain value,
// which needs no global Promise (so `then` is looked at before it). Pinned by
// test/unit/async-outcome.test.ts.
// - A promise keeps its own reaction schedule: no tick is added.
// - The `then` of a thenable that is no instance of Promise (another realm's promise is none) is
//   read once (a getter may give it only once), bound with no `bind` of its own, and called by
//   Promise.resolve in a job. Nothing else of it is read: what else it has may throw.
// - The `then` of an instance that Promise.resolve does not pass through (a subclass's, or one with
//   a constructor of its own) is read twice, here and there: its getter has to give it each time.
//   With handlers every outcome is asynchronous, so it is read there alone, once.
// - A `then` that is no function makes a promise a plain value. With handlers that is so only of an
//   instance that Promise.resolve does not pass through, as in an `await`.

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
