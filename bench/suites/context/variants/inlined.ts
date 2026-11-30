// inject's storage, with ownerOf's walk inlined: what inlining it would save. The base of the other
// columns that walk owners themselves.
// oxlint-disable id-length no-negated-condition prefer-destructuring unicorn/no-negated-condition -- the core's own names and forms
import { defer, owner } from "stage1/src/signal.ts";

/** The core's ownership fields (src/signal.ts I3). */
interface Node {
  s: unknown;
  p: Node | undefined;
}
type Key = WeakMap<Node, { v: unknown }>;

export const context = (): Key => new WeakMap();

export const provide = (key: Key, value: unknown): void => {
  const o = owner() as unknown as Node;
  const e = key.get(o);
  if (e !== undefined) e.v = value;
  else {
    defer(() => {
      key.delete(o);
    });
    key.set(o, { v: value });
  }
};

export const inject = (key: Key): unknown => {
  for (let n = owner() as unknown as Node | undefined; n !== undefined;) {
    const e = key.get(n);
    if (e !== undefined) return e.v;
    let p = n.p;
    while (p !== undefined && p.s !== n) p = (n = p).p;
    n = p;
  }
  return undefined;
};

// ── adapter ──
export const meta = { lookup: true };
