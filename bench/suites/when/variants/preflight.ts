// An untracked check first: no observer when the condition holds already (fn then runs as the
// caller's code, and the handle is undefined); else Option A (self.ts).
import {
  dispose,
  type Effect,
  effect,
  get,
  owner,
  type Signal,
  untracked,
} from "stage1/src/signal.ts";

export const when = (predicate: () => boolean, fn: () => void): Effect | undefined => {
  if (untracked(predicate)) {
    untracked(fn);
    return undefined;
  }
  return effect(() => {
    if (predicate()) {
      dispose(owner() as Effect);
      untracked(fn);
    }
  });
};

// ── adapter ──
export { computed, dispose as drop, get, scope, set, signal } from "stage1/src/signal.ts";
export const meta = { tier: "stage1", form: "predicate" } as const;
/** One signal's condition, as an app writes it with this form: a predicate closure per call. */
export const whenSource = (
  source: Signal<number>,
  test: (value: number) => boolean,
  fn: () => void,
): Effect | undefined => when(() => test(get(source)), fn);
