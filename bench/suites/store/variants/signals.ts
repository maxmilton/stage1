// Baseline: no store. A record of signals, read with get() and written with set().
// Adapter code as an app writes it: short names (s, v, R)
// oxlint-disable id-length
import { get, set, signal, type Signal } from "stage1/src/signal.ts";

type R<T> = { [K in keyof T]: Signal<T[K]> };
type S4 = R<{ a: number; b: number; c: number; d: number }>;
type S16 = R<
  Record<`k${0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15}`, number>
>;

export const meta = { tracked: true, signalOf: true, form: "signals" } as const;

export const make4 = (seed: number): S4 => ({
  a: signal(seed),
  b: signal(seed + 1),
  c: signal(seed + 2),
  d: signal(seed + 3),
});
export const make16 = (seed: number): S16 => ({
  k0: signal(seed),
  k1: signal(seed + 1),
  k2: signal(seed + 2),
  k3: signal(seed + 3),
  k4: signal(seed + 4),
  k5: signal(seed + 5),
  k6: signal(seed + 6),
  k7: signal(seed + 7),
  k8: signal(seed + 8),
  k9: signal(seed + 9),
  k10: signal(seed + 10),
  k11: signal(seed + 11),
  k12: signal(seed + 12),
  k13: signal(seed + 13),
  k14: signal(seed + 14),
  k15: signal(seed + 15),
});
export const sum4 = (s: S4): number => get(s.a) + get(s.b) + get(s.c) + get(s.d);
export const sum16 = (s: S16): number =>
  get(s.k0)
  + get(s.k1)
  + get(s.k2)
  + get(s.k3)
  + get(s.k4)
  + get(s.k5)
  + get(s.k6)
  + get(s.k7)
  + get(s.k8)
  + get(s.k9)
  + get(s.k10)
  + get(s.k11)
  + get(s.k12)
  + get(s.k13)
  + get(s.k14)
  + get(s.k15);
export const write4 = (s: S4, v: number): void => {
  set(s.a, v);
};
export const signal4 = (s: S4): Signal<number> => s.a;
export const makePoly = (seed: number) =>
  [
    { a: signal(seed), b: signal(seed) },
    { b: signal(seed), a: signal(seed) },
    { a: signal(seed), c: signal(seed), d: signal(seed) },
    { e: signal(seed), f: signal(seed), a: signal(seed) },
  ] as const;
export const readA = (s: { a: Signal<number> }): number => get(s.a);
