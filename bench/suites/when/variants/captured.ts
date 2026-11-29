// A handle captured from effect() and a completion flag: a run before effect() returns (the first,
// or one in the flush after it) finds the handle unset, so the flag disposes it afterwards.
import { dispose, type Effect, effect, get, type Signal, untracked } from "stage1/src/signal.ts";

export const when = (predicate: () => boolean, fn: () => void): Effect => {
  // oxlint-disable-next-line prefer-const -- assigned after the first run, which reads it
  let handle: Effect | undefined;
  let done = false;
  handle = effect(() => {
    if (!done && predicate()) {
      done = true;
      if (handle !== undefined) dispose(handle);
      untracked(fn);
    }
  });
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- the first run may set it
  if (done) dispose(handle);
  return handle;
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
