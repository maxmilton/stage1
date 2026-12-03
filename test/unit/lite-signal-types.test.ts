// Type contracts of the lite tiers' signal APIs, stage1/lite and stage1/ultralite (their runtime
// behaviour is in lite-signal.test.ts, ultralite-signal.test.ts and lite-contract.test.ts, and
// lite's scheduledSub in signal-scheduled.test.ts). Their
// `Signal` and `Effect` are branded as the full tier's are, each module with its own brand, so a
// signal or handle of one tier is not accepted by another.

import { describe, expect, expectTypeOf, test } from "bun:test";
import * as lite from "../../src/lite/signal.ts";
import type * as full from "../../src/signal.ts";
import * as ultralite from "../../src/ultralite/signal.ts";

describe("stage1/lite", () => {
  const { batch, dispose, get, scheduledSub, set, signal, sub, trigger } = lite;
  type AnySignal<T = unknown, W extends T = never> = lite.AnySignal<T, W>;
  type Signal<T> = lite.Signal<T>;
  type ReadonlySignal<T> = lite.ReadonlySignal<T>;
  type Effect = lite.Effect;

  describe("signal", () => {
    test("types", () => {
      expect.assertions(0);
      expectTypeOf(signal).not.toBeAny();
      expectTypeOf(signal).toBeFunction();
      // Erased: `T` -> `unknown`.
      expectTypeOf(signal).parameters.toEqualTypeOf<[value: unknown]>();
      expectTypeOf(signal).returns.toEqualTypeOf<Signal<unknown>>();
      expectTypeOf(signal<number>).parameters.toEqualTypeOf<[value: number]>();
      expectTypeOf(signal<number>).returns.toEqualTypeOf<Signal<number>>();
      expectTypeOf(() => signal(1)).returns.toEqualTypeOf<Signal<number>>();
      // `v` is the value as a plain field
      expectTypeOf<Pick<Signal<number>, "v">>().toEqualTypeOf<{ readonly v: number }>();
      expectTypeOf<Signal<number>>().not.toExtend<Signal<string>>();
      expectTypeOf<Signal<number>>().not.toExtend<Effect>();
      expectTypeOf<Signal<number>>().not.toExtend<full.Signal<number>>();
      expectTypeOf<full.Signal<number>>().not.toExtend<Signal<number>>();
      expectTypeOf<Signal<number>>().not.toExtend<ultralite.Signal<number>>();
      expectTypeOf((s: Signal<number>) => {
        // @ts-expect-error - v is read-only; writes go through set
        s.v = 2;
      }).toBeFunction();
      expectTypeOf<Signal<"a">>().toExtend<ReadonlySignal<"a" | "b">>();
      expectTypeOf<ReadonlySignal<"a">>().toExtend<ReadonlySignal<"a" | "b">>();
      expectTypeOf<Pick<ReadonlySignal<number>, "v">>().toEqualTypeOf<{ readonly v: number }>();
      expectTypeOf<Signal<"a" | "b">>().not.toExtend<Signal<"a">>();
      expectTypeOf<ReadonlySignal<"a">>().not.toExtend<Signal<"a">>();
      expectTypeOf<AnySignal["v"]>().toBeUnknown();
      expectTypeOf<Signal<"a">>().toExtend<AnySignal<"a" | "b">>();
      expectTypeOf<AnySignal<"a">>().toExtend<AnySignal<string>>();
      expectTypeOf<AnySignal<number>>().toExtend<ReadonlySignal<number>>();
      expectTypeOf<ReadonlySignal<number>>().not.toExtend<AnySignal<number>>();
      expectTypeOf<AnySignal<number>>().not.toExtend<Signal<number>>();
      expectTypeOf<AnySignal>().not.toExtend<full.AnySignal>();
      expectTypeOf<full.AnySignal>().not.toExtend<AnySignal>();
      expectTypeOf((narrow: Signal<"a">) => {
        const signals: AnySignal[] = [narrow, signal(1)];
        const erased: AnySignal<string> = narrow;
        expectTypeOf(get(signals[0])).toBeUnknown();
        expectTypeOf(get(erased)).toEqualTypeOf<string>();
        // @ts-expect-error - the exact writable value type is not known
        set(erased, "b");
        // @ts-expect-error - a bound on the value type is not the exact type
        set<string>(erased, "b");
      }).toBeFunction();
      expectTypeOf<ReadonlySignal<number>>().not.toExtend<full.ReadonlySignal<number>>();
      expectTypeOf<full.ReadonlySignal<number>>().not.toExtend<ReadonlySignal<number>>();
      expectTypeOf<lite.ReadonlySignal<number>>().not.toExtend<ultralite.ReadonlySignal<number>>();
      expectTypeOf<lite.AnySignal>().not.toExtend<ultralite.AnySignal>();
      expectTypeOf((a: Signal<"a">, b: Signal<"b">, choose: boolean) => {
        const source = choose ? a : b;
        const view: ReadonlySignal<"a" | "b"> = source;
        const sources: ReadonlySignal<unknown>[] = [a, signal(1)];
        expectTypeOf(get(source)).toEqualTypeOf<"a" | "b">();
        expectTypeOf(get(view)).toEqualTypeOf<"a" | "b">();
        expectTypeOf(get(sources[0])).toBeUnknown();
        sub(view, (value) => {
          expectTypeOf(value).toEqualTypeOf<"a" | "b">();
        });
        sub(source, (_value: "a" | "b") => {});
        // @ts-expect-error - a readonly view cannot be written
        set(view, "b");
        // @ts-expect-error - cannot write a union of differently typed writable signals
        set(source, "a");
      }).toBeFunction();
    });
  });

  describe("get", () => {
    test("types", () => {
      expect.assertions(0);
      expectTypeOf(get).not.toBeAny();
      expectTypeOf(get).toBeFunction();
      // Erased: `T` -> `unknown`.
      expectTypeOf(get).parameters.toEqualTypeOf<[signal: ReadonlySignal<unknown>]>();
      expectTypeOf(get).returns.toBeUnknown();
      expectTypeOf(get<number>).parameters.toEqualTypeOf<[signal: ReadonlySignal<number>]>();
      expectTypeOf(get<number>).returns.toEqualTypeOf<number>();
      expectTypeOf((s: Signal<number>) => get(s)).returns.toEqualTypeOf<number>();
      expectTypeOf((s: full.Signal<number>) => {
        // @ts-expect-error - a full-tier signal is not a lite one
        get(s);
      }).toBeFunction();
    });
  });

  describe("set", () => {
    test("types", () => {
      expect.assertions(0);
      expectTypeOf(set).not.toBeAny();
      expectTypeOf(set).toBeFunction();
      // Erased: `T` -> `unknown`.
      expectTypeOf(set).parameters.toEqualTypeOf<
        [signal: AnySignal<unknown, unknown>, value: unknown]
      >();
      expectTypeOf(set).returns.toBeVoid();
      expectTypeOf(set).returns.not.toBeUndefined();
      expectTypeOf(set<number>).parameters.toEqualTypeOf<
        [signal: AnySignal<unknown, number>, value: number]
      >();
      expectTypeOf<AnySignal<number, number>>().toExtend<AnySignal<unknown, 1>>();
      expectTypeOf<AnySignal<number, 1>>().not.toExtend<AnySignal<number, number>>();
      expectTypeOf((a: Signal<"a" | "b">, b: Signal<"b" | "c">, choose: boolean) => {
        const signals: AnySignal<unknown, "b">[] = [a, b];
        set(signals[0], "b");
        set<"b">(choose ? a : b, "b");
        set<"b">(a, "b");
        // @ts-expect-error - "a" is not known to be accepted by every signal
        set(signals[0], "a");
        // @ts-expect-error - not every signal accepting "a" accepts "b"
        signals.push(signal<"a">("a"));
        // @ts-expect-error - unsafe widened write type
        set<"a" | "b">(choose ? a : b, "a");
        const obj = signal<{ a: number; b?: string }>({ a: 1 });
        // @ts-expect-error - excess property check stays intact
        set(obj, { a: 1, wrong: true });
      }).toBeFunction();
      expectTypeOf(
        (s: Signal<number>, maybe: Signal<number | undefined>, union: Signal<"x" | "y">) => {
          set(s, 2);
          // @ts-expect-error - the value must be the signal's type
          set(s, "2");
          set(maybe, undefined);
          set(union, "y");
          // @ts-expect-error - undefined does not widen the signal's type
          set(s, undefined);
          // @ts-expect-error - null does not widen the signal's type
          set(s, null);
          // @ts-expect-error - a union signal takes its members only
          set(union, "z");
        },
      ).toBeFunction();
      expectTypeOf((narrow: Signal<"a">) => {
        // @ts-expect-error - a writable alias cannot widen the value type
        const wide: Signal<"a" | "b"> = narrow;
        set(wide, "b");
        // @ts-expect-error - an explicit generic cannot widen the signal
        set<"a" | "b">(narrow, "b");
        // @ts-expect-error - a mapped type cannot bypass writable invariance
        const structural: Pick<Signal<"a" | "b">, keyof Signal<"a" | "b">> = narrow;
        set(structural, "b");
      }).toBeFunction();
    });
  });

  describe("trigger", () => {
    test("types", () => {
      expect.assertions(0);
      expectTypeOf(trigger).not.toBeAny();
      expectTypeOf(trigger).toBeFunction();
      // Erased: `T` -> `unknown`.
      expectTypeOf(trigger).parameters.toEqualTypeOf<[signal: AnySignal]>();
      expectTypeOf(trigger).returns.toBeVoid();
      expectTypeOf(trigger).returns.not.toBeUndefined();
      expectTypeOf(trigger<number[]>).parameters.toEqualTypeOf<[signal: AnySignal<number[]>]>();
      expectTypeOf<ReadonlySignal<number[]>>().not.toExtend<
        Parameters<typeof trigger<number[]>>[0]
      >();
      expectTypeOf((s: full.Signal<number[]>) => {
        // @ts-expect-error - a full-tier signal is not a lite one
        trigger(s);
      }).toBeFunction();
      expectTypeOf((source: Signal<"a"> | Signal<"b">, view: ReadonlySignal<"a" | "b">) => {
        trigger(source);
        trigger<"a" | "b">(source);
        const signals: AnySignal[] = [source, signal(1)];
        trigger(signals[0]);
        // @ts-expect-error - trigger needs the writable capability
        trigger(view);
        // @ts-expect-error - explicit trigger type must match the source value type
        trigger<number>(source);
      }).toBeFunction();
    });
  });

  describe("sub()", () => {
    test("types", () => {
      expect.assertions(0);
      expectTypeOf(sub).not.toBeAny();
      expectTypeOf(sub).toBeFunction();
      // Erased: `T` -> `unknown`.
      expectTypeOf(sub).parameters.toEqualTypeOf<
        [signal: ReadonlySignal<unknown>, fn: (value: unknown) => void]
      >();
      // `sub` returns an `Effect` handle, as in the full tier: `dispose` takes it
      expectTypeOf(sub).returns.toEqualTypeOf<Effect>();
      expectTypeOf(sub<number>).parameters.toEqualTypeOf<
        [signal: ReadonlySignal<number>, fn: (value: number) => void]
      >();
      expectTypeOf((s: Signal<number>) => {
        sub(s, (value) => {
          expectTypeOf(value).toEqualTypeOf<number>();
        });
        // @ts-expect-error - fn takes the signal's type
        sub(s, (_value: string) => {});
        dispose(sub(s, () => {}));
      }).toBeFunction();
    });
  });

  describe("Scheduler", () => {
    test("types", () => {
      expect.assertions(0);
      expectTypeOf<lite.Scheduler>().toEqualTypeOf<(run: () => void) => unknown>();
      // Not branded: one scheduler serves every tier
      expectTypeOf<lite.Scheduler>().toEqualTypeOf<full.Scheduler>();
      expectTypeOf(queueMicrotask).toExtend<lite.Scheduler>();
      expectTypeOf(requestAnimationFrame).toExtend<lite.Scheduler>();
      expectTypeOf(setTimeout).toExtend<lite.Scheduler>();
    });
  });

  describe("scheduledSub", () => {
    test("types", () => {
      expect.assertions(0);
      expectTypeOf(scheduledSub).not.toBeAny();
      expectTypeOf(scheduledSub).toBeFunction();
      // Erased: `T` -> `unknown`.
      expectTypeOf(scheduledSub).parameters.toEqualTypeOf<
        [
          signal: ReadonlySignal<unknown>,
          fn: (value: unknown) => void,
          schedule?: lite.Scheduler | undefined,
        ]
      >();
      // `scheduledSub` returns an `Effect` handle: `dispose` takes it
      expectTypeOf(scheduledSub).returns.toEqualTypeOf<Effect>();
      expectTypeOf(scheduledSub<number>).parameters.toEqualTypeOf<
        [
          signal: ReadonlySignal<number>,
          fn: (value: number) => void,
          schedule?: lite.Scheduler | undefined,
        ]
      >();
      expectTypeOf((s: Signal<number>, f: full.Signal<number>, view: ReadonlySignal<"a" | "b">) => {
        scheduledSub(view, (value) => {
          expectTypeOf(value).toEqualTypeOf<"a" | "b">();
        });
        scheduledSub(s, (value) => {
          expectTypeOf(value).toEqualTypeOf<number>();
        });
        scheduledSub(s, () => {}, requestAnimationFrame);
        // @ts-expect-error - fn takes the signal's type
        scheduledSub(s, (_value: string) => {});
        // @ts-expect-error - a full-tier signal is not a lite one
        scheduledSub(f, () => {});
        // @ts-expect-error - a scheduler is a function
        scheduledSub(s, () => {}, 16);
        dispose(scheduledSub(s, () => {}));
      }).toBeFunction();
    });
  });

  describe("dispose", () => {
    test("types", () => {
      expect.assertions(0);
      expectTypeOf(dispose).not.toBeAny();
      expectTypeOf(dispose).toBeFunction();
      expectTypeOf(dispose).parameters.toEqualTypeOf<[handle: Effect]>();
      expectTypeOf(dispose).returns.toBeVoid();
      expectTypeOf(dispose).returns.not.toBeUndefined();
      expectTypeOf<Effect>().not.toExtend<Signal<unknown>>();
      expectTypeOf<Effect>().not.toExtend<full.Effect>();
      expectTypeOf<full.Effect>().not.toExtend<Effect>();
      expectTypeOf((e: Effect, s: Signal<number>, f: full.Effect) => {
        dispose(e);
        // @ts-expect-error - a signal is not a handle returned by sub or scheduledSub
        dispose(s);
        // @ts-expect-error - a full-tier handle is not a lite one
        dispose(f);
      }).toBeFunction();
    });
  });

  describe("batch", () => {
    test("types", () => {
      expect.assertions(0);
      expectTypeOf(batch).not.toBeAny();
      expectTypeOf(batch).toBeFunction();
      // Erased: `T` -> `unknown`.
      expectTypeOf(batch).parameters.toEqualTypeOf<[fn: () => unknown]>();
      expectTypeOf(batch).returns.toBeUnknown();
      expectTypeOf(batch<number>).parameters.toEqualTypeOf<[fn: () => number]>();
      expectTypeOf(batch<number>).returns.toEqualTypeOf<number>();
      expectTypeOf((s: Signal<string>) => batch(() => get(s))).returns.toEqualTypeOf<string>();
    });
  });
});

