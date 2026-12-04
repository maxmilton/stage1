// Writes made at once inside one batch, each signal's previous value journalled and written back,
// newest first, when the callback (or a savepoint's) throws: ordinary subscribers and computeds see the
// speculative values, and an abort makes a second round of writes.
// oxlint-disable typescript/explicit-member-accessibility typescript/non-nullable-type-assertion-style
// oxlint-disable no-multi-assign id-length
import { batch, set, type Signal } from "stage1/src/signal.ts";

type Any = Signal<unknown>;

/** Writes back the journalled values past `n`, newest first, and drops them. */
const undo = (k: Any[], v: unknown[], n: number): void => {
  for (let i = k.length; i !== n;) {
    i--;
    set(k[i], v[i]);
  }
  k.length = v.length = n;
};

class Stage {
  declare k: Any[] | undefined;
  declare v: unknown[];
  constructor(k: Any[], v: unknown[]) {
    this.k = k;
    this.v = v;
  }
  get(s: Any): unknown {
    // Throws once closed, as the other columns' handles do
    // oxlint-disable-next-line typescript/no-meaningless-void-operator
    void (this.k as Any[]).length;
    return s.v;
  }
  set(s: Any, value: unknown): void {
    (this.k as Any[]).push(s);
    this.v.push(s.v);
    set(s, value);
  }
  transaction(fn: (tx: Stage) => unknown): unknown {
    const k = this.k as Any[];
    const { v } = this;
    const n = k.length;
    const t = new Stage(k, v);
    this.k = undefined;
    try {
      return fn(t);
    } catch (error) {
      undo(k, v, n);
      throw error;
    } finally {
      this.k = k;
      t.k = undefined;
    }
  }
}

export const transaction = <R>(fn: (tx: Stage) => R): R =>
  batch(() => {
    const k: Any[] = [];
    const v: unknown[] = [];
    const t = new Stage(k, v);
    try {
      return fn(t);
    } catch (error) {
      undo(k, v, 0);
      throw error;
    } finally {
      t.k = undefined;
    }
  });

// ── adapter ──
export { signal, watch } from "./_stage1.ts";
export const meta = { tier: "stage1", staged: false, rollback: true };
