// Base: no scheduling. effect() and sub() run fn on every write; the drain finds nothing.
import { effect, type Signal, sub } from "stage1/src/signal.ts";

export { dispose as drop } from "stage1/src/signal.ts";
export { batch, computed, effect, get, set, signal } from "stage1/src/signal.ts";
export const meta = { tier: "stage1" } as const;

export const observe = (fn: () => void): unknown => effect(fn);
export const observeSub = (source: Signal<number>, fn: (value: number) => void): unknown =>
  sub(source, fn);
