// No box and no sentinel: the value itself, an explicit undefined told from none by a has(), so a
// miss costs two lookups per owner. The owner walk is inlined's.
// oxlint-disable id-length prefer-destructuring -- the core's own names and forms
import { defer, owner } from "stage1/src/signal.ts";

/** The core's ownership fields (src/signal.ts I3). */
interface Node {
  s: unknown;
  p: Node | undefined;
}
type Key = WeakMap<Node, unknown>;

export const context = (): Key => new WeakMap();

export const provide = (key: Key, value: unknown): void => {
  const o = owner() as unknown as Node;
  if (!key.has(o)) {
    defer(() => {
      key.delete(o);
    });
  }
  key.set(o, value);
};

export const inject = (key: Key): unknown => {
  for (let n = owner() as unknown as Node | undefined; n !== undefined;) {
    const v = key.get(n);
    if (v !== undefined || key.has(n)) return v;
    let p = n.p;
    while (p !== undefined && p.s !== n) p = (n = p).p;
    n = p;
  }
  return undefined;
};

// ── adapter ──
export const meta = { lookup: true };
