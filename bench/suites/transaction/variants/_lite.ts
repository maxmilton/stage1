// The lite columns' signals and subscribers (adapter exports, never in a size bundle).
import { dispose, type Signal, sub } from "stage1/src/lite/signal.ts";

export { signal } from "stage1/src/lite/signal.ts";

/** A subscription calling `fn` with each value of `source`; returns its disposal. */
export const watch = <T>(source: Signal<T>, fn: (value: T) => void): (() => void) => {
  const handle = sub(source, fn);
  return () => {
    dispose(handle);
  };
};
