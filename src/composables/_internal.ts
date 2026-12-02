// What counts as a load, for task and abortable: a promise, or anything else with a `then` that is
// a function; undefined means a plain value, which needs no global Promise (so the `then` is looked
// at before it). Pinned by test/unit/async-outcome.test.ts.
// - A promise keeps its own reaction schedule: no tick is added.
// - The `then` of a thenable that is no instance of Promise (another realm's promise is none) is
//   read once (a getter may give it only once), bound with no `bind` of its own, and called by
//   Promise.resolve in a job. Nothing else of it is read: what else it has may throw.
// - The `then` of an instance that Promise.resolve does not pass through (a subclass's, or one with
//   a constructor of its own) is read twice, here and there: its getter has to give it each time.
//   With handlers every outcome is asynchronous, so it is read there alone, once.
// - A `then` that is no function makes a promise a plain value. With handlers that is so only of an
//   instance that Promise.resolve does not pass through, as in an `await`.

export const loadPromise = <T>(value: unknown): Promise<T> | undefined => {
  // oxlint-disable-next-line typescript/unbound-method -- bind it to the original receiver below
  const then = (value as PromiseLike<T> | undefined)?.then;
  if (typeof then !== "function") return undefined;
  if (!(value instanceof Promise)) {
    // oxlint-disable-next-line no-param-reassign unicorn/no-thenable -- called in a job
    value = { then: Function.prototype.bind.call(then, value) as typeof then };
  }
  return Promise.resolve(value as PromiseLike<T>);
};
