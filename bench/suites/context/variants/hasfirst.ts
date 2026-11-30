// inlined's storage, provide and walk, with has() before get(): the get result is read only on a
// hit. JSC speculates the type of a WeakMap get result that code reads through (`e.v`); a miss's
// undefined then exits its FTL code at the call, and its recompiles call WeakMap.prototype.get
// generically. Tested first, the result is never undefined. One more lookup on a hit.
// oxlint-disable id-length no-negated-condition prefer-destructuring unicorn/no-negated-condition typescript/non-nullable-type-assertion-style -- the core's own names and forms
import { defer, owner } from "stage1/src/signal.ts";

/** The core's ownership fields (src/signal.ts I3). */
interface Node {
  s: unknown;
  p: Node | undefined;
}
interface Box {
  v: unknown;
}
type Key = WeakMap<Node, Box>;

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
    if (key.has(n)) return (key.get(n) as Box).v;
    let p = n.p;
    while (p !== undefined && p.s !== n) p = (n = p).p;
    n = p;
  }
  return undefined;
};

// ── adapter ──
export const meta = { lookup: true };
