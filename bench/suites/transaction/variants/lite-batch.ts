// No staging and no rollback on stage1/lite: `tx.set` is lite's `set` inside one lite batch, which
// queues every write it makes (n writes to one signal hold n entries), and a throw keeps the writes.
import { batch, set, type Signal } from "stage1/src/lite/signal.ts";

interface Handle {
  get: <T>(source: Signal<T>) => T;
  set: <T>(signal: Signal<T>, value: T) => void;
  transaction: <R>(fn: (tx: Handle) => R) => R;
}

const handle: Handle = {
  get: (sig) => sig.v,
  set,
  transaction: (fn) => fn(handle),
};

export const transaction = <R>(fn: (tx: Handle) => R): R => batch(() => fn(handle));

// ── adapter ──
export { signal, watch } from "./_lite.ts";
export const meta = { tier: "lite", staged: false, rollback: false };
