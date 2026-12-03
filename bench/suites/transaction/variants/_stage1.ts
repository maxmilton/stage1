// The stage1 columns' signals and subscribers (adapter exports, never in a size bundle).
import { dispose, effect, get, type Signal } from "stage1/src/signal.ts";

export { signal } from "stage1/src/signal.ts";

/** An effect calling `fn` with each value of `source`; returns its disposal. */
export const watch = <T>(source: Signal<T>, fn: (value: T) => void): (() => void) => {
  const handle = effect(() => {
    fn(get(source));
  });
  return () => {
    dispose(handle);
  };
};
