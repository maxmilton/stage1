// Flat parallel arrays per key, providing owners and their values: an indexOf per owner climbed,
// a splice per removal, owners held until disposed. The owner walk is inlined's.
// oxlint-disable id-length prefer-destructuring -- the core's own names and forms
import { defer, owner } from "stage1/src/signal.ts";

/** The core's ownership fields (src/signal.ts I3). */
interface Node {
  s: unknown;
  p: Node | undefined;
}
interface Key {
  o: Node[];
  v: unknown[];
}

export const context = (): Key => ({ o: [], v: [] });

export const provide = (key: Key, value: unknown): void => {
  const o = owner() as unknown as Node;
  const i = key.o.indexOf(o);
  if (i !== -1) {
    key.v[i] = value;
    return;
  }
  defer(() => {
    const j = key.o.indexOf(o);
    key.o.splice(j, 1);
    key.v.splice(j, 1);
  });
  key.o.push(o);
  key.v.push(value);
};

export const inject = (key: Key): unknown => {
  for (let n = owner() as unknown as Node | undefined; n !== undefined;) {
    const i = key.o.indexOf(n);
    if (i !== -1) return key.v[i];
    let p = n.p;
    while (p !== undefined && p.s !== n) p = (n = p).p;
    n = p;
  }
  return undefined;
};

// ── adapter ──
export const meta = { lookup: true };
