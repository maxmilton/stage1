// Static access for the signals form, ported from the earlier store harness, import adjusted.
// Static access to keys b, c and d of an S4 record of signals (form `signals`): `get`/`set`, as app
// code writes them; writeA writes key a of any poly record (write_after's pass). variants.ts
// `formFile` picks this module or form-prop.ts per column at bundle time. readKey/writeKey are
// that harness's dynamic access (S16 and poly keys); the bench never imports them.
import { get, type ReadonlySignal, set, type Signal } from "stage1/src/signal.ts";
// Short names as that harness wrote them (s = a store, v = a value)
// oxlint-disable id-length

interface S4 {
  a: Signal<number>;
  b: Signal<number>;
  c: Signal<number>;
  d: Signal<number>;
}

export const readB = (s: S4): number => get(s.b);
export const readC = (s: S4): number => get(s.c);
export const readD = (s: S4): number => get(s.d);
export const writeA = (s: { a: Signal<number> }, v: number): void => {
  set(s.a, v);
};
export const writeB = (s: S4, v: number): void => {
  set(s.b, v);
};
export const writeC = (s: S4, v: number): void => {
  set(s.c, v);
};
export const writeD = (s: S4, v: number): void => {
  set(s.d, v);
};

export const readKey = (s: Record<string, ReadonlySignal<unknown>>, key: string): unknown =>
  get(s[key]);
export const writeKey = (s: Record<string, Signal<unknown>>, key: string, v: unknown): void => {
  set(s[key], v);
};
