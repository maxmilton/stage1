// The same windows from the public API, as an app writes them today. observe: an effect that reads
// the dependencies and schedules fn, which runs in a `within` of the effect, so the effects fn makes are
// the effect's (disposed at its next run: the next window's first write). observeSub: a subscription that
// keeps the latest value and schedules a `within` calling fn with it.
import {
  type Computed,
  type Effect,
  effect,
  get,
  type Scheduler,
  type Signal,
  sub,
  within,
} from "stage1/src/signal.ts";

export { dispose as drop } from "stage1/src/signal.ts";
export { batch, computed, effect, get, set, signal } from "stage1/src/signal.ts";
export const meta = { tier: "stage1" } as const;

export const observe = (
  fn: () => void,
  schedule: Scheduler,
  dependencies: readonly (Signal<number> | Computed<number>)[],
): Effect => {
  let pending = false;
  const commit = (): void => {
    pending = false;
    // oxlint-disable-next-line no-use-before-define -- commit runs after effect() returns
    within(handle, fn);
  };
  // oxlint-disable-next-line oxclippy/let-and-return -- commit reads handle
  const handle = effect(() => {
    for (const dependency of dependencies) get(dependency);
    if (!pending) {
      pending = true;
      schedule(commit);
    }
  });
  return handle;
};

export const observeSub = (
  source: Signal<number>,
  fn: (value: number) => void,
  schedule: Scheduler,
): Effect => {
  let pending = false;
  let latest = 0;
  const call = (): void => {
    fn(latest);
  };
  const commit = (): void => {
    pending = false;
    // oxlint-disable-next-line no-use-before-define -- commit runs after sub() returns
    within(handle, call);
  };
  // oxlint-disable-next-line oxclippy/let-and-return -- commit reads handle
  const handle = sub(source, (value) => {
    latest = value;
    if (!pending) {
      pending = true;
      schedule(commit);
    }
  });
  return handle;
};
