// Adapter parts shared by the transparent designs (property reads and writes). Each bundle holds one
// variant, so these read/write sites see only that variant's objects.
// Adapter code as an app writes it: short names (s, v)
// oxlint-disable id-length typescript/explicit-module-boundary-types

export interface S4 {
  a: number;
  b: number;
  c: number;
  d: number;
}
/** Keys k0 … k15 (named, not an index signature: tsconfig's noPropertyAccessFromIndexSignature). */
export type S16 = Record<
  `k${0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15}`,
  number
>;

export const init4 = (seed: number): S4 => ({ a: seed, b: seed + 1, c: seed + 2, d: seed + 3 });
export const init16 = (seed: number) => ({
  k0: seed,
  k1: seed + 1,
  k2: seed + 2,
  k3: seed + 3,
  k4: seed + 4,
  k5: seed + 5,
  k6: seed + 6,
  k7: seed + 7,
  k8: seed + 8,
  k9: seed + 9,
  k10: seed + 10,
  k11: seed + 11,
  k12: seed + 12,
  k13: seed + 13,
  k14: seed + 14,
  k15: seed + 15,
});
export const poly = (seed: number) =>
  [
    { a: seed, b: seed },
    { b: seed, a: seed },
    { a: seed, c: seed, d: seed },
    { e: seed, f: seed, a: seed },
  ] as const;

export const sum4 = (s: S4): number => s.a + s.b + s.c + s.d;
export const sum16 = (s: S16): number =>
  s.k0
  + s.k1
  + s.k2
  + s.k3
  + s.k4
  + s.k5
  + s.k6
  + s.k7
  + s.k8
  + s.k9
  + s.k10
  + s.k11
  + s.k12
  + s.k13
  + s.k14
  + s.k15;
export const write4 = (s: S4, v: number): void => {
  s.a = v;
};
export const readA = (s: { a: number }): number => s.a;
