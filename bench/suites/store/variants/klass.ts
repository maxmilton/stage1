// The documented-recipe option: hand-written classes, a public `$key` signal field plus prototype
// accessors per key (what Svelte 5 compiles `$state` class fields to, with the signal exposed). Zero
// library bytes; the ceiling for transparent access.
// Adapter and recipe code as an app writes it: short names (s, v, i, k), implicitly public class
// members, one class per shape, S16's class generated from text
// oxlint-disable id-length max-classes-per-file no-new-func typescript/explicit-member-accessibility
// oxlint-disable typescript/explicit-module-boundary-types typescript/no-implied-eval typescript/no-unsafe-call
import { get, set, signal } from "stage1/src/signal.ts";
import type { S16, S4 } from "./_transparent.ts";

class C4 {
  readonly $a;
  readonly $b;
  readonly $c;
  readonly $d;
  constructor(init: S4) {
    this.$a = signal(init.a);
    this.$b = signal(init.b);
    this.$c = signal(init.c);
    this.$d = signal(init.d);
  }
  get a() {
    return get(this.$a);
  }
  set a(v: number) {
    set(this.$a, v);
  }
  get b() {
    return get(this.$b);
  }
  set b(v: number) {
    set(this.$b, v);
  }
  get c() {
    return get(this.$c);
  }
  set c(v: number) {
    set(this.$c, v);
  }
  get d() {
    return get(this.$d);
  }
  set d(v: number) {
    set(this.$d, v);
  }
}

// S16 by the same recipe, generated once so the file stays readable (the class is still a class
// literal: accessors are accessor-kind functions on its prototype)
const C16 = new Function(
  "get",
  "set",
  "signal",
  `return class C16 {
  constructor(i) { ${Array.from({ length: 16 }, (_, k) => `this.$k${k} = signal(i.k${k});`).join(" ")} }
  ${Array.from({ length: 16 }, (_, k) => `get k${k}() { return get(this.$k${k}); } set k${k}(v) { set(this.$k${k}, v); }`).join("\n  ")}
}`,
)(get, set, signal) as new (init: Record<string, number>) => S16;

class P1 {
  readonly $a;
  readonly $b;
  constructor(i: { a: number; b: number }) {
    this.$a = signal(i.a);
    this.$b = signal(i.b);
  }
  get a() {
    return get(this.$a);
  }
  set a(v: number) {
    set(this.$a, v);
  }
  get b() {
    return get(this.$b);
  }
  set b(v: number) {
    set(this.$b, v);
  }
}
class P2 {
  readonly $b;
  readonly $a;
  constructor(i: { a: number; b: number }) {
    this.$b = signal(i.b);
    this.$a = signal(i.a);
  }
  get b() {
    return get(this.$b);
  }
  set b(v: number) {
    set(this.$b, v);
  }
  get a() {
    return get(this.$a);
  }
  set a(v: number) {
    set(this.$a, v);
  }
}
class P3 {
  readonly $a;
  readonly $c;
  readonly $d;
  constructor(i: { a: number; c: number; d: number }) {
    this.$a = signal(i.a);
    this.$c = signal(i.c);
    this.$d = signal(i.d);
  }
  get a() {
    return get(this.$a);
  }
  set a(v: number) {
    set(this.$a, v);
  }
  get c() {
    return get(this.$c);
  }
  set c(v: number) {
    set(this.$c, v);
  }
  get d() {
    return get(this.$d);
  }
  set d(v: number) {
    set(this.$d, v);
  }
}
class P4 {
  readonly $e;
  readonly $f;
  readonly $a;
  constructor(i: { a: number; e: number; f: number }) {
    this.$e = signal(i.e);
    this.$f = signal(i.f);
    this.$a = signal(i.a);
  }
  get e() {
    return get(this.$e);
  }
  set e(v: number) {
    set(this.$e, v);
  }
  get f() {
    return get(this.$f);
  }
  set f(v: number) {
    set(this.$f, v);
  }
  get a() {
    return get(this.$a);
  }
  set a(v: number) {
    set(this.$a, v);
  }
}

// ── adapter ──
export { readA, sum16, sum4, write4 } from "./_transparent.ts";
export const meta = { tracked: true, signalOf: true, form: "class" } as const;
export const make4 = (seed: number) => new C4({ a: seed, b: seed + 1, c: seed + 2, d: seed + 3 });
export const make16 = (seed: number) =>
  new C16({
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
export const signal4 = (s: C4) => s.$a;
export const makePoly = (seed: number) =>
  [
    new P1({ a: seed, b: seed }),
    new P2({ b: seed, a: seed }),
    new P3({ a: seed, c: seed, d: seed }),
    new P4({ e: seed, f: seed, a: seed }),
  ] as const;
