// No one-shot: an effect that tests the condition and calls fn untracked. It keeps observing, and
// calls fn again whenever a read changes while the condition holds, until its owner disposes it.
import { type Effect, effect, get, type Signal, untracked } from "stage1/src/signal.ts";

export const when = (predicate: () => boolean, fn: () => void): Effect =>
  effect(() => {
    if (predicate()) untracked(fn);
  });

// ── adapter ──
export { computed, dispose as drop, get, scope, set, signal } from "stage1/src/signal.ts";
export const meta = { tier: "stage1", form: "predicate" } as const;
/** One signal's condition, as an app writes it with this form: a predicate closure per call. */
export const whenSource = (
  source: Signal<number>,
  test: (value: number) => boolean,
  fn: () => void,
): Effect | undefined => when(() => test(get(source)), fn);
