// No box: the value itself in the key's WeakMap, an explicit undefined stored as a private object.
// A replace is a WeakMap set; the owner walk is inject's (inlined, over the core's `p` and `s`).
// oxlint-disable id-length prefer-destructuring -- the core's own names and forms
import { defer, owner } from "stage1/src/signal.ts";

/** The core's ownership fields (src/signal.ts I3). */
interface Node {
  s: unknown;
  p: Node | undefined;
}
type Key = WeakMap<Node, unknown>;
const UNDEFINED = {};

export const context = (): Key => new WeakMap();

export const provide = (key: Key, value: unknown): void => {
  const o = owner() as unknown as Node;
  if (key.get(o) === undefined) {
    defer(() => {
      key.delete(o);
    });
  }
  key.set(o, value === undefined ? UNDEFINED : value);
};

export const inject = (key: Key): unknown => {
  for (let n = owner() as unknown as Node | undefined; n !== undefined;) {
    const v = key.get(n);
    if (v !== undefined) return v === UNDEFINED ? undefined : v;
    let p = n.p;
    while (p !== undefined && p.s !== n) p = (n = p).p;
    n = p;
  }
  return undefined;
};

// ── adapter ──
export const meta = { lookup: true };
