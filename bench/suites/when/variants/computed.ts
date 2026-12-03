// The predicate as a computed, followed by a subscription; one scope owns both and is disposed when the
// computed's value turns true (the handle is that scope).
import {
  computed,
  dispose,
  type Effect,
  get,
  owner,
  scope,
  type Signal,
  sub,
} from "stage1/src/signal.ts";

export const when = (predicate: () => boolean, fn: () => void): Effect =>
  scope(() => {
    const root = owner() as Effect;
    sub(computed(predicate), (holds) => {
      if (holds) {
        dispose(root);
        fn();
      }
    });
  }) as unknown as Effect;

// ── adapter ──
export { computed, dispose as drop, get, scope, set, signal } from "stage1/src/signal.ts";
export const meta = { tier: "stage1", form: "predicate" } as const;
/** One signal's condition, as an app writes it with this form: a predicate closure per call. */
export const whenSource = (
  source: Signal<number>,
  test: (value: number) => boolean,
  fn: () => void,
): Effect | undefined => when(() => test(get(source)), fn);
