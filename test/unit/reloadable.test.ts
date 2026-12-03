// What reloadable promises (src/composables/reloadable.ts: header comment). Run in both modes:
// `bun test` and `NODE_ENV=production bun test`.

import { describe, expect, expectTypeOf, spyOn, test } from "bun:test";
import { abortable } from "../../src/composables/abortable.ts";
import { type Reloadable, reloadable } from "../../src/composables/reloadable.ts";
import { IDLE, type Task, task, TaskStatus } from "../../src/composables/task.ts";
import {
  batch,
  computed,
  dispose,
  effect,
  get,
  scheduledEffect,
  scheduledSub,
  scope,
  set,
  signal,
  sub,
  untracked,
  within,
} from "../../src/signal.ts";
import { loader, noop, turn } from "../fixtures/async.ts";

// oxlint-disable-next-line node/no-process-env
const DEV = process.env.NODE_ENV !== "production";

describe("reloadable", () => {
  /** A reloadable that counts its calls, and an effect that calls `read` of it. */
  const counted = (
    read: (fn: () => void) => void,
  ): Disposable & { count: () => number; reload: () => void } => {
    let runs = 0;
    const fn = reloadable(() => {
      runs++;
    });
    const e = effect(() => {
      read(fn);
    });
    return {
      count: () => runs,
      reload: fn.reload,
      [Symbol.dispose]: () => {
        dispose(e);
      },
    };
  };

  /** A task of a reloadable load, in a scope that is disposed at the end of the block (`using`). */
  const loaded = (): Disposable & {
    t: Task<string>;
    reload: () => void;
    calls: ReturnType<typeof loader<number, string>>["calls"];
  } => {
    const { calls, load } = loader<number, string>();
    const fn = reloadable(() => abortable((abort) => load(1, abort)));
    let t!: Task<string>;
    const sc = scope(() => {
      t = task(fn);
    });
    return {
      t,
      reload: fn.reload,
      calls,
      [Symbol.dispose]: () => {
        dispose(sc);
      },
    };
  };

  test("types", () => {
    expect.assertions(0);
    expectTypeOf<Reloadable<"a">>().toExtend<Reloadable<string>>();
    expectTypeOf<Reloadable<string>>().not.toExtend<Reloadable<"a">>();
    expectTypeOf(() => reloadable(() => 1)).returns.toEqualTypeOf<Reloadable<number>>();
    expectTypeOf(() => task(reloadable(() => Promise.resolve(1)))).returns.toEqualTypeOf<
      Task<number>
    >();
    // A button's handler, whatever it is called with
    expectTypeOf<Reloadable<number>["reload"]>().toExtend<(event: Event) => void>();
  });

  test("returns what fn returns", () => {
    expect.assertions(1);
    expect(reloadable(() => "value")()).toBe("value");
  });

  test("reload runs an effect again", () => {
    expect.assertions(1);
    let runs = 0;
    const fn = reloadable(() => {
      runs++;
    });
    const e = effect(() => {
      fn();
    });
    fn.reload();
    dispose(e);
    expect(runs).toBe(2);
  });

  test("every reload runs it again", () => {
    expect.assertions(1);
    let runs = 0;
    const fn = reloadable(() => {
      runs++;
    });
    const e = effect(() => {
      fn();
    });
    fn.reload();
    fn.reload();
    dispose(e);
    expect(runs).toBe(3);
  });

  test("reload runs a computed again", () => {
    expect.assertions(1);
    let value = 1;
    const fn = reloadable(() => value);
    const c = computed(fn);
    const first = get(c);
    value = 2;
    fn.reload();
    expect([first, get(c)]).toEqual([1, 2]);
  });

  test("a reload keeps the value while it loads", async () => {
    expect.assertions(1);
    using l = loaded();
    await l.calls[0].resolve("a");
    l.reload();
    expect(l.t.v).toEqual({ status: TaskStatus.Pending, value: "a" });
  });

  test("a reload supersedes a load in flight", async () => {
    expect.assertions(1);
    using l = loaded();
    l.reload();
    await l.calls[1].resolve("new");
    await l.calls[0].resolve("old");
    expect(l.t.v).toEqual({ status: TaskStatus.Ready, value: "new" });
  });

  test("a reload after an error loads again", async () => {
    expect.assertions(1);
    using l = loaded();
    await l.calls[0].reject(new Error("x"));
    l.reload();
    await l.calls[1].resolve("a");
    expect(l.t.v).toEqual({ status: TaskStatus.Ready, value: "a" });
  });

  test("a reload of an idle task asks fn again", () => {
    expect.assertions(1);
    let ready = false;
    const fn = reloadable(() => (ready ? 1 : IDLE));
    let t!: Task<number>;
    const sc = scope(() => {
      t = task<number>(fn);
    });
    ready = true;
    fn.reload();
    dispose(sc);
    expect(t.v).toEqual({ status: TaskStatus.Ready, value: 1 });
  });

  test("a reload that fn makes does not run it again", () => {
    expect.assertions(1);
    let runs = 0;
    const fn = reloadable(() => {
      runs++;
      if (runs === 1) fn.reload();
    });
    const e = effect(() => {
      fn();
    });
    dispose(e);
    expect(runs).toBe(1);
  });

  test("fn's own inputs still run it", () => {
    expect.assertions(1);
    const id = signal(1);
    const told: number[] = [];
    const fn = reloadable(() => get(id));
    const e = effect(() => {
      told.push(fn());
    });
    set(id, 2);
    dispose(e);
    expect(told).toEqual([1, 2]);
  });

  test("two reloads in a batch are one run", () => {
    expect.assertions(1);
    using l = loaded();
    batch(() => {
      l.reload();
      l.reload();
    });
    expect(l.calls.length).toBe(2);
  });

  test("a reload after disposal loads nothing", () => {
    expect.assertions(1);
    const l = loaded();
    l[Symbol.dispose]();
    l.reload();
    expect(l.calls.length).toBe(1);
  });

  test("an fn that throws can be reloaded", () => {
    expect.assertions(1);
    let fail = true;
    const fn = reloadable(() => {
      if (fail) throw new Error("x");
      return "value";
    });
    let t!: Task<string>;
    const sc = scope(() => {
      t = task(fn);
    });
    fail = false;
    fn.reload();
    dispose(sc);
    expect(t.v).toEqual({ status: TaskStatus.Ready, value: "value" });
  });

  test("a reload runs every tracked caller", () => {
    expect.assertions(1);
    const told: string[] = [];
    const fn = reloadable(noop);
    const sc = scope(() => {
      for (const name of ["a", "b"]) {
        effect(() => {
          fn();
          told.push(name);
        });
      }
    });
    fn.reload();
    dispose(sc);
    expect(told).toEqual(["a", "b", "a", "b"]);
  });

  test("a reload leaves another reloadable's tracked callers alone", () => {
    expect.assertions(1);
    using a = counted((fn) => {
      fn();
    });
    using b = counted((fn) => {
      fn();
    });
    a.reload();
    expect([a.count(), b.count()]).toEqual([2, 1]);
  });

  test.each(["inner", "outer"] as const)("nested, the %s one's reload runs the caller", (which) => {
    expect.assertions(1);
    let runs = 0;
    const inner = reloadable(noop);
    const outer = reloadable(() => {
      inner();
      runs++;
    });
    const e = effect(outer);
    (which === "inner" ? inner : outer).reload();
    dispose(e);
    expect(runs).toBe(2);
  });

  test("a write of an input and a reload in a batch are one run", () => {
    expect.assertions(1);
    const id = signal(1);
    const told: number[] = [];
    const fn = reloadable(() => {
      told.push(get(id));
    });
    const e = effect(fn);
    batch(() => {
      set(id, 2);
      fn.reload();
    });
    dispose(e);
    expect(told).toEqual([1, 2]);
  });

  test("a reload before the first caller runs nothing later", () => {
    expect.assertions(1);
    let runs = 0;
    const fn = reloadable(() => {
      runs++;
    });
    fn.reload();
    const e = effect(fn);
    dispose(e);
    expect(runs).toBe(1);
  });

  test("a reload that a computed's equal value stops runs no subscriber of the computed", () => {
    expect.assertions(1);
    let runs = 0;
    const fn = reloadable(() => "same");
    const c = computed(fn);
    const e = effect(() => {
      get(c);
      runs++;
    });
    fn.reload();
    dispose(e);
    expect(runs).toBe(1);
  });

  test("a run that no longer calls it is not run by its reload", () => {
    expect.assertions(1);
    const on = signal(true);
    let runs = 0;
    const fn = reloadable(noop);
    const e = effect(() => {
      runs++;
      if (get(on)) fn();
    });
    set(on, false);
    fn.reload();
    dispose(e);
    expect(runs).toBe(2);
  });

  test("a reload runs a scheduledEffect at its time", () => {
    expect.assertions(1);
    let runs = 0;
    const waiting: (() => void)[] = [];
    const fn = reloadable(() => {
      runs++;
    });
    const e = scheduledEffect(fn, (run) => waiting.push(run));
    fn.reload();
    const before = runs;
    waiting[0]?.();
    dispose(e);
    expect([before, runs]).toEqual([1, 2]);
  });

  test("a reload aborts the load in flight", () => {
    expect.assertions(1);
    const abortSignals: AbortSignal[] = [];
    const fn = reloadable(() =>
      abortable((abort) => {
        abortSignals.push(abort);
        return Promise.withResolvers<string>().promise;
      }),
    );
    const sc = scope(() => {
      task(fn);
    });
    fn.reload();
    const aborted = abortSignals.map((s) => s.aborted);
    dispose(sc);
    expect(aborted).toEqual([true, false]);
  });

  test("works without its object", () => {
    expect.assertions(1);
    let runs = 0;
    const fn = reloadable(() => {
      runs++;
    });
    const { reload } = fn;
    const e = effect(fn);
    reload();
    dispose(e);
    expect(runs).toBe(2);
  });

  // Development builds warn of the loop this could be
  test.serial("a reload from a subscriber to the task loads again", async () => {
    expect.assertions(1);
    using _ = spyOn(console, "warn").mockImplementation(noop);
    let loads = 0;
    const fn = reloadable(() => Promise.resolve(++loads));
    let t!: Task<number>;
    const sc = scope(() => {
      t = task(fn);
      effect(() => {
        if (get(t).value === 1 && t.v.status === TaskStatus.Ready) fn.reload();
      });
    });
    await turn();
    dispose(sc);
    expect(t.v).toEqual({ status: TaskStatus.Ready, value: 2 });
  });

  // Development builds warn (below)
  test.serial("trap: called inside untracked, its reload runs nothing", () => {
    expect.assertions(1);
    using _ = spyOn(console, "warn").mockImplementation(noop);
    using l = counted((fn) => {
      untracked(fn);
    });
    l.reload();
    expect(l.count()).toBe(1);
  });

  test("with untracked inside fn, its reload runs the caller", () => {
    expect.assertions(1);
    let runs = 0;
    const fn = reloadable(() => {
      untracked(() => {
        runs++;
      });
    });
    const e = effect(fn);
    fn.reload();
    dispose(e);
    expect(runs).toBe(2);
  });

  test.if(DEV)("a reload in a computed throws", () => {
    expect.assertions(1);
    const fn = reloadable(noop);
    const c = computed(() => {
      fn.reload();
    });
    expect(() => {
      get(c);
    }).toThrow("stage1: set inside a computed");
  });

  test.serial.if(DEV)("a reload that a task's fn makes warns", () => {
    expect.assertions(1);
    using warn = spyOn(console, "warn").mockImplementation(noop);
    const fn: Reloadable<number> = reloadable(() => {
      fn.reload();
      return 1;
    });
    const sc = scope(() => {
      task(fn);
    });
    dispose(sc);
    expect(warn.mock.calls.flat()).toEqual([
      "stage1: a task's fn wrote a signal it had read; that write does not run it again (write to it in a sub callback for that signal)",
    ]);
  });

  // 200 and a bound: a single object's collection is not certain
  test("a caller that is disposed can be collected while reload is held", async () => {
    expect.assertions(1);
    const held: (() => void)[] = [];
    const refs: WeakRef<object>[] = [];
    const one = (): void => {
      const big = {};
      refs.push(new WeakRef(big));
      const fn = reloadable(noop);
      held.push(fn.reload);
      dispose(
        effect(() => {
          fn();
          noop.call(big);
        }),
      );
    };
    for (let i = 0; i < 200; i++) one();
    await turn();
    Bun.gc(true);
    await turn();
    Bun.gc(true);
    expect([held.length, refs.filter((ref) => ref.deref()).length < 20]).toEqual([200, true]);
  });

  describe("development checks", () => {
    const INERT =
      "stage1: reload of what was only called untracked; it runs nothing (call it in a task, effect, or computed)";

    /** What two reloads of what `use` called (or did not) warn of. */
    const warned = async (use: (fn: Reloadable<number>) => void): Promise<unknown[]> => {
      using warn = spyOn(console, "warn").mockImplementation(noop);
      const fn = reloadable(() => 1);
      const sc = scope(() => {
        use(fn);
      });
      await turn();
      // What the calls themselves warn of (a `defer` call after an `await`, say) is not the question
      warn.mockClear();
      fn.reload();
      fn.reload();
      const said = warn.mock.calls.flat() as unknown[];
      dispose(sc);
      return said;
    };

    // An owner, or none, says nothing of it: most of these have one
    const UNTRACKED: [string, (fn: Reloadable<number>) => void][] = [
      [
        "in a scope's body",
        (fn) => {
          fn();
        },
      ],
      [
        "in a subscription's callback",
        (fn) => {
          sub(signal(1), () => {
            fn();
          });
        },
      ],
      [
        "in a scheduled subscription's callback",
        (fn) => {
          scheduledSub(signal(1), () => {
            fn();
          });
        },
      ],
      [
        "inside untracked, in a task",
        (fn) => {
          task(() => untracked(fn));
        },
      ],
      [
        "inside untracked, in an effect",
        (fn) => {
          effect(() => {
            untracked(fn);
          });
        },
      ],
      [
        "inside within",
        (fn) => {
          within(scope(noop), fn);
        },
      ],
      [
        "after an await",
        (fn) => {
          task(async () => {
            await Promise.resolve();
            return fn();
          });
        },
      ],
      [
        "in a timer",
        (fn) => {
          queueMicrotask(() => {
            fn();
          });
        },
      ],
    ];
    test.serial.if(DEV).each(UNTRACKED)(
      "called %s alone, its reload warns, once",
      async (_where, use) => {
        expect.assertions(1);
        expect(await warned(use)).toStrictEqual([INERT]);
      },
    );

    const TRACKED: [string, (fn: Reloadable<number>) => void][] = [
      ["never called", noop],
      [
        "called in a task",
        (fn) => {
          task(fn);
        },
      ],
      [
        "called in an effect",
        (fn) => {
          effect(() => {
            fn();
          });
        },
      ],
      [
        "called in a computed",
        (fn) => {
          get(computed(fn));
        },
      ],
      [
        "called in a scheduledEffect",
        (fn) => {
          scheduledEffect(() => {
            fn();
          });
        },
      ],
      [
        "called in a task that is idle",
        (fn) => {
          task(() => {
            fn();
            return IDLE;
          });
        },
      ],
      [
        "called in a task whose fn throws",
        (fn) => {
          task(() => {
            fn();
            throw new Error("x");
          });
        },
      ],
      [
        "called in a batch, in a task",
        (fn) => {
          batch(() => {
            task(fn);
          });
        },
      ],
      [
        "called untracked, then in a task",
        (fn) => {
          fn();
          task(fn);
        },
      ],
      [
        "called in a task, then untracked",
        (fn) => {
          task(fn);
          fn();
        },
      ],
      [
        "called in an effect that has ended, then untracked",
        (fn) => {
          dispose(
            effect(() => {
              fn();
            }),
          );
          fn();
        },
      ],
      [
        "called in an effect that has ended",
        (fn) => {
          dispose(
            effect(() => {
              fn();
            }),
          );
        },
      ],
    ];
    test.serial.if(DEV).each(TRACKED)("%s, its reload does not warn", async (_where, use) => {
      expect.assertions(1);
      expect(await warned(use)).toStrictEqual([]);
    });

    test.serial.if(DEV)(
      "a computed that nothing owns, called in it, its reload does not warn",
      () => {
        expect.assertions(1);
        using warn = spyOn(console, "warn").mockImplementation(noop);
        const fn = reloadable(() => 1);
        const c = computed(fn);
        get(c);
        fn.reload();
        expect(warn.mock.calls).toStrictEqual([]);
      },
    );

    test.serial.if(DEV)("a call after the warning warns again", () => {
      expect.assertions(1);
      using warn = spyOn(console, "warn").mockImplementation(noop);
      const fn = reloadable(() => 1);
      for (let i = 0; i < 2; i++) {
        fn();
        fn.reload();
      }
      expect(warn.mock.calls.flat()).toStrictEqual([INERT, INERT]);
    });
  });
});
