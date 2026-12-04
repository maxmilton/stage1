// No staging and no rollback: `tx.set` is `set` inside one batch around the callback, and a throw
// keeps the writes. The floor of the adapter's shape: what staging costs over a plain batch.
import { batch, set, type Signal } from "stage1/src/signal.ts";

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
export { signal, watch } from "./_stage1.ts";
export const meta = { tier: "stage1", staged: false, rollback: false };
