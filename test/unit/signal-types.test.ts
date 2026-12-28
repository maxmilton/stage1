// Type contracts of the signal core's public API (the runtime behaviour is in signal.test.ts and
// signal-mechanisms.test.ts; list's types are in reconcile.test.ts).
// DOMAIN-01 in docs/internals/signal-semantics.md: static API shape and negative typing examples, checked by
// the repository's type-checking gate as well as the runtime test runner.
// oxlint-disable typescript/no-invalid-void-type

import { describe, expect, expectTypeOf, test } from "bun:test";
import {
  type AnySignal,
  batch,
  type Computed,
  computed,
  defer,
  dispose,
  type Effect,
  effect,
  get,
  owner,
  type ReadonlySignal,
  scheduledEffect,
  scheduledSub,
  type Scheduler,
  type Scope,
  scope,
  set,
  type Signal,
  signal,
  type Source,
  sub,
  trigger,
  untracked,
  within,
} from "../../src/signal.ts";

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
    // `v` is the value as a plain field: the untracked read
    expectTypeOf<Pick<Signal<number>, "v">>().toEqualTypeOf<{ readonly v: number }>();
    expectTypeOf<Signal<number>>().not.toExtend<Signal<string>>();
    expectTypeOf<Signal<number>>().not.toExtend<Computed<number>>();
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
    expectTypeOf<keyof Computed<number>>().toExtend<symbol>();
    expectTypeOf((source: Computed<string>) => {
      const alias: Omit<Computed<string>, "t"> = source;
      expectTypeOf(get(alias)).toEqualTypeOf<string>();
      // @ts-expect-error - omitting the old phantom property must not erase the outcome type
      get<number>(alias);
    }).toBeFunction();
    expectTypeOf<Computed<number>>().not.toExtend<Signal<number>>();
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
    expectTypeOf<Source<number>>().toEqualTypeOf<ReadonlySignal<number> | Computed<number>>();
    expectTypeOf<Source<"a">>().toExtend<Source<string>>();
    expectTypeOf((source: Source<number>) => {
      expectTypeOf(get(source)).toEqualTypeOf<number>();
      sub(source, (value) => {
        expectTypeOf(value).toEqualTypeOf<number>();
      });
      // @ts-expect-error - a computed has no untracked field
      expectTypeOf(source.v).toBeNumber();
      // @ts-expect-error - a source grants no writes
      set(source, 1);
      // @ts-expect-error - a source cannot be triggered
      trigger(source);
      // @ts-expect-error - a source need not be disposable
      dispose(source);
    }).toBeFunction();
    expectTypeOf((s: Signal<number>) => get(s)).returns.toEqualTypeOf<number>();
    expectTypeOf((c: Computed<string>) => get(c)).returns.toEqualTypeOf<string>();
    expectTypeOf((source: ReadonlySignal<number> | Computed<string>) =>
      get<number | string>(source),
    ).returns.toEqualTypeOf<number | string>();
    expectTypeOf((e: Effect) => {
      // @ts-expect-error - an effect has no value
      get(e);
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
      (
        s: Signal<number>,
        maybe: Signal<number | undefined>,
        union: Signal<"x" | "y">,
        c: Computed<number>,
      ) => {
        set(s, 2);
        // @ts-expect-error - a computed is not writable
        set(c, 2);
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
    expectTypeOf((image: AnySignal<Uint8Array>) => {
      image.v[0] = 1;
      trigger(image);
      // @ts-expect-error - a tool may edit the buffer in place but cannot replace it
      set(image, new Uint8Array(1));
    }).toBeFunction();
    expectTypeOf<ReadonlySignal<number[]>>().not.toExtend<
      Parameters<typeof trigger<number[]>>[0]
    >();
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
    expectTypeOf((s: Signal<number[]>, c: Computed<number[]>) => {
      trigger(s);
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
  });
});

describe("Scheduler", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf<Scheduler>().toEqualTypeOf<(run: () => void) => unknown>();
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
    // An effect's handle: dispose and within take it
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
    expectTypeOf((s: Signal<number>, c: Computed<string>, view: ReadonlySignal<"a" | "b">) => {
      scheduledSub(view, (value) => {
        expectTypeOf(value).toEqualTypeOf<"a" | "b">();
      });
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
      dispose(scheduledSub(s, () => {}));
    }).toBeFunction();
    expectTypeOf((source: ReadonlySignal<number> | Computed<string>) => {
      scheduledSub<number | string>(source, (value) => {
        expectTypeOf(value).toEqualTypeOf<number | string>();
      });
    }).toBeFunction();
  });
});

