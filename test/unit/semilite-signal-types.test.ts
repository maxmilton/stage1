// Type contracts of stage1/semilite's signal APIs (its runtime behaviour is in
// semilite-signal.test.ts, lite-contract.test.ts and signal-scheduled.test.ts). Its `Signal`,
// `Computed` and `Effect` are branded as the full tier's are, with brands of its own, so a signal or
// handle of another tier is not accepted.

// The effect callback's type has `void | (() => void)`, as the API does.
// oxlint-disable typescript/no-invalid-void-type

import { describe, expect, expectTypeOf, test } from "bun:test";
import type * as lite from "../../src/lite/signal.ts";
import * as semilite from "../../src/semilite/signal.ts";
import type * as full from "../../src/signal.ts";

const {
  batch,
  computed,
  dispose,
  effect,
  get,
  scheduledEffect,
  scheduledSub,
  set,
  signal,
  sub,
  trigger,
  untracked,
} = semilite;
type AnySignal<T = unknown, W extends T = never> = semilite.AnySignal<T, W>;
type Signal<T> = semilite.Signal<T>;
type ReadonlySignal<T> = semilite.ReadonlySignal<T>;
type Computed<T> = semilite.Computed<T>;
type Effect = semilite.Effect;
type Scheduler = semilite.Scheduler;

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
    expectTypeOf<Signal<number>>().not.toExtend<lite.Signal<number>>();
    expectTypeOf<lite.Signal<number>>().not.toExtend<Signal<number>>();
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
    expectTypeOf<AnySignal>().not.toExtend<lite.AnySignal>();
    expectTypeOf<ReadonlySignal<number>>().not.toExtend<full.ReadonlySignal<number>>();
    expectTypeOf<ReadonlySignal<number>>().not.toExtend<lite.ReadonlySignal<number>>();
    expectTypeOf<lite.ReadonlySignal<number>>().not.toExtend<ReadonlySignal<number>>();
    expectTypeOf((a: Signal<"a">, b: Signal<"b">, choose: boolean) => {
      const source = choose ? a : b;
      const view: ReadonlySignal<"a" | "b"> = source;
      const sources: ReadonlySignal<unknown>[] = [a, signal(1)];
      expectTypeOf(get(source)).toEqualTypeOf<"a" | "b">();
      expectTypeOf(get(view)).toEqualTypeOf<"a" | "b">();
      expectTypeOf(get(sources[0])).toBeUnknown();
      // @ts-expect-error - a readonly view cannot be written
      set(view, "b");
      // @ts-expect-error - cannot write a union of differently typed writable signals
      set(source, "a");
    }).toBeFunction();
  });
});

describe("computed", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf(computed).not.toBeAny();
    expectTypeOf(computed).toBeFunction();
    // Erased: `T` -> `unknown`.
    expectTypeOf(computed).parameters.toEqualTypeOf<[fn: () => unknown]>();
    expectTypeOf(computed).returns.toEqualTypeOf<Computed<unknown>>();
    expectTypeOf(computed<number>).parameters.toEqualTypeOf<[fn: () => number]>();
    expectTypeOf(computed<number>).returns.toEqualTypeOf<Computed<number>>();
    expectTypeOf(() => computed(() => 1)).returns.toEqualTypeOf<Computed<number>>();
    expectTypeOf<Computed<number>>().not.toExtend<Computed<string>>();
    expectTypeOf<Computed<"a">>().toExtend<Computed<string>>();
    // Opaque: an unread or failed computed holds no value to read (read it with get)
    expectTypeOf<keyof Computed<number>>().toExtend<symbol>();
    expectTypeOf<Computed<number>>().not.toExtend<ReadonlySignal<number>>();
    expectTypeOf<Computed<number>>().not.toExtend<Signal<number>>();
    expectTypeOf<Computed<number>>().not.toExtend<full.Computed<number>>();
    expectTypeOf<full.Computed<number>>().not.toExtend<Computed<number>>();
  });
});

