// A completion flag only: fn once, but the effect stays (its links until its next run, which reads
// nothing; the node until its owner disposes it).
import { type Effect, effect, get, type Signal, untracked } from "stage1/src/signal.ts";

export const when = (predicate: () => boolean, fn: () => void): Effect => {
  let done = false;
  return effect(() => {
    if (!done && predicate()) {
      done = true;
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
