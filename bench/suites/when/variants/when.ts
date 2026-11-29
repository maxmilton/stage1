// The base: stage1's when (src/composables/when.ts). The observer disposes itself through owner()
// and calls fn in a within of the caller's owner, or of a root scope made for it.
// oxlint-disable-next-line unicorn/prefer-export-from -- the adapter's whenSource calls it too
import { when } from "stage1/src/composables/when.ts";
import { type Effect, get, type Signal } from "stage1/src/signal.ts";

export { when };

// ── adapter ──
export { computed, dispose as drop, get, scope, set, signal } from "stage1/src/signal.ts";
export const meta = { tier: "stage1", form: "predicate" } as const;
/** One signal's condition, as an app writes it with this form: a predicate closure per call. */
export const whenSource = (
  source: Signal<number>,
  test: (value: number) => boolean,
  fn: () => void,
): Effect | undefined => when(() => test(get(source)), fn);
