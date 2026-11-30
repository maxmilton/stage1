// inlined's storage plus a provider count per key: a key no owner provides returns at once (the
// empty-key fast path), for an object per key and a count kept by provide and its cleanup.
// oxlint-disable id-length no-negated-condition prefer-destructuring unicorn/no-negated-condition -- the core's own names and forms
import { defer, owner } from "stage1/src/signal.ts";

/** The core's ownership fields (src/signal.ts I3). */
interface Node {
  s: unknown;
  p: Node | undefined;
}
interface Key {
  m: WeakMap<Node, { v: unknown }>;
  n: number;
}

export const context = (): Key => ({ m: new WeakMap(), n: 0 });

export const provide = (key: Key, value: unknown): void => {
  const o = owner() as unknown as Node;
  const e = key.m.get(o);
  if (e !== undefined) e.v = value;
  else {
    defer(() => {
      key.m.delete(o);
      key.n--;
    });
    key.n++;
    key.m.set(o, { v: value });
  }
};

export const inject = (key: Key): unknown => {
  if (key.n === 0) return undefined;
  for (let n = owner() as unknown as Node | undefined; n !== undefined;) {
    const e = key.m.get(n);
    if (e !== undefined) return e.v;
    let p = n.p;
    while (p !== undefined && p.s !== n) p = (n = p).p;
    n = p;
  }
  return undefined;
};

// ── adapter ──
export const meta = { lookup: true };
