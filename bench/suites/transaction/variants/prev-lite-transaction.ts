// The previous lite transaction (src/lite/composables/transaction.ts before e6a2653), as a reference for the current one.
// oxlint-disable id-length no-multi-assign node/no-process-env typescript/non-nullable-type-assertion-style

import { type AnySignal, batch, set, type Signal } from "stage1/src/lite/signal.ts";
import { checkResult, Stage, type Sync } from "./_transaction-stage.ts";

export const transaction = <R>(fn: (tx: Stage) => Sync<R>): R => {
  const k: AnySignal[] = [];
  const t = new Stage(k, []);
  let v: unknown[];
  let r: R;
  try {
    r = fn(t);
    if (process.env.NODE_ENV !== "production") checkResult(r);
  } finally {
    // A returned savepoint may have replaced the values array: read it from the handle
    v = t.v as unknown[];
    t.k = t.v = undefined;
  }
  // Only tx.set adds keys, paired with values of their own type; erase that type for publication.
  if (k.length === 1) set(k[0] as Signal<unknown>, v[0]);
  // oxlint-disable-next-line unicorn/explicit-length-check
  else if (k.length) {
    batch(() => {
      for (let i = 0; i < k.length; i++) set(k[i] as Signal<unknown>, v[i]);
    });
  }
  return r;
};

// ── adapter ──
export { signal, watch } from "./_lite.ts";
export const meta = { tier: "lite", staged: true, rollback: true };
