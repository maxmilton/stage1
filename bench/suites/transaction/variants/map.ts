// One Map per handle (signal → staged value), copied on savepoint entry: constant-time lookups at
// any size, a hashed copy per savepoint, and more allocation per transaction than arrays.
// oxlint-disable typescript/explicit-member-accessibility typescript/non-nullable-type-assertion-style
// oxlint-disable unicorn/no-array-for-each id-length
import { batch, set, type Signal } from "stage1/src/signal.ts";

type Any = Signal<unknown>;

class Stage {
  declare m: Map<Any, unknown> | undefined;
  constructor(m: Map<Any, unknown>) {
    this.m = m;
  }
  get(s: Any): unknown {
    const m = this.m as Map<Any, unknown>;
    return m.has(s) ? m.get(s) : s.v;
  }
  set(s: Any, value: unknown): void {
    (this.m as Map<Any, unknown>).set(s, value);
  }
  transaction(fn: (tx: Stage) => unknown): unknown {
    let m = this.m as Map<Any, unknown>;
    const t = new Stage(new Map(m));
    this.m = undefined;
    try {
      const r = fn(t);
      m = t.m as Map<Any, unknown>;
      return r;
    } finally {
      this.m = m;
      t.m = undefined;
    }
  }
}

export const transaction = <R>(fn: (tx: Stage) => R): R => {
  const t = new Stage(new Map());
  let m: Map<Any, unknown>;
  let r: R;
  try {
    r = fn(t);
  } finally {
    m = t.m as Map<Any, unknown>;
    t.m = undefined;
  }
  if (m.size > 0) {
    batch(() => {
      m.forEach((value, s) => {
        set(s, value);
      });
    });
  }
  return r;
};

// ── adapter ──
export { signal, watch } from "./_stage1.ts";
export const meta = { tier: "stage1", staged: true, rollback: true };
