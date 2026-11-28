// scheduledEffect() and scheduledSub(): one fn call per window, at the scheduler's drain.
import { scheduledEffect, scheduledSub, type Scheduler, type Signal } from "stage1/src/signal.ts";

export { dispose as drop } from "stage1/src/signal.ts";
export { batch, computed, effect, get, set, signal } from "stage1/src/signal.ts";
export const meta = { tier: "stage1" } as const;

export const observe = (fn: () => void, schedule: Scheduler): unknown =>
  scheduledEffect(fn, schedule);
export const observeSub = (
  source: Signal<number>,
  fn: (value: number) => void,
  schedule: Scheduler,
): unknown => scheduledSub(source, fn, schedule);
