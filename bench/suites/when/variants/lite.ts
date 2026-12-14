// stage1/lite, the recipe of README "One-shot conditions": the signal's own value checked first (no subscription when it
// holds already), else a subscription that disposes itself (a pure test never holds in the subscription's first call,
// which sees the same value, so the handle is never read unassigned).
import { dispose, type Effect, type Signal, sub } from "stage1/src/lite/signal.ts";

export const whenSource = <T>(
  source: Signal<T>,
  test: (value: T) => boolean,
  fn: (value: T) => void,
): Effect | undefined => {
  if (test(source.v)) {
    fn(source.v);
    return undefined;
  }
  // oxlint-disable-next-line oxclippy/let-and-return -- the binding is the self-reference
  const handle = sub(source, (value) => {
    if (test(value)) {
      dispose(handle);
      fn(value);
    }
  });
  return handle;
};

// ── adapter ──
export { dispose as drop, get, set, signal } from "stage1/src/lite/signal.ts";
export const meta = { tier: "lite", form: "source" } as const;
export const computed = undefined;
export const scope = undefined;
export const when = undefined;
