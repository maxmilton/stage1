// inject's storage, with the owner walk as a call to the public ownerOf: what inlining it saves.
// oxlint-disable id-length no-negated-condition unicorn/no-negated-condition -- the core's own names and forms
import { defer, type Effect, owner, ownerOf, type Scope } from "stage1/src/signal.ts";

type Owner = Effect | Scope;
type Key = WeakMap<Owner, { v: unknown }>;

export const context = (): Key => new WeakMap();

export const provide = (key: Key, value: unknown): void => {
  // oxlint-disable-next-line typescript/non-nullable-type-assertion-style -- as src/signal.ts's
  const o = owner() as Owner;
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
  for (let o = owner(); o !== undefined; o = ownerOf(o)) {
    const e = key.get(o);
    if (e !== undefined) return e.v;
  }
  return undefined;
};

// ── adapter ──
export const meta = { lookup: true };
