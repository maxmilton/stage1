// Static access for the transparent forms, ported unchanged from the earlier store harness.
// Static access to keys b, c and d of an S4 store for the transparent forms (store, model, class,
// legacy): property reads and assignments, as app code writes them; writeA writes key a of any poly
// store (write_after's pass). variants.ts `formFile` picks this module or form-signals.ts per column
// at bundle time. readKey/writeKey are that harness's dynamic access (S16 and poly keys); the
// bench never imports them.
// Short names as that harness wrote them (s = a store, v = a value)
// oxlint-disable id-length

interface S4 {
  a: number;
  b: number;
  c: number;
  d: number;
}

export const readB = (s: S4): number => s.b;
export const readC = (s: S4): number => s.c;
export const readD = (s: S4): number => s.d;
export const writeA = (s: { a: number }, v: number): void => {
  s.a = v;
};
export const writeB = (s: S4, v: number): void => {
  s.b = v;
};
export const writeC = (s: S4, v: number): void => {
  s.c = v;
};
export const writeD = (s: S4, v: number): void => {
  s.d = v;
};

export const readKey = (s: Record<string, unknown>, key: string): unknown => s[key];
export const writeKey = (s: Record<string, unknown>, key: string, v: unknown): void => {
  s[key] = v;
};