describe("get", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf(get).not.toBeAny();
    expectTypeOf(get).toBeFunction();
    // Erased: `T` -> `unknown`.
    expectTypeOf(get).parameters.toEqualTypeOf<
      [source: ReadonlySignal<unknown> | Computed<unknown>]
    >();
    expectTypeOf(get).returns.toBeUnknown();
    expectTypeOf(get<number>).parameters.toEqualTypeOf<
      [source: ReadonlySignal<number> | Computed<number>]
    >();
    expectTypeOf(get<number>).returns.toEqualTypeOf<number>();
    expectTypeOf<semilite.Source<number>>().toEqualTypeOf<
      ReadonlySignal<number> | Computed<number>
    >();
    expectTypeOf<semilite.Source<number>>().not.toExtend<full.Source<number>>();
    expectTypeOf((source: semilite.Source<number>) => get(source)).returns.toEqualTypeOf<number>();
    expectTypeOf((s: Signal<number>) => get(s)).returns.toEqualTypeOf<number>();
    expectTypeOf((c: Computed<string>) => get(c)).returns.toEqualTypeOf<string>();
    expectTypeOf((source: ReadonlySignal<number> | Computed<string>) =>
      get<number | string>(source),
    ).returns.toEqualTypeOf<number | string>();
    expectTypeOf((e: Effect, f: full.Signal<number>, l: lite.Signal<number>) => {
      // @ts-expect-error - an effect has no value
      get(e);
      // @ts-expect-error - a full-tier signal is not a semilite one
      get(f);
      // @ts-expect-error - a lite signal is not a semilite one
      get(l);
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
    expectTypeOf((answer: Signal<string | undefined>) => {
      const output: AnySignal<unknown, string> = answer;
      set(output, "yes");
      // @ts-expect-error - this view only accepts strings
      set(output, undefined);
    }).toBeFunction();
    expectTypeOf(set<number>).parameters.toEqualTypeOf<
      [signal: AnySignal<unknown, number>, value: number]
    >();
    expectTypeOf((a: Signal<"a" | "b">, b: Signal<"b" | "c">, choose: boolean) => {
      const signals: AnySignal<unknown, "b">[] = [a, b];
      set(signals[0], "b");
      set<"b">(choose ? a : b, "b");
      // @ts-expect-error - "a" is not known to be accepted by every signal
      set(signals[0], "a");
      // @ts-expect-error - unsafe widened write type
      set<"a" | "b">(choose ? a : b, "a");
    }).toBeFunction();
    expectTypeOf((s: Signal<number>, maybe: Signal<number | undefined>, c: Computed<number>) => {
      set(s, 2);
      set(maybe, undefined);
      // @ts-expect-error - the value must be the signal's type
      set(s, "2");
      // @ts-expect-error - undefined does not widen the signal's type
      set(s, undefined);
      // @ts-expect-error - a computed is not written
      set(c, 2);
    }).toBeFunction();
    expectTypeOf((narrow: Signal<"a">) => {
      // @ts-expect-error - a writable alias cannot widen the value type
      const wide: Signal<"a" | "b"> = narrow;
      set(wide, "b");
      // @ts-expect-error - an explicit generic cannot widen the signal
      set<"a" | "b">(narrow, "b");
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
    expectTypeOf((s: Signal<number[]>, view: ReadonlySignal<number[]>, c: Computed<number[]>) => {
      trigger(s);
      // @ts-expect-error - trigger needs the writable capability
      trigger(view);
      // @ts-expect-error - a computed is not a signal: it is not written
      trigger(c);
    }).toBeFunction();
  });
});

describe("effect", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf(effect).not.toBeAny();
    expectTypeOf(effect).toBeFunction();
    // The function's result is its cleanup: a function or nothing
    expectTypeOf(effect).parameters.toEqualTypeOf<[fn: () => void | (() => void)]>();
    expectTypeOf(effect).returns.toEqualTypeOf<Effect>();
    expectTypeOf(() => {
      effect(() => {});
      effect(() => () => {});
      // @ts-expect-error - a result that is not a function is no cleanup
      effect(() => 1);
      // @ts-expect-error - nor is a promise
      effect(async () => {});
    }).toBeFunction();
    expectTypeOf<Effect>().not.toExtend<Signal<unknown>>();
    expectTypeOf<Effect>().not.toExtend<full.Effect>();
    expectTypeOf<Effect>().not.toExtend<lite.Effect>();
    expectTypeOf<lite.Effect>().not.toExtend<Effect>();
  });
});

