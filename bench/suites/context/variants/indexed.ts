// Owner-indexed: one registry for every key, from owner to a Map from key to box, with one cleanup
// per providing owner whatever its keys. A key is a plain object; the owner walk is inlined's.
// oxlint-disable id-length prefer-destructuring -- the core's own names and forms
import { defer, owner } from "stage1/src/signal.ts";

/** The core's ownership fields (src/signal.ts I3). */
interface Node {
  s: unknown;
  p: Node | undefined;
}
type Key = object;
const registry = new WeakMap<Node, Map<Key, { v: unknown }>>();

export const context = (): Key => ({});

export const provide = (key: Key, value: unknown): void => {
  const o = owner() as unknown as Node;
  let m = registry.get(o);
  if (m === undefined) {
    defer(() => {
      registry.delete(o);
    });
    m = new Map();
    registry.set(o, m);
  }
  const e = m.get(key);
  if (e === undefined) m.set(key, { v: value });
  else e.v = value;
};

export const inject = (key: Key): unknown => {
  for (let n = owner() as unknown as Node | undefined; n !== undefined;) {
    const e = registry.get(n)?.get(key);
    if (e !== undefined) return e.v;
    let p = n.p;
    while (p !== undefined && p.s !== n) p = (n = p).p;
    n = p;
  }
  return undefined;
};

// ── adapter ──
export const meta = { lookup: true };
