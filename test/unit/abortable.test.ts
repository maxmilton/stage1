// What abortable promises (src/composables/abortable.ts: header comment and JSDoc; README "Async
// data"). Loads are settled by hand. bun test fails the running test on an unhandled rejection (Bun
// 1.4.5), so every test also checks that it leaves none; that a failed load nobody handles is
// reported is observed in a subprocess. Run in both modes: `bun test` and
// `NODE_ENV=production bun test`.

// then(ok, err) is how the promise is meant to be used:
// oxlint-disable promise/prefer-await-to-then promise/prefer-await-to-callbacks
// oxlint-disable promise/prefer-catch unicorn/no-thenable
// Handlers push, and noop takes any value; the types test calls for what does not compile:
// oxlint-disable typescript/strict-void-return typescript/no-confusing-void-expression

import { describe, expect, expectTypeOf, spyOn, test } from "bun:test";
import { abortable } from "../../src/composables/abortable.ts";
import { type Idle, IDLE, type Task, task, TaskStatus } from "../../src/composables/task.ts";
import {
  dispose,
  effect,
  get,
  scheduledEffect,
  scheduledSub,
  scope,
  set,
  signal,
  sub,
  within,
} from "../../src/signal.ts";
import { type Call, loader, noop, turn } from "../fixtures/async.ts";

// oxlint-disable-next-line node/no-process-env
const DEV = process.env.NODE_ENV !== "production";

/** What `fn` makes in a scope that is disposed at the end of the block (`using`), or by `end`. */
const owned = (fn: () => void): Disposable & { end: () => void } => {
  const sc = scope(fn);
  const end = (): void => {
    dispose(sc);
  };
  return { end, [Symbol.dispose]: end };
};

test("a load that throws still aborts after its error handler ran", async () => {
  expect.assertions(1);
  let captured!: AbortSignal;
  const handled = Promise.withResolvers<boolean>();
  using sc = owned(() => {
    abortable(
      (abort) => {
        captured = abort;
        throw new Error("load");
      },
      noop,
      () => handled.resolve(true),
    );
  });
  await handled.promise;
  sc.end();
  expect(captured.aborted).toBe(true);
});

for (const wrapped of [false, true]) {
  test(`a single-read thenable fulfills ${wrapped ? "through abortable" : "in task"}`, async () => {
    expect.assertions(1);
    let read = false;
    const load = (): PromiseLike<number> => ({
      // oxlint-disable-next-line unicorn/no-thenable -- exercise the public PromiseLike contract
      get then() {
        if (read) throw new Error("second read");
        read = true;
        const promise = Promise.resolve(42);
        return promise.then.bind(promise);
      },
    });
    let result!: Task<number>;
    // oxlint-disable-next-line no-unused-vars -- using disposes the task owner
    using sc = owned(() => {
      result = task<number>(() => (wrapped ? abortable(load) : load()));
    });
    await turn();
    expect(get(result).value).toBe(42);
  });
}

interface Page extends Disposable {
  readonly end: () => void;
  readonly calls: Call<number, string>[];
  /** What its handlers were told, as "ok a" and "err no". */
  readonly told: string[];
  /** Runs the effect again, with the next key. */
  readonly next: () => void;
}

/** An effect that loads by a key and tells its handlers. `honour`: an abort rejects its loads. */
const page = (honour = true): Page => {
  const key = signal(1);
  const told: string[] = [];
  const { calls, load } = loader<number, string>(honour);
  const sc = owned(() => {
    effect(() => {
      abortable(
        (abort) => load(get(key), abort),
        (value) => told.push(`ok ${value}`),
        (error: unknown) => told.push(`err ${(error as Error).message}`),
      );
    });
  });
  return {
    ...sc,
    calls,
    told,
    next: () => {
      set(key, key.v + 1);
    },
  };
};

/** A load whose promise never settles, and is held. */
const hang = (held: unknown[]) => (): Promise<never> => {
  const { promise } = Promise.withResolvers<never>();
  held.push(promise);
  return promise;
};

