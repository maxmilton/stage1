// The previous stage1 transaction (src/composables/transaction.ts before e6a2653), as a reference for the current one.
// oxlint-disable id-length no-multi-assign node/no-process-env typescript/non-nullable-type-assertion-style

import { type AnySignal, batch, set, type Signal } from "stage1/src/signal.ts";
import { checkResult, Stage, type Sync } from "./_transaction-stage.ts";

export const transaction = <R>(fn: (tx: Stage) => Sync<R>): R => {
  const k: AnySignal[] = [];
  const t = new Stage(k, []);
  let v: unknown[];
  let r: R;
  // Closed before publishing, so subscribers a write runs cannot stage through it
  try {
    r = fn(t);
    if (process.env.NODE_ENV !== "production") checkResult(r);
  } finally {
    // A returned savepoint may have replaced the values array: read it from the handle
    v = t.v as unknown[];
    t.k = t.v = undefined;
  }
  // One signal needs no batch: its write alone notifies its subscribers. The stage1/lite copy of this
  // function (../lite/composables/transaction.ts) is the same with that tier's batch and set:
  // passing them in costs bytes in every bundle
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
export { signal, watch } from "./_stage1.ts";
export const meta = { tier: "stage1", staged: true, rollback: true };