describe("sub()", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf(sub).not.toBeAny();
    expectTypeOf(sub).toBeFunction();
    // Erased: `T` -> `unknown`.
    expectTypeOf(sub).parameters.toEqualTypeOf<
      [source: ReadonlySignal<unknown> | Computed<unknown>, fn: (value: unknown) => void]
    >();
    // `sub` returns an `Effect` handle: `dispose` takes it
    expectTypeOf(sub).returns.toEqualTypeOf<Effect>();
    expectTypeOf(sub<number>).parameters.toEqualTypeOf<
      [source: ReadonlySignal<number> | Computed<number>, fn: (value: number) => void]
    >();
    expectTypeOf((s: Signal<number>, c: Computed<string>) => {
      sub(s, (value) => {
        expectTypeOf(value).toEqualTypeOf<number>();
      });
      sub(c, (value) => {
        expectTypeOf(value).toEqualTypeOf<string>();
      });
      // @ts-expect-error - fn takes the source's type
      sub(s, (_value: string) => {});
      dispose(sub(s, () => {}));
    }).toBeFunction();
    expectTypeOf((source: ReadonlySignal<number> | Computed<string>) => {
      sub<number | string>(source, (value) => {
        expectTypeOf(value).toEqualTypeOf<number | string>();
      });
    }).toBeFunction();
  });
});

describe("Scheduler", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf<Scheduler>().toEqualTypeOf<(run: () => void) => unknown>();
    // Not branded: one scheduler serves every tier
    expectTypeOf<Scheduler>().toEqualTypeOf<full.Scheduler>();
    expectTypeOf(queueMicrotask).toExtend<Scheduler>();
    expectTypeOf(requestAnimationFrame).toExtend<Scheduler>();
    expectTypeOf(setTimeout).toExtend<Scheduler>();
  });
});

describe("scheduledEffect", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf(scheduledEffect).not.toBeAny();
    expectTypeOf(scheduledEffect).toBeFunction();
    expectTypeOf(scheduledEffect).parameters.toEqualTypeOf<
      [fn: () => void | (() => void), schedule?: Scheduler | undefined]
    >();
    expectTypeOf(scheduledEffect).returns.toEqualTypeOf<Effect>();
    expectTypeOf(() => {
      scheduledEffect(() => {});
      scheduledEffect(() => () => {}, requestAnimationFrame);
      // @ts-expect-error - a result that is not a function is no cleanup
      scheduledEffect(() => 1);
      // @ts-expect-error - nor is a promise
      scheduledEffect(async () => {});
      // @ts-expect-error - a scheduler is a function
      scheduledEffect(() => {}, 16);
      dispose(scheduledEffect(() => {}, setTimeout));
    }).toBeFunction();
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
        source: ReadonlySignal<unknown> | Computed<unknown>,
        fn: (value: unknown) => void,
        schedule?: Scheduler | undefined,
      ]
    >();
    expectTypeOf(scheduledSub).returns.toEqualTypeOf<Effect>();
    expectTypeOf(scheduledSub<number>).parameters.toEqualTypeOf<
      [
        source: ReadonlySignal<number> | Computed<number>,
        fn: (value: number) => void,
        schedule?: Scheduler | undefined,
      ]
    >();
    expectTypeOf((s: Signal<number>, c: Computed<string>) => {
      scheduledSub(s, (value) => {
        expectTypeOf(value).toEqualTypeOf<number>();
      });
      scheduledSub(
        c,
        (value) => {
          expectTypeOf(value).toEqualTypeOf<string>();
        },
        requestAnimationFrame,
      );
      // @ts-expect-error - fn takes the source's type
      scheduledSub(s, (_value: string) => {});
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
    expectTypeOf(dispose).parameters.toEqualTypeOf<[handle: Effect | Computed<unknown>]>();
    expectTypeOf(dispose).returns.toBeVoid();
    expectTypeOf(dispose).returns.not.toBeUndefined();
    expectTypeOf(
      (e: Effect, c: Computed<number>, v: Signal<number>, f: full.Effect, l: lite.Effect) => {
        dispose(e);
        dispose(c);
        // @ts-expect-error - a signal is never disposed
        dispose(v);
        // @ts-expect-error - a full-tier handle is not a semilite one
        dispose(f);
        // @ts-expect-error - a lite handle is not a semilite one
        dispose(l);
      },
    ).toBeFunction();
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

describe("untracked", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf(untracked).not.toBeAny();
    expectTypeOf(untracked).toBeFunction();
    // Erased: `T` -> `unknown`.
    expectTypeOf(untracked).parameters.toEqualTypeOf<[fn: () => unknown]>();
    expectTypeOf(untracked).returns.toBeUnknown();
    expectTypeOf(untracked<number>).parameters.toEqualTypeOf<[fn: () => number]>();
    expectTypeOf(untracked<number>).returns.toEqualTypeOf<number>();
    expectTypeOf((s: Signal<string>) => untracked(() => get(s))).returns.toEqualTypeOf<string>();
  });
});
