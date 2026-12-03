// The source form using `sub()`: one signal's value, no predicate tracking. The subscription disposes itself
// through owner() and calls fn, which sub() calls untracked, under itself.
import { dispose, type Effect, owner, type Signal, sub } from "stage1/src/signal.ts";

export const whenSource = <T>(
  source: Signal<T>,
  test: (value: T) => boolean,
  fn: (value: T) => void,
): Effect =>
  sub(source, (value) => {
    if (test(value)) {
      dispose(owner() as Effect);
      fn(value);
    }
  });

// ── adapter ──
export { computed, dispose as drop, get, scope, set, signal } from "stage1/src/signal.ts";
export const meta = { tier: "stage1", form: "source" } as const;
export const when = undefined;