describe("stage1/ultralite", () => {
  const { dispose, get, set, signal, sub } = ultralite;
  type AnySignal<T = unknown, W extends T = never> = ultralite.AnySignal<T, W>;
  type Signal<T> = ultralite.Signal<T>;
  type ReadonlySignal<T> = ultralite.ReadonlySignal<T>;
  type Effect = ultralite.Effect;

  describe("signal", () => {
    test("types", () => {
      expect.assertions(0);
      expectTypeOf(signal).not.toBeAny();
      expectTypeOf(signal).toBeFunction();
      // Erased: `T` -> `unknown`.
      expectTypeOf(signal).parameters.toEqualTypeOf<[value: unknown]>();
      expectTypeOf(signal).returns.toEqualTypeOf<Signal<unknown>>();
      expectTypeOf(signal<number>).parameters.toEqualTypeOf<[value: number]>();
      expectTypeOf(signal<number>).returns.toEqualTypeOf<Signal<number>>();
      expectTypeOf(() => signal(1)).returns.toEqualTypeOf<Signal<number>>();
      // `v` is the value as a plain field
      expectTypeOf<Pick<Signal<number>, "v">>().toEqualTypeOf<{ readonly v: number }>();
      expectTypeOf<Signal<number>>().not.toExtend<Signal<string>>();
      expectTypeOf<Signal<number>>().not.toExtend<Effect>();
      expectTypeOf<Signal<number>>().not.toExtend<full.Signal<number>>();
      expectTypeOf<Signal<number>>().not.toExtend<lite.Signal<number>>();
      expectTypeOf((s: Signal<number>) => {
        // @ts-expect-error - v is read-only; writes go through set
        s.v = 2;
      }).toBeFunction();
      expectTypeOf<Signal<"a">>().toExtend<ReadonlySignal<"a" | "b">>();
      expectTypeOf<ReadonlySignal<"a">>().toExtend<ReadonlySignal<"a" | "b">>();
      expectTypeOf<Pick<ReadonlySignal<number>, "v">>().toEqualTypeOf<{ readonly v: number }>();
      expectTypeOf<Signal<"a" | "b">>().not.toExtend<Signal<"a">>();
      expectTypeOf<ReadonlySignal<"a">>().not.toExtend<Signal<"a">>();
      expectTypeOf<AnySignal["v"]>().toBeUnknown();
      expectTypeOf<Signal<"a">>().toExtend<AnySignal<"a" | "b">>();
      expectTypeOf<AnySignal<"a">>().toExtend<AnySignal<string>>();
      expectTypeOf<AnySignal<number>>().toExtend<ReadonlySignal<number>>();
      expectTypeOf<ReadonlySignal<number>>().not.toExtend<AnySignal<number>>();
      expectTypeOf<AnySignal<number>>().not.toExtend<Signal<number>>();
      expectTypeOf<AnySignal>().not.toExtend<full.AnySignal>();
      expectTypeOf<full.AnySignal>().not.toExtend<AnySignal>();
      expectTypeOf((narrow: Signal<"a">) => {
        const signals: AnySignal[] = [narrow, signal(1)];
        const erased: AnySignal<string> = narrow;
        expectTypeOf(get(signals[0])).toBeUnknown();
        expectTypeOf(get(erased)).toEqualTypeOf<string>();
        // @ts-expect-error - the exact writable value type is not known
        set(erased, "b");
        // @ts-expect-error - a bound on the value type is not the exact type
        set<string>(erased, "b");
      }).toBeFunction();
      expectTypeOf<ReadonlySignal<number>>().not.toExtend<full.ReadonlySignal<number>>();
      expectTypeOf<full.ReadonlySignal<number>>().not.toExtend<ReadonlySignal<number>>();
      expectTypeOf<ultralite.ReadonlySignal<number>>().not.toExtend<lite.ReadonlySignal<number>>();
      expectTypeOf<ultralite.AnySignal>().not.toExtend<lite.AnySignal>();
      expectTypeOf((a: Signal<"a">, b: Signal<"b">, choose: boolean) => {
        const source = choose ? a : b;
        const view: ReadonlySignal<"a" | "b"> = source;
        const sources: ReadonlySignal<unknown>[] = [a, signal(1)];
        expectTypeOf(get(source)).toEqualTypeOf<"a" | "b">();
        expectTypeOf(get(view)).toEqualTypeOf<"a" | "b">();
        expectTypeOf(get(sources[0])).toBeUnknown();
        sub(view, (value) => {
          expectTypeOf(value).toEqualTypeOf<"a" | "b">();
        });
        sub(source, (_value: "a" | "b") => {});
        // @ts-expect-error - a readonly view cannot be written
        set(view, "b");
        // @ts-expect-error - cannot write a union of differently typed writable signals
        set(source, "a");
      }).toBeFunction();
    });
  });

  describe("get", () => {
    test("types", () => {
      expect.assertions(0);
      expectTypeOf(get).not.toBeAny();
      expectTypeOf(get).toBeFunction();
      // Erased: `T` -> `unknown`.
      expectTypeOf(get).parameters.toEqualTypeOf<[signal: ReadonlySignal<unknown>]>();
      expectTypeOf(get).returns.toBeUnknown();
      expectTypeOf(get<number>).parameters.toEqualTypeOf<[signal: ReadonlySignal<number>]>();
      expectTypeOf(get<number>).returns.toEqualTypeOf<number>();
      expectTypeOf((s: Signal<number>) => get(s)).returns.toEqualTypeOf<number>();
    });
  });

  describe("set", () => {
    test("types", () => {
      expect.assertions(0);
      expectTypeOf(set).not.toBeAny();
      expectTypeOf(set).toBeFunction();
      // Erased: `T` -> `unknown`.
      expectTypeOf(set).parameters.toEqualTypeOf<
        [signal: AnySignal<unknown, unknown>, value: unknown]
      >();
      expectTypeOf(set).returns.toBeVoid();
      expectTypeOf(set).returns.not.toBeUndefined();
      expectTypeOf(set<number>).parameters.toEqualTypeOf<
        [signal: AnySignal<unknown, number>, value: number]
      >();
      expectTypeOf<AnySignal<number, number>>().toExtend<AnySignal<unknown, 1>>();
      expectTypeOf<AnySignal<number, 1>>().not.toExtend<AnySignal<number, number>>();
      expectTypeOf((a: Signal<"a" | "b">, b: Signal<"b" | "c">, choose: boolean) => {
        const signals: AnySignal<unknown, "b">[] = [a, b];
        set(signals[0], "b");
        set<"b">(choose ? a : b, "b");
        set<"b">(a, "b");
        // @ts-expect-error - "a" is not known to be accepted by every signal
        set(signals[0], "a");
        // @ts-expect-error - not every signal accepting "a" accepts "b"
        signals.push(signal<"a">("a"));
        // @ts-expect-error - unsafe widened write type
        set<"a" | "b">(choose ? a : b, "a");
        const obj = signal<{ a: number; b?: string }>({ a: 1 });
        // @ts-expect-error - excess property check stays intact
        set(obj, { a: 1, wrong: true });
      }).toBeFunction();
      expectTypeOf(
        (s: Signal<number>, maybe: Signal<number | undefined>, union: Signal<"x" | "y">) => {
          set(s, 2);
          // @ts-expect-error - the value must be the signal's type
          set(s, "2");
          set(maybe, undefined);
          set(union, "y");
          // @ts-expect-error - undefined does not widen the signal's type
          set(s, undefined);
          // @ts-expect-error - null does not widen the signal's type
          set(s, null);
          // @ts-expect-error - a union signal takes its members only
          set(union, "z");
        },
      ).toBeFunction();
      expectTypeOf((narrow: Signal<"a">) => {
        // @ts-expect-error - a writable alias cannot widen the value type
        const wide: Signal<"a" | "b"> = narrow;
        set(wide, "b");
        // @ts-expect-error - an explicit generic cannot widen the signal
        set<"a" | "b">(narrow, "b");
        // @ts-expect-error - a mapped type cannot bypass writable invariance
        const structural: Pick<Signal<"a" | "b">, keyof Signal<"a" | "b">> = narrow;
        set(structural, "b");
      }).toBeFunction();
    });
  });

  describe("sub()", () => {
    test("types", () => {
      expect.assertions(0);
      expectTypeOf(sub).not.toBeAny();
      expectTypeOf(sub).toBeFunction();
      // Erased: `T` -> `unknown`.
      expectTypeOf(sub).parameters.toEqualTypeOf<
        [signal: ReadonlySignal<unknown>, fn: (value: unknown) => void]
      >();
      // `sub` returns an `Effect` handle, as in the full tier: `dispose` takes it
      expectTypeOf(sub).returns.toEqualTypeOf<Effect>();
      expectTypeOf(sub<number>).parameters.toEqualTypeOf<
        [signal: ReadonlySignal<number>, fn: (value: number) => void]
      >();
      expectTypeOf((s: Signal<number>) => {
        sub(s, (value) => {
          expectTypeOf(value).toEqualTypeOf<number>();
        });
        // @ts-expect-error - fn takes the signal's type
        sub(s, (_value: string) => {});
        dispose(sub(s, () => {}));
      }).toBeFunction();
    });
  });

  describe("dispose", () => {
    test("types", () => {
      expect.assertions(0);
      expectTypeOf(dispose).not.toBeAny();
      expectTypeOf(dispose).toBeFunction();
      expectTypeOf(dispose).parameters.toEqualTypeOf<[handle: Effect]>();
      expectTypeOf(dispose).returns.toBeVoid();
      expectTypeOf(dispose).returns.not.toBeUndefined();
      expectTypeOf<Effect>().not.toExtend<Signal<unknown>>();
      expectTypeOf<Effect>().not.toExtend<lite.Effect>();
      expectTypeOf<Effect>().not.toExtend<full.Effect>();
      expectTypeOf<full.Effect>().not.toExtend<Effect>();
      expectTypeOf((e: Effect, s: Signal<number>, f: full.Effect) => {
        dispose(e);
        // @ts-expect-error - a signal is no handle (though at runtime the handle is its signal)
        dispose(s);
        // @ts-expect-error - a full-tier handle is not an ultralite one
        dispose(f);
      }).toBeFunction();
    });
  });

  describe("batch", () => {
    test("types", () => {
      expect.assertions(0);
      expectTypeOf(ultralite).not.toHaveProperty("batch");
    });
  });
});
