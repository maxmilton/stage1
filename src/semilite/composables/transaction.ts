// transaction for stage1/semilite: the same staged signal-write transaction as stage1's
// (../../composables/transaction.ts), publishing through this tier's batch and set.

// Short names and casts are deliberate (bytes), as in the core.
// oxlint-disable id-length no-multi-assign node/no-process-env typescript/non-nullable-type-assertion-style
// oxlint-disable unicorn/prefer-spread unicorn/consistent-existence-index-check

import { type AnySignal, batch, type ReadonlySignal, set, type Signal } from "../signal.ts";
// oxfmt-ignore
import { checkTransactionClosed, checkTransactionResult } from "../../dev.ts";

import type { Sync } from "../../composables/transaction.ts";

export type { Sync } from "../../composables/transaction.ts";

/** A transaction's handle: stages writes and reads them back, untracked. Methods may be detached. */
export interface Transaction {
  /** The staged value of `source`, or its current committed value. */
  get: <T>(source: ReadonlySignal<T>) => T;
  /** Stages `value` for `signal`, replacing a value staged for it before. */
  set: <T>(signal: AnySignal<unknown, T>, value: NoInfer<T>) => void;
  /** Runs a nested transaction on the same handle, restoring its staged writes on a throw. */
  transaction: <R>(fn: (tx: Transaction) => Sync<R>) => R;
}

/** Publishes the staged writes in one batch if `fn` returns; discards them if it throws. */
export const transaction = <R>(fn: (tx: Transaction) => Sync<R>): R => {
  let k: ReadonlySignal<unknown>[] | undefined = [];
  let v: unknown[] | undefined = [];

  const tx: Transaction = {
    get<T>(source: ReadonlySignal<T>): T {
      if (process.env.NODE_ENV !== "production" && k === undefined) checkTransactionClosed();
      const i = (k as ReadonlySignal<unknown>[]).indexOf(source);
      return i < 0 ? source.v : ((v as unknown[])[i] as T);
    },
    set(signal, value) {
      if (process.env.NODE_ENV !== "production" && k === undefined) checkTransactionClosed();
      const keys = k as ReadonlySignal<unknown>[];
      const i = keys.indexOf(signal);
      (v as unknown[])[i < 0 ? keys.push(signal) - 1 : i] = value;
    },
    transaction(nestedFn) {
      if (process.env.NODE_ENV !== "production" && k === undefined) checkTransactionClosed();
      const prev = (v as unknown[]).slice();
      try {
        const r = nestedFn(tx);
        if (process.env.NODE_ENV !== "production") checkTransactionResult(r);
        return r;
      } catch (error) {
        // Keys are only appended; the saved values determine the previous write set.
        (k as ReadonlySignal<unknown>[]).length = prev.length;
        v = prev;
        throw error;
      }
    },
  };

  try {
    const r = fn(tx);
    if (process.env.NODE_ENV !== "production") checkTransactionResult(r);
    const keys = k;
    const stagedValues = v;
    // Close before publishing, including while subscribers run.
    k = v = undefined;
    batch(() => {
      // Only tx.set adds keys, paired with values of their own type.
      for (let i = 0; i < keys.length; i++) set(keys[i] as Signal<unknown>, stagedValues[i]);
    });
    return r;
  } finally {
    k = v = undefined;
  }
};
