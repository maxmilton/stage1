// Lite scheduledSub(): one fn call per window, at the scheduler's drain.
import { scheduledSub, type Scheduler, type Signal } from "stage1/src/lite/signal.ts";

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
): unknown => scheduledSub(source, fn, schedule);
