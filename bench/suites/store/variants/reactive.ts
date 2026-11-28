// reactive(), removed from the library (src/composables.ts until then): the app writes a class whose
// public `$key` fields hold the signals, constructed by its own code; reactive(C) makes one
// instance to find them and puts a get/set accessor pair per `$key` field on its prototype, so
// `s.key` reads (tracked) and writes the signal. Kept as the reference column the removal was
// measured against: its production path, frozen here (the dev checks are gone with it), with one
// accessor pair shared by every key, as the library's was. Each key is declared (`declare` emits
// nothing).
// Adapter and recipe code as an app writes it: short names (s, v, i, k, f), implicitly public class
// members, one class per shape, zero-argument constructors (reactive() needs them), S16's class
// generated from text
// oxlint-disable id-length max-classes-per-file no-new-func typescript/explicit-member-accessibility
// oxlint-disable typescript/explicit-module-boundary-types typescript/no-implied-eval typescript/no-unsafe-call
// oxlint-disable unicorn/no-object-as-default-parameter
import { get, set, type Signal, signal } from "stage1/src/signal.ts";
import type { S16, S4 } from "./_transparent.ts";

type Fields = Record<string, Signal<unknown>>;

// What ships (size.ts counts the text above the adapter): reactive() as the library had it
export const reactive = <T extends new () => object>(C: T): T => {
  for (const f of Object.keys(new C())) {
    if (f[0] === "$") {
      const k = f.slice(1);
      Object.defineProperties(
        C.prototype as object,
        Object.getOwnPropertyDescriptors({
          get [k]() {
            return get((this as Fields)[f]);
          },
          set [k](v: unknown) {
            set((this as Fields)[f], v);
          },
        }),
      );
    }
  }
  return C;
};

// ── adapter ──
export { readA, sum16, sum4, write4 } from "./_transparent.ts";
export const meta = { tracked: true, signalOf: true, form: "class" } as const;

const C4 = reactive(
  class {
    declare a: number;
    declare b: number;
    declare c: number;
    declare d: number;
    readonly $a: Signal<number>;
    readonly $b: Signal<number>;
    readonly $c: Signal<number>;
    readonly $d: Signal<number>;
    constructor(i: S4 = { a: 0, b: 0, c: 0, d: 0 }) {
      this.$a = signal(i.a);
      this.$b = signal(i.b);
      this.$c = signal(i.c);
      this.$d = signal(i.d);
    }
  },
);
// S16 by the same pattern, generated once (a class literal per shape, as an app would write)
const C16 = reactive(
  new Function(
    "signal",
    `return class C16 {
  constructor(i) { if (i === undefined) i = { ${Array.from({ length: 16 }, (_, k) => `k${k}: 0`).join(", ")} }; ${Array.from({ length: 16 }, (_, k) => `this.$k${k} = signal(i.k${k});`).join(" ")} }
}`,
  )(signal) as new () => object,
) as unknown as new (init: Record<string, number>) => S16;
const P1 = reactive(
  class {
    declare a: number;
    declare b: number;
    readonly $a: Signal<number>;
    readonly $b: Signal<number>;
    constructor(i = { a: 0, b: 0 }) {
      this.$a = signal(i.a);
      this.$b = signal(i.b);
    }
  },
);
const P2 = reactive(
  class {
    declare b: number;
    declare a: number;
    readonly $b: Signal<number>;
    readonly $a: Signal<number>;
    constructor(i = { a: 0, b: 0 }) {
      this.$b = signal(i.b);
      this.$a = signal(i.a);
    }
  },
);
const P3 = reactive(
  class {
    declare a: number;
    declare c: number;
    declare d: number;
    readonly $a: Signal<number>;
    readonly $c: Signal<number>;
    readonly $d: Signal<number>;
    constructor(i = { a: 0, c: 0, d: 0 }) {
      this.$a = signal(i.a);
      this.$c = signal(i.c);
      this.$d = signal(i.d);
    }
  },
);
const P4 = reactive(
  class {
    declare e: number;
    declare f: number;
    declare a: number;
    readonly $e: Signal<number>;
    readonly $f: Signal<number>;
    readonly $a: Signal<number>;
    constructor(i = { a: 0, e: 0, f: 0 }) {
      this.$e = signal(i.e);
      this.$f = signal(i.f);
      this.$a = signal(i.a);
    }
  },
);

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
export const signal4 = (s: InstanceType<typeof C4>) => s.$a;
export const makePoly = (seed: number) =>
  [
    new P1({ a: seed, b: seed }),
    new P2({ b: seed, a: seed }),
    new P3({ a: seed, c: seed, d: seed }),
    new P4({ e: seed, f: seed, a: seed }),
  ] as const;
