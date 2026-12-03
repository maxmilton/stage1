// The same windows from lite's public API, as an app writes them today: a subscription that keeps the latest
// value and schedules a call of fn with it.
import { type Effect, type Scheduler, type Signal, sub } from "stage1/src/lite/signal.ts";

export { dispose as drop } from "stage1/src/lite/signal.ts";
export { batch, get, set, signal } from "stage1/src/lite/signal.ts";
export const meta = { tier: "lite" } as const;
export const computed = undefined;
export const effect = undefined;
export const observe = undefined;

export const observeSub = (
  source: Signal<number>,
  fn: (value: number) => void,
  schedule: Scheduler,
): Effect => {
  let pending = false;
  let latest = 0;
  const commit = (): void => {
    pending = false;
    fn(latest);
  };
  return sub(source, (value) => {
    latest = value;
    if (!pending) {
      pending = true;
      schedule(commit);
    }
  });
};
