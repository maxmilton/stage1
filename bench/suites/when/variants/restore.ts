// Option B: Option A, but fn runs in a within of the caller's owner; called where nothing owns, it
// runs untracked under the disposed observer (no root scope made).
import {
  dispose,
  type Effect,
  effect,
  get,
  owner,
  type Signal,
  untracked,
  within,
} from "stage1/src/signal.ts";

export const when = (predicate: () => boolean, fn: () => void): Effect => {
  const target = owner();
  return effect(() => {
    if (predicate()) {
      dispose(owner() as Effect);
      if (target === undefined) untracked(fn);
      else within(target, fn);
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
