// stage1/lite without the check first: a flag covers a value that holds in the subscription's first call,
// before its handle is assigned (disposed after sub() returns).
import { dispose, type Effect, type Signal, sub } from "stage1/src/lite/signal.ts";

export const whenSource = <T>(
  source: Signal<T>,
  test: (value: T) => boolean,
  fn: (value: T) => void,
): Effect => {
  // oxlint-disable-next-line prefer-const -- assigned after the first call, which reads it
  let handle: Effect | undefined;
  let done = false;
  handle = sub(source, (value) => {
    if (!done && test(value)) {
      done = true;
      if (handle !== undefined) dispose(handle);
      fn(value);
    }
  });
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- the first call may set it
  if (done) dispose(handle);
  return handle;
};

// ── adapter ──
export { dispose as drop, get, set, signal } from "stage1/src/lite/signal.ts";
export const meta = { tier: "lite", form: "source" } as const;
export const computed = undefined;
export const scope = undefined;
export const when = undefined;