/** What `load`'s promise told its handlers, in a scope that lives on. */
const outcome = async <T>(load: () => T | PromiseLike<T>): Promise<unknown[]> => {
  const told: unknown[] = [];
  using _ = owned(() => {
    abortable(
      load,
      (value) => told.push("ok", value),
      (error: unknown) => told.push("err", error),
    );
  });
  await turn();
  return told;
};

describe("abortable", () => {
  test("types", () => {
    expect.assertions(0);
    const one = (): Promise<number> => Promise.resolve(1);
    expectTypeOf(() => abortable(one)).returns.toEqualTypeOf<
      number | Idle | Promise<number | Idle>
    >();
    // oxlint-disable-next-line typescript/no-invalid-void-type
    expectTypeOf(() => abortable(one, noop, noop)).returns.toEqualTypeOf<void>();
    expectTypeOf(() => task(() => abortable(one))).returns.toEqualTypeOf<Task<number>>();
    expectTypeOf(() => {
      abortable(
        one,
        (value) => {
          expectTypeOf(value).toEqualTypeOf<number>();
        },
        noop,
      );
      abortable(one, (_value: number | string) => {}, noop);
      abortable(() => Promise.resolve(), noop, noop);
      // @ts-expect-error - the loader delivers a number, even if the handler expects a promise
      abortable(one, (_value: Promise<number>) => {}, noop);
    }).toBeFunction();
    // @ts-expect-error -- both handlers, or none
    noop(() => abortable(one, noop));
    // @ts-expect-error -- it may be a plain value
    // oxlint-disable-next-line typescript/no-unsafe-return typescript/no-unsafe-call
    noop(() => abortable(one).then(noop, noop));
  });

  describe("outcome", () => {
    test("a load that fulfils fulfils it", async () => {
      expect.assertions(1);
      expect(await outcome(() => Promise.resolve("a"))).toEqual(["ok", "a"]);
    });

    test("a load that rejects rejects it", async () => {
      expect.assertions(1);
      const error = new Error("no");
      expect(await outcome(() => Promise.reject(error))).toEqual(["err", error]);
    });

    test("a load that throws rejects it", async () => {
      expect.assertions(1);
      const error = new Error("sync");
      const told = await outcome(() => {
        throw error;
      });
      expect(told).toEqual(["err", error]);
    });

    test("a plain value fulfils it", async () => {
      expect.assertions(1);
      expect(await outcome(() => "plain")).toEqual(["ok", "plain"]);
    });

    test("undefined fulfils it", async () => {
      expect.assertions(1);
      expect(await outcome(noop)).toEqual(["ok", undefined]);
    });

    test("a thenable that calls back at once fulfils it", async () => {
      expect.assertions(1);
      const told = await outcome(() => ({
        // oxlint-disable-next-line unicorn/no-thenable -- a thenable is the input
        then: (ok): PromiseLike<never> => {
          ok?.("now");
          return Promise.withResolvers<never>().promise;
        },
      }));
      expect(told).toEqual(["ok", "now"]);
    });

    test("a thenable's then is called once", async () => {
      expect.assertions(1);
      let queries = 0;
      await outcome(() => ({
        // oxlint-disable-next-line unicorn/no-thenable -- a query builder runs its query in then
        then: (ok): PromiseLike<never> => {
          queries++;
          ok?.("row");
          return Promise.withResolvers<never>().promise;
        },
      }));
      expect(queries).toBe(1);
    });

    test("a handler's throw is reported, and is not the other's error", () => {
      expect.assertions(1);
      const { stdout } = Bun.spawnSync(
        [
          process.execPath,
          "-e",
          `import { abortable } from "./src/composables/abortable.ts";
import { scope } from "./src/signal.ts";
process.on("unhandledRejection", (error) => process.stdout.write("unhandled " + String(error)));
scope(() => { abortable(() => Promise.resolve(1), () => { throw new Error("ok"); }, () => process.stdout.write("err")); });`,
        ],
        // A bound: a run that never ends is killed
        { timeout: 5000 },
      );
      expect(stdout.toString()).toBe("unhandled Error: ok");
    });

    test("is told in the turn of the load's own promise", async () => {
      expect.assertions(1);
      const told: number[] = [];
      const load = Promise.resolve(1);
      using _ = owned(() => {
        abortable(
          () => load,
          (value) => told.push(value),
          noop,
        );
      });
      await load;
      expect(told).toEqual([1]);
    });

    test("is not told before abortable returns", () => {
      expect.assertions(1);
      const told: number[] = [];
      using _ = owned(() => {
        abortable(
          () => 1,
          (value) => told.push(value),
          noop,
        );
      });
      expect(told).toEqual([]);
    });
  });

  describe("the run's end", () => {
    test("aborts a load in flight when the effect runs again", () => {
      expect.assertions(1);
      using p = page();
      p.next();
      expect(p.calls.map((call) => call.abort?.aborted)).toEqual([true, false]);
    });

    test("aborts a load in flight on disposal", () => {
      expect.assertions(1);
      using p = page();
      p.end();
      expect(p.calls[0].abort?.aborted).toBe(true);
    });

    test("a superseded load that honours its signal tells neither handler", async () => {
      expect.assertions(1);
      using p = page();
      p.next();
      await turn();
      expect(p.told).toEqual([]);
    });

    test("a superseded load that resolves later tells neither handler", async () => {
      expect.assertions(1);
      using p = page(false);
      p.next();
      await p.calls[0].resolve("old");
      await turn();
      expect(p.told).toEqual([]);
    });

    test("a superseded load that rejects later tells neither handler", async () => {
      expect.assertions(1);
      using p = page(false);
      p.next();
      await p.calls[0].reject(new Error("old"));
      await turn();
      expect(p.told).toEqual([]);
    });

    test("a load that resolved, and has not landed, tells neither handler", async () => {
      expect.assertions(1);
      using p = page(false);
      const resolved = p.calls[0].resolve("old");
      p.next();
      await resolved;
      await turn();
      expect(p.told).toEqual([]);
    });

    test("the newest load tells its handler", async () => {
      expect.assertions(1);
      using p = page(false);
      p.next();
      await p.calls[1].resolve("new");
      await p.calls[0].resolve("old");
      await turn();
      expect(p.told).toEqual(["ok new"]);
    });

    test("a load in flight at the disposal tells neither handler", async () => {
      expect.assertions(1);
      using p = page(false);
      p.end();
      await p.calls[0].resolve("late");
      await turn();
      expect(p.told).toEqual([]);
    });

    test("a load that has landed is not aborted", async () => {
      expect.assertions(1);
      using p = page();
      await p.calls[0].resolve("a");
      await turn();
      p.next();
      expect(p.calls[0].abort?.aborted).toBe(false);
    });

    test("a load that has failed is not aborted", async () => {
      expect.assertions(1);
      using p = page();
      await p.calls[0].reject(new Error("no"));
      await turn();
      p.next();
      expect(p.calls[0].abort?.aborted).toBe(false);
    });

    test("a load that its own abort settles at once tells neither handler", async () => {
      expect.assertions(1);
      const told: string[] = [];
      const key = signal(1);
      using _ = owned(() => {
        effect(() => {
          const k = get(key);
          abortable<string>(
            (abort) => ({
              // oxlint-disable-next-line unicorn/no-thenable -- a thenable is the input
              then: (ok): PromiseLike<never> => {
                abort.addEventListener("abort", () => {
                  ok?.(`aborted ${k}`);
                });
                return Promise.withResolvers<never>().promise;
              },
            }),
            (value) => told.push(value),
            noop,
          );
        });
      });
      await turn();
      set(key, 2);
      await turn();
      expect(told).toEqual([]);
    });

    test("a then set on a native promise that its abort calls back at once tells neither handler", async () => {
      expect.assertions(1);
      const told: string[] = [];
      const key = signal(1);
      using _ = owned(() => {
        effect(() => {
          const k = get(key);
          abortable(
            (abort) => {
              const load = Promise.withResolvers<string>().promise;
              // oxlint-disable-next-line unicorn/no-thenable -- a thenable is the input
              load.then = ((ok: (value: string) => void) => {
                abort.addEventListener("abort", () => {
                  ok(`aborted ${k}`);
                });
                return load;
              }) as typeof load.then;
              return load;
            },
            (value) => told.push(value),
            noop,
          );
        });
      });
      set(key, 2);
      await turn();
      expect(told).toEqual([]);
    });

    // Regression: a throw was told past the run's end
    test("a load that threw, in a run that is superseded in the same turn, tells neither handler", async () => {
      expect.assertions(1);
      const key = signal(1);
      const told: unknown[] = [];
      using _ = owned(() => {
        effect(() => {
          if (get(key) === 1) {
            abortable(
              () => {
                throw new Error("old");
              },
              noop,
              (error) => told.push(error),
            );
          }
        });
      });
      set(key, 2);
      await turn();
      expect(told).toEqual([]);
    });

    // Regression: the end came between the load's landing and the handler
    test.each(["resolve", "reject"] as const)(
      "one promise's first handler that ends the second's owner: the second is not told (%s)",
      async (how) => {
        expect.assertions(1);
        const shared = Promise.withResolvers<string>();
        const told: unknown[] = [];
        const tell = (value: unknown): void => {
          told.push(value);
        };
        const ended: (() => void)[] = [];
        const end = (): void => {
          for (const fn of ended) fn();
        };
        using _ = owned(() => {
          abortable(() => shared.promise, end, end);
        });
        const second = owned(() => {
          abortable(() => shared.promise, tell, tell);
        });
        ended.push(second.end);
        shared[how]("late");
        await turn();
        expect(told).toEqual([]);
      },
    );

    test("a handler that ends the run does not abort its load, which has landed", async () => {
      expect.assertions(1);
      let abort!: AbortSignal;
      const sc = owned(() => {
        abortable(
          (s) => {
            abort = s;
            return Promise.resolve(1);
          },
          () => {
            sc.end();
          },
          noop,
        );
      });
      await turn();
      expect(abort.aborted).toBe(false);
    });

    // 200 loads and a bound: a single object's collection is not certain
    test.each(["alone", "task"])(
      "a load that never settles keeps no consumer after it (%s)",
      async (how) => {
        expect.assertions(1);
        const held: unknown[] = [];
        const refs: WeakRef<object>[] = [];
        const one = (): void => {
          const big = {};
          refs.push(new WeakRef(big));
          const load = hang(held);
          const sc =
            how === "alone"
              ? scope(() => {
                  abortable(load, () => big, noop);
                })
              : scope(() => {
                  const t = task(() => abortable(load));
                  effect(() => {
                    get(t);
                    noop.call(big);
                  });
                });
          dispose(sc);
        };
        for (let i = 0; i < 200; i++) one();
        await turn();
        Bun.gc(true);
        await turn();
        Bun.gc(true);
        expect([held.length, refs.filter((ref) => ref.deref()).length < 20]).toEqual([200, true]);
      },
    );

    test("a load that disposes its owner is aborted", () => {
      expect.assertions(1);
      let abort!: AbortSignal;
      const end = signal(false);
      const sc = scope(() => {
        effect(() => {
          if (get(end)) {
            abortable(
              (s) => {
                abort = s;
                dispose(sc);
                return Promise.withResolvers<never>().promise;
              },
              noop,
              noop,
            );
          }
        });
      });
      set(end, true);
      expect(abort.aborted).toBe(true);
    });

    test("a load that disposes its owner then throws never tells a handler", async () => {
      expect.assertions(2);
      let abort!: AbortSignal;
      const end = signal(false);
      const told: unknown[] = [];
      const sc = scope(() => {
        effect(() => {
          if (get(end)) {
            abortable(
              (s) => {
                abort = s;
                dispose(sc);
                throw new Error("after disposal");
              },
              (value) => told.push(value),
              (error) => told.push(error),
            );
          }
        });
      });
      set(end, true);
      await turn();
      expect(abort.aborted).toBe(true);
      expect(told).toEqual([]);
    });

    test("what an abort listener reads is not followed", () => {
      expect.assertions(1);
      const key = signal(1);
      const seen = signal(0);
      let runs = 0;
      using _ = owned(() => {
        effect(() => {
          get(key);
          runs++;
          abortable(
            (abort) => {
              abort.addEventListener("abort", () => {
                get(seen);
              });
              return Promise.withResolvers<never>().promise;
            },
            noop,
            noop,
          );
        });
      });
      set(key, 2);
      set(seen, 1);
      expect(runs).toBe(2);
    });
  });

  describe("load", () => {
    test("is called before abortable returns", () => {
      expect.assertions(1);
      const log: string[] = [];
      using _ = owned(() => {
        abortable(
          () => {
            log.push("load");
          },
          noop,
          noop,
        );
        log.push("returned");
      });
      expect(log).toEqual(["load", "returned"]);
    });

    test("what it reads before its first await is followed", () => {
      expect.assertions(1);
      using p = page();
      p.next();
      expect(p.calls.map((call) => call.arg)).toEqual([1, 2]);
    });

    test("steps after an await see the run's end in their signal", async () => {
      expect.assertions(1);
      const steps: string[] = [];
      const first = Promise.withResolvers<null>();
      const sc = owned(() => {
        abortable(
          async (abort) => {
            await first.promise;
            steps.push(abort.aborted ? "over" : "goes on");
          },
          noop,
          noop,
        );
      });
      sc.end();
      first.resolve(null);
      await turn();
      expect(steps).toEqual(["over"]);
    });

    test("its own finally runs when the run ends", async () => {
      expect.assertions(1);
      const log: string[] = [];
      const l = loader<number, string>();
      const sc = owned(() => {
        abortable(
          async (abort) => {
            try {
              return await l.load(1, abort);
            } finally {
              log.push("finally");
            }
          },
          noop,
          noop,
        );
      });
      sc.end();
      await turn();
      expect(log).toEqual(["finally"]);
    });
  });

  describe("in a task", () => {
    /** A task of a keyed, abortable load. */
    const keyed = (
      honour = true,
    ): Disposable & { t: Task<string>; calls: Call<number, string>[]; next: () => void } => {
      const key = signal(1);
      const { calls, load } = loader<number, string>(honour);
      let t!: Task<string>;
      const sc = owned(() => {
        t = task(() => abortable((abort) => load(get(key), abort)));
      });
      return {
        ...sc,
        t,
        calls,
        next: () => {
          set(key, key.v + 1);
        },
      };
    };

    test("a load that resolves is ready", async () => {
      expect.assertions(1);
      using k = keyed();
      await k.calls[0].resolve("a");
      await turn();
      expect(k.t.v).toEqual({ status: TaskStatus.Ready, value: "a" });
    });

    test("a load that throws is the error state at once", () => {
      expect.assertions(1);
      const error = new Error("sync");
      let t!: Task<string>;
      using _ = owned(() => {
        t = task(() =>
          abortable<string>(() => {
            throw error;
          }),
        );
      });
      expect(t.v).toEqual({ status: TaskStatus.Error, value: undefined, error });
    });

    test("a plain value is ready at once", () => {
      expect.assertions(1);
      let t!: Task<string>;
      using _ = owned(() => {
        t = task(() => abortable(() => "plain"));
      });
      expect(t.v).toEqual({ status: TaskStatus.Ready, value: "plain" });
    });

    // Regression: the last user's data stayed for the next one's whole load
    test("a gate in load that closes and opens in one turn clears the value", async () => {
      expect.assertions(1);
      const id = signal<number | undefined>(1);
      let t!: Task<string, string>;
      using _ = owned(() => {
        t = task(
          () =>
            abortable<string>(() => {
              const key = get(id);
              if (key === undefined) return "none";
              return key === 1 ? Promise.resolve("ada") : Promise.withResolvers<string>().promise;
            }),
          "none",
        );
      });
      await turn();
      set(id, undefined);
      set(id, 2);
      expect(t.v).toEqual({ status: TaskStatus.Pending, value: "none" });
    });

    test("the signal of a run that gave a plain value is not aborted", () => {
      expect.assertions(1);
      let abort!: AbortSignal;
      const sc = owned(() => {
        task(() =>
          abortable((s) => {
            abort = s;
            return 1;
          }),
        );
      });
      sc.end();
      expect(abort.aborted).toBe(false);
    });

    test("the signal of a run that threw is aborted at its end", () => {
      expect.assertions(1);
      let abort!: AbortSignal;
      const sc = owned(() => {
        task(() =>
          abortable((s) => {
            abort = s;
            throw new Error("after it asked");
          }),
        );
      });
      sc.end();
      expect(abort.aborted).toBe(true);
    });

    // The task drops a late outcome too, so this asks the promise itself
    test("a load that ends its owner lands nothing", async () => {
      expect.assertions(2);
      const told: unknown[] = [];
      let t!: Task<string>;
      const end = signal(false);
      const sc = scope(() => {
        t = task(() => {
          const out = abortable(() => {
            if (get(end)) dispose(sc);
            return Promise.resolve("late");
          }) as Promise<string>;
          if (get(end)) out.then((value) => told.push(value), noop);
          return out;
        });
      });
      set(end, true);
      await turn();
      expect(t.v.status).toBe(TaskStatus.Pending);
      expect(told).toEqual([]);
    });

    test("a superseded load's AbortError is not the error state", async () => {
      expect.assertions(1);
      using k = keyed();
      k.next();
      await turn();
      expect(k.t.v).toEqual({ status: TaskStatus.Pending, value: undefined });
    });

    test("a load in flight under a local set is aborted by the next run", () => {
      expect.assertions(1);
      using k = keyed();
      set(k.t, { status: TaskStatus.Ready, value: "mine" });
      k.next();
      expect(k.calls[0].abort?.aborted).toBe(true);
    });
  });

  describe("development checks", () => {
    const warnings = (fn: () => void): unknown[] => {
      using warn = spyOn(console, "warn").mockImplementation(noop);
      using _ = owned(fn);
      return warn.mock.calls.flat() as unknown[];
    };
    const load = (): Promise<never> => Promise.withResolvers<never>().promise;

    test.serial.if(DEV)("a call in a subscription's callback warns", () => {
      expect.assertions(1);
      const said = warnings(() => {
        sub(signal(1), () => {
          abortable(load, noop, noop);
        });
      });
      expect(said).toEqual([
        "stage1: abortable under an owner from sub; its next callback does not end this load (dispose a scope per call, or use effect)",
      ]);
    });

    for (const pending of [false, true]) {
      test.serial.if(DEV)(
        `a load under a scheduled effect between runs does not warn (pending: ${pending})`,
        () => {
          expect.assertions(1);
          const said = warnings(() => {
            const source = signal(0);
            const handle = scheduledEffect(() => {
              get(source);
            });
            if (pending) set(source, 1);
            within(handle, () => abortable(load, noop, noop));
          });
          expect(said).toEqual([]);
        },
      );
    }

    test.serial.if(DEV)("a load under a scheduled subscription between calls warns", () => {
      expect.assertions(1);
      const said = warnings(() => {
        const handle = scheduledSub(signal(1), noop);
        within(handle, () => abortable(load, noop, noop));
      });
      expect(said).toEqual([
        "stage1: abortable under an owner from sub; its next callback does not end this load (dispose a scope per call, or use effect)",
      ]);
    });

    test.serial.if(DEV)("a call in a scope made in a subscription's callback does not warn", () => {
      expect.assertions(1);
      const said = warnings(() => {
        sub(signal(1), () => {
          scope(() => {
            abortable(load, noop, noop);
          });
        });
      });
      expect(said).toEqual([]);
    });

    test.serial.if(DEV)("a call in an effect does not warn", () => {
      expect.assertions(1);
      const said = warnings(() => {
        effect(() => {
          abortable(load, noop, noop);
        });
      });
      expect(said).toEqual([]);
    });

    test.serial.if(DEV)("a call in a task does not warn", () => {
      expect.assertions(1);
      const said = warnings(() => {
        task(() => abortable(load));
      });
      expect(said).toEqual([]);
    });

    test.serial.if(DEV)("a call without handlers outside a task warns", () => {
      expect.assertions(1);
      const said = warnings(() => {
        effect(() => {
          noop.call(abortable(load));
        });
      });
      expect(said).toEqual([
        "stage1: abortable without handlers outside a task; a superseded outcome can get through (pass ok and err)",
      ]);
    });

    test.serial.if(DEV)("a call that nothing owns warns", () => {
      expect.assertions(1);
      using warn = spyOn(console, "warn").mockImplementation(noop);
      abortable(load, noop, noop);
      expect(warn.mock.calls).toEqual([
        [
          "stage1: abortable that nothing owns (after an await, or in an event handler); nothing aborts it",
        ],
      ]);
    });
  });

  // It is a task's: a handler gets it as any value
  test("with handlers, IDLE is a value", async () => {
    expect.assertions(1);
    const told: unknown[] = [];
    using _ = owned(() => {
      abortable(
        () => IDLE,
        (value) => told.push(value),
        noop,
      );
    });
    await turn();
    expect(told[0]).toBe(IDLE);
  });

  // Regression: its cleanup was made after the controller, so nothing revoked the call
  test.serial("without AbortController, a run that has ended tells nobody", async () => {
    expect.assertions(1);
    // A cleanup that throws is reported in development builds
    using logged = spyOn(console, "error").mockImplementation(noop);
    const { AbortController: native } = globalThis;
    const key = signal(1);
    const told: unknown[] = [];
    Reflect.deleteProperty(globalThis, "AbortController");
    try {
      using _ = owned(() => {
        effect(() => {
          get(key);
          abortable(
            () => 1,
            noop,
            (error: unknown) => told.push(error),
          );
        });
      });
      set(key, 2);
    } finally {
      globalThis.AbortController = native;
    }
    await turn();
    expect([told, logged.mock.calls]).toStrictEqual([[], []]);
  });

  describe("a native promise that something was set on", () => {
    const promise = (props: object): Promise<string> =>
      Object.assign(Promise.resolve("value"), props);
    const told = async (
      load: () => Promise<string>,
    ): Promise<{ now: string[]; then: string[] }> => {
      const log: string[] = [];
      let now: string[] = [];
      using _ = owned(() => {
        abortable(
          load,
          (value) => log.push(`ok ${value}`),
          (error) => log.push(`err ${String(error)}`),
        );
        now = [...log];
      });
      await turn();
      return { now, then: log };
    };

    // As `await` does. Regression: such a `then` was called: it could throw into the run, or call
    // back there
    test.each([
      [
        "throws",
        () => {
          throw new Error("x");
        },
      ],
      [
        "calls back at once",
        (ok: (value: string) => void) => {
          ok("at once");
        },
      ],
      [
        "calls back, then throws",
        (ok: (value: string) => void) => {
          ok("at once");
          throw new Error("x");
        },
      ],
      [
        "calls back twice",
        (ok: (value: string) => void) => {
          ok("one");
          ok("two");
        },
      ],
      ["is no function", "data"],
    ])(
      "a then that %s is not asked: the promise's own outcome is told, in a job",
      async (_what, then) => {
        expect.assertions(1);
        // oxlint-disable-next-line unicorn/no-thenable -- a thenable is the input
        expect(await told(() => promise({ then }))).toStrictEqual({ now: [], then: ["ok value"] });
      },
    );

    // Regression: it threw into the run
    test("a constructor getter that throws is the load's error", async () => {
      expect.assertions(1);
      const load = (): Promise<string> =>
        Object.defineProperty(promise({}), "constructor", {
          get: () => {
            throw new Error("x");
          },
        });
      expect(await told(load)).toStrictEqual({ now: [], then: ["err Error: x"] });
    });

    test("in a task, such a constructor is the error state", () => {
      expect.assertions(1);
      let t!: Task<string>;
      using _ = owned(() => {
        t = task(() =>
          abortable(() =>
            Object.defineProperty(promise({}), "constructor", {
              get: () => {
                throw new Error("x");
              },
            }),
          ),
        );
      });
      expect(t.v.status).toBe(TaskStatus.Error);
    });
  });

  test.serial("without AbortController it rejects", async () => {
    expect.assertions(1);
    const { AbortController: native } = globalThis;
    const told: unknown[] = [];
    Reflect.deleteProperty(globalThis, "AbortController");
    try {
      using _ = owned(() => {
        abortable(
          () => 1,
          noop,
          (error: unknown) => told.push(error),
        );
      });
      await turn();
    } finally {
      globalThis.AbortController = native;
    }
    expect(told[0]).toBeInstanceOf(ReferenceError);
  });
});