describe("scope", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf(scope).not.toBeAny();
    expectTypeOf(scope).toBeFunction();
    // The function's result is its cleanup: a function or nothing
    expectTypeOf(scope).parameters.toEqualTypeOf<[fn: () => void | (() => void)]>();
    expectTypeOf(scope).returns.toEqualTypeOf<Scope>();
    expectTypeOf(() => {
      scope(() => {});
      scope(() => () => {});
      // @ts-expect-error - a result that is not a function is no cleanup
      scope(() => 1);
      // @ts-expect-error - nor is a promise
      scope(async () => {});
    }).toBeFunction();
    expectTypeOf<Scope>().not.toExtend<Signal<unknown>>();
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

describe("defer", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf(defer).not.toBeAny();
    expectTypeOf(defer).toBeFunction();
    expectTypeOf(defer).parameters.toEqualTypeOf<[fn: () => void]>();
    expectTypeOf(defer).returns.toBeVoid();
    expectTypeOf(defer).returns.not.toBeUndefined();
  });
});

describe("dispose", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf(dispose).not.toBeAny();
    expectTypeOf(dispose).toBeFunction();
    expectTypeOf(dispose).parameters.toEqualTypeOf<[handle: Effect | Scope | Computed<unknown>]>();
    expectTypeOf(dispose).returns.toBeVoid();
    expectTypeOf(dispose).returns.not.toBeUndefined();
    // Opt-in (examples/disposable, typed in a program of its own): handles are not Disposable
    expectTypeOf<Effect | Scope | Computed<number>>().not.toExtend<Disposable>();
    expectTypeOf((e: Effect, s: Scope, c: Computed<number>, v: Signal<number>) => {
      dispose(e);
      dispose(s);
      dispose(c);
      // @ts-expect-error - a signal owns nothing and is never disposed
      dispose(v);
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

describe("owner", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf(owner).not.toBeAny();
    expectTypeOf(owner).toBeFunction();
    expectTypeOf(owner).parameters.toEqualTypeOf<[]>();
    expectTypeOf(owner).returns.not.toBeAny();
    expectTypeOf(owner).returns.not.toBeNever();
    // Nothing owns at top level
    expectTypeOf(owner).returns.toEqualTypeOf<Effect | Scope | undefined>();
  });
});

describe("within", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf(within).not.toBeAny();
    expectTypeOf(within).toBeFunction();
    // Erased: `T` -> `unknown`.
    expectTypeOf(within).parameters.toEqualTypeOf<[handle: Effect | Scope, fn: () => unknown]>();
    expectTypeOf(within).returns.not.toBeAny();
    expectTypeOf(within).returns.not.toBeNever();
    expectTypeOf(within).returns.toBeUnknown();
    expectTypeOf(within<number>).parameters.toEqualTypeOf<
      [handle: Effect | Scope, fn: () => number]
    >();
    expectTypeOf(within<number>).returns.not.toBeAny();
    expectTypeOf(within<number>).returns.not.toBeNever();
    // Undefined: the owner was disposed, so fn did not run
    expectTypeOf(within<number>).returns.toEqualTypeOf<number | undefined>();
    expectTypeOf((o: Scope, s: Signal<string>) => within(o, () => get(s))).returns.toEqualTypeOf<
      string | undefined
    >();
    expectTypeOf((e: Effect, o: Scope, c: Computed<number>, v: Signal<number>) => {
      within(e, () => {});
      within(o, () => {});
      // @ts-expect-error - a computed owns nothing
      within(c, () => {});
      // @ts-expect-error - nor does a signal
      within(v, () => {});
      // @ts-expect-error - owner() can be undefined: no owner to create under
      within(owner(), () => {});
    }).toBeFunction();
  });
});
