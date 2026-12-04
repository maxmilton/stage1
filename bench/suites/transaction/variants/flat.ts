// One interleaved array per handle, `[signal, value, …]`, copied on savepoint entry: one array
// fewer than the base, a key scan twice as long, and a special case for a staged value that is
// itself a signal (it sits at an odd index).
// oxlint-disable typescript/explicit-member-accessibility
// oxlint-disable typescript/non-nullable-type-assertion-style unicorn/prefer-spread id-length
import { batch, set, type Signal } from "stage1/src/signal.ts";

type Any = Signal<unknown>;

/** The index of the value staged for `s` (odd), or 0 if none is. */
const at = (k: unknown[], s: unknown): number => {
  let i = k.indexOf(s);
  while (i % 2 > 0) i = k.indexOf(s, i + 1);
  return i + 1;
};

class Stage {
  declare k: unknown[] | undefined;
  constructor(k: unknown[]) {
    this.k = k;
  }
  get(s: Any): unknown {
    const k = this.k as unknown[];
    const i = at(k, s);
    return i === 0 ? s.v : k[i];
  }
  set(s: Any, value: unknown): void {
    const k = this.k as unknown[];
    const i = at(k, s);
    if (i === 0) k.push(s, value);
    else k[i] = value;
  }
  transaction(fn: (tx: Stage) => unknown): unknown {
    let k = this.k as unknown[];
    const t = new Stage(k.slice());
    this.k = undefined;
    try {
      const r = fn(t);
      k = t.k as unknown[];
      return r;
    } finally {
      this.k = k;
      t.k = undefined;
    }
  }
}

export const transaction = <R>(fn: (tx: Stage) => R): R => {
  const t = new Stage([]);
  let k: unknown[];
  let r: R;
  try {
    r = fn(t);
  } finally {
    k = t.k as unknown[];
    t.k = undefined;
  }
  if (k.length === 2) set(k[0] as Any, k[1]);
  else if (k.length > 0) {
    batch(() => {
      for (let i = 0; i < k.length; i += 2) set(k[i] as Any, k[i + 1]);
    });
  }
  return r;
};

// ── adapter ──
export { signal, watch } from "./_stage1.ts";
export const meta = { tier: "stage1", staged: true, rollback: true };
