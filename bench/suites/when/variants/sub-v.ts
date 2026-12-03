// sub.ts with a check of the signal's own value first (`.v`): no subscription when it holds already (fn
// then runs as the caller's code, and the handle is undefined).
import { dispose, type Effect, owner, type Signal, sub } from "stage1/src/signal.ts";

export const whenSource = <T>(
  source: Signal<T>,
  test: (value: T) => boolean,
  fn: (value: T) => void,
): Effect | undefined => {
  const value = source.v;
  if (test(value)) {
    fn(value);
    return undefined;
  }
  return sub(source, (next) => {
    if (test(next)) {
      dispose(owner() as Effect);
      fn(next);
    }
  });
};

// ── adapter ──
export { computed, dispose as drop, get, scope, set, signal } from "stage1/src/signal.ts";
export const meta = { tier: "stage1", form: "source" } as const;
export const when = undefined;
