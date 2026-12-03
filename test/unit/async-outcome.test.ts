// What becomes of a load's outcome in task and abortable: what counts as a load, how it settles,
// when it lands, and what its subscribers see. Headers: src/composables/task.ts and abortable.ts.
//
// A test named "trap: …" pins documented behaviour that an app must avoid, and "Accepted" marks a
// tradeoff: a change that makes one fail may be an improvement, and then the documentation changes
// with it. Run in both modes: `bun test` and `NODE_ENV=production bun test`.

// Thenables, odd reasons, and unhandled outcomes are the inputs; loads are settled by hand:
// oxlint-disable max-classes-per-file no-await-in-loop no-throw-literal
// oxlint-disable promise/prefer-await-to-callbacks promise/prefer-await-to-then
// oxlint-disable promise/prefer-catch require-await typescript/no-confusing-void-expression
// oxlint-disable typescript/no-unsafe-return typescript/only-throw-error
// oxlint-disable typescript/prefer-promise-reject-errors typescript/require-await
// oxlint-disable typescript/strict-void-return unicorn/no-thenable
// oxlint-disable unicorn/no-useless-promise-resolve-reject unicorn/no-useless-undefined

import { describe, expect, spyOn, test } from "bun:test";
import { runInNewContext } from "node:vm";
import { abortable } from "../../src/composables/abortable.ts";
import { IDLE, type Task, task, TaskStatus } from "../../src/composables/task.ts";
import { transaction } from "../../src/composables/transaction.ts";
import {
  batch,
  computed,
  effect,
  get,
  scheduledEffect,
  set,
  type Signal,
  signal,
  trigger,
  untracked,
} from "../../src/signal.ts";
import { loader, never, noop, own, shown, turn } from "../fixtures/async.ts";

type Then = (ok: (value: never) => void, err: (error: unknown) => void) => unknown;

/** A thenable that is no promise. */
const thenable = (then: Then): PromiseLike<string> => ({ then }) as unknown as PromiseLike<string>;

/** What a load comes to: in a task, in a task through abortable, and in abortable's own handlers. */
const FORMS: [string, (load: () => unknown) => Promise<string>][] = [
  [
    "task",
    async (load) => {
      using t = own(() => task(load));
      await turn();
      return shown(t.r).replace("undefined!", "!");
    },
  ],
  [
    "task, abortable",
    async (load) => {
      using t = own(() => task(() => abortable(load)));
      await turn();
      return shown(t.r).replace("undefined!", "!");
    },
  ],
  [
    "abortable",
    async (load) => {
      const told: string[] = [];
      using _ = own(() => {
        abortable(
          load,
          (value) => told.push(`ready:${String(value)}`),
          (error) => told.push(`error:!${String(error)}`),
        );
      });
      await turn();
      return told.join(",");
    },
  ],
];

/** `target` with a `then` whose getter gives it once, and throws after that. */
const singleRead = (
  target: object,
  // oxlint-disable-next-line promise/spec-only typescript/unbound-method -- the one it would have
  then: unknown = Promise.prototype.then,
): object => {
  let read = false;
  return Object.defineProperty(target, "then", {
    get() {
      if (read) throw new Error("second read");
      read = true;
      return then;
    },
  });
};

/** A `then` that fulfils at once. */
const fulfil = (ok: (value: string) => void): void => {
  ok("a");
};

describe.each(FORMS)("%s", (_form, outcome) => {
  describe("what a load comes to", () => {
    class Sub<T> extends Promise<T> {}
    class Query {
      private readonly rows = "rows";
      public then(ok: (rows: string) => void): void {
        ok(this.rows);
      }
    }
    const shadowed = Object.assign(Promise.resolve("a"), { constructor: Object });
    const CASES: [string, () => unknown, string][] = [
      ["a value", () => "a", "ready:a"],
      ["undefined", () => undefined, "ready:undefined"],
      ["null", () => null, "ready:null"],
      ["0", () => 0, "ready:0"],
      ["NaN", () => Number.NaN, "ready:NaN"],
      ["an empty string", () => "", "ready:"],
      ["false", () => false, "ready:false"],
      ["a promise", () => Promise.resolve("a"), "ready:a"],
      ["a promise of undefined", () => Promise.resolve(undefined), "ready:undefined"],
      ["a promise of null", () => Promise.resolve(null), "ready:null"],
      ["an async function's", async () => Promise.resolve("a"), "ready:a"],
      ["a rejection", () => Promise.reject(new Error("x")), "error:!Error: x"],
      ["a rejection with undefined", () => Promise.reject(undefined), "error:!undefined"],
      ["a rejection with null", () => Promise.reject(null), "error:!null"],
      ["a rejection with 0", () => Promise.reject(0), "error:!0"],
      ["a rejection with false", () => Promise.reject(false), "error:!false"],
      [
        "a throw",
        () => {
          throw new Error("x");
        },
        "error:!Error: x",
      ],
      [
        "a throw of undefined",
        () => {
          throw undefined;
        },
        "error:!undefined",
      ],
      [
        "a throw of null",
        () => {
          throw null;
        },
        "error:!null",
      ],
      [
        "an async throw before any await",
        async () => {
          throw new Error("x");
        },
        "error:!Error: x",
      ],
      ["a subclass of Promise", () => Sub.resolve("a"), "ready:a"],
      [
        "a native promise with an intermediate prototype ignores its own then",
        () => {
          const promise = Promise.resolve("a");
          // oxlint-disable-next-line promise/spec-only -- inherit through another object
          Object.setPrototypeOf(promise, Object.create(Promise.prototype) as object);
          return Object.assign(promise, {
            then: () => {
              throw new Error("own then");
            },
          });
        },
        "ready:a",
      ],
      ["a promise with a single-read then", () => singleRead(Promise.resolve("a")), "ready:a"],
      // Of what is no instance of Promise nothing but then is read, and that once
      ["a thenable with a single-read then", () => singleRead({}, fulfil), "ready:a"],
      [
        "a thenable whose constructor is Promise, with a single-read then",
        () => singleRead({ constructor: Promise }, fulfil),
        "ready:a",
      ],
      [
        "a thenable whose constructor throws",
        () =>
          Object.defineProperty({ then: fulfil }, "constructor", {
            get() {
              throw new Error("constructor");
            },
          }),
        "ready:a",
      ],
      [
        "a thenable without a prototype",
        () => Object.assign(Object.create(null) as object, { then: fulfil }),
        "ready:a",
      ],
      [
        "a proxy that throws for all but then",
        () =>
          new Proxy(
            {},
            {
              get: (_target, key) => {
                if (key !== "then") throw new Error(`unexpected ${String(key)}`);
                return fulfil;
              },
            },
          ),
        "ready:a",
      ],
      ["a rejection of a subclass", () => Sub.reject(new Error("x")), "error:!Error: x"],
      // An iframe's, say: `instanceof Promise` is false for it
      ["another realm's promise", () => runInNewContext("Promise.resolve('a')"), "ready:a"],
      ["another realm's rejection", () => runInNewContext("Promise.reject('x')"), "error:!x"],
      ["a promise whose constructor is not Promise", () => shadowed, "ready:a"],
      ["a frozen promise", () => Object.freeze(Promise.resolve("a")), "ready:a"],
      ["a frozen thenable", () => Object.freeze(thenable((ok) => ok("a" as never))), "ready:a"],
      ["a class's thenable (its then uses this)", () => new Query(), "ready:rows"],
      [
        "a function with a then",
        () =>
          Object.assign(noop, {
            then: (ok: (v: string) => void) => {
              ok("a");
            },
          }),
        "ready:a",
      ],
      [
        "a value whose then is data",
        () => ({ then: "later", toString: () => "data" }),
        "ready:data",
      ],
      ["a thenable that calls back at once", () => thenable((ok) => ok("a" as never)), "ready:a"],
      [
        "a thenable that rejects at once",
        () =>
          thenable((_ok, err) => {
            err("x");
          }),
        "error:!x",
      ],
      [
        "a thenable that fulfils twice",
        () =>
          thenable((ok) => {
            ok("a" as never);
            ok("b" as never);
          }),
        "ready:a",
      ],
      [
        "a thenable that fulfils, then rejects",
        () =>
          thenable((ok, err) => {
            ok("a" as never);
            err("x");
          }),
        "ready:a",
      ],
      [
        "a thenable that rejects, then fulfils",
        () =>
          thenable((ok, err) => {
            err("x");
            ok("a" as never);
          }),
        "error:!x",
      ],
      [
        "a thenable that fulfils, then throws",
        () =>
          thenable((ok) => {
            ok("a" as never);
            throw new Error("x");
          }),
        "ready:a",
      ],
      [
        "a thenable that throws",
        () =>
          thenable(() => {
            throw new Error("x");
          }),
        "error:!Error: x",
      ],
      [
        "a then getter that throws",
        () => ({
          get then(): never {
            throw new Error("x");
          },
        }),
        "error:!Error: x",
      ],
      [
        "a thenable of a promise",
        () => thenable((ok) => ok(Promise.resolve("a") as never)),
        "ready:a",
      ],
      [
        "a thenable of a rejected promise",
        () => thenable((ok) => ok(Promise.reject(new Error("x")) as never)),
        "error:!Error: x",
      ],
      [
        "a thenable of a thenable",
        () => thenable((ok) => ok(thenable((also) => also("a" as never)) as never)),
        "ready:a",
      ],
    ];
    test.each(CASES)("%s", async (_what, load, expected) => {
      expect.assertions(1);
      expect(await outcome(load)).toBe(expected);
    });
  });

  test("a function that a load returns is a value, not called", async () => {
    expect.assertions(1);
    let called = false;
    const out = await outcome(() => () => {
      called = true;
    });
    expect([out.startsWith("ready:"), called]).toStrictEqual([true, false]);
  });

  test("a function that a load resolves with is a value, not called", async () => {
    expect.assertions(1);
    let called = false;
    const out = await outcome(() =>
      Promise.resolve(() => {
        called = true;
      }),
    );
    expect([out.startsWith("ready:"), called]).toStrictEqual([true, false]);
  });

  test("a thenable's then is called once, in a job", async () => {
    expect.assertions(1);
    const log: string[] = [];
    const out = outcome(() => {
      const t = thenable((ok) => {
        log.push("then");
        ok("a" as never);
      });
      queueMicrotask(noop);
      log.push("returned");
      return t;
    });
    log.push("after");
    await out;
    expect(log).toStrictEqual(["returned", "after", "then"]);
  });

  test("a thenable that kept the callbacks and threw is heard no more", async () => {
    expect.assertions(1);
    let late!: (value: never) => void;
    const first = await outcome(() =>
      thenable((ok) => {
        late = ok;
        throw new Error("x");
      }),
    );
    late("a" as never);
    expect(first).toBe("error:!Error: x");
  });

  test("a load is called with no task of its caller's: at most an abort signal", async () => {
    expect.assertions(1);
    const args: unknown[] = [];
    let calls = 0;
    await outcome((...rest: unknown[]) => {
      calls++;
      args.push(...rest.filter((arg) => !(arg instanceof AbortSignal)));
    });
    expect([calls, args]).toStrictEqual([1, []]);
  });
});

// Where the forms differ: without handlers a plain value is told at once, so `then` is looked at
describe("an odd then", () => {
  class Sub<T> extends Promise<T> {}
  const INSTANCES: [string, () => object, unknown][] = [
    ["a subclass's", () => Sub.resolve("a"), undefined],
    [
      "a promise's with a constructor of its own",
      () => Object.assign(Promise.resolve("a"), { constructor: Object }),
      undefined,
    ],
    [
      "what inherits from Promise's",
      // oxlint-disable-next-line promise/spec-only -- inherit from it
      () => Object.create(Promise.prototype) as object,
      fulfil,
    ],
  ];

  describe.each(FORMS)("%s", (form, outcome) => {
    // Accepted: read where the plain values are told from the loads, and by Promise.resolve
    test.each(INSTANCES)(
      "%s single-read then is read twice, and with handlers once",
      async (_whose, make, then) => {
        expect.assertions(1);
        expect(await outcome(() => singleRead(make(), then))).toBe(
          form === "abortable" ? "ready:a" : "error:!Error: second read",
        );
      },
    );

    // As in an `await`: Promise.resolve does not pass it through, and asks its then
    test.each([
      ["a subclass", () => Object.assign(Sub.resolve("a"), { then: "data" })],
      [
        "a promise with a constructor of its own",
        () => Object.assign(Promise.resolve("a"), { constructor: Object, then: "data" }),
      ],
    ])("a then that is no function makes %s a value", async (_what, load) => {
      expect.assertions(1);
      const out = await outcome(load);
      expect(out).toBe("ready:[object Promise]");
    });

    // Accepted: what has no `then` to call is a value
    test("a then that is no function makes a promise a value, and with handlers does not", async () => {
      expect.assertions(1);
      const out = await outcome(() => Object.assign(Promise.resolve("a"), { then: "data" }));
      expect(out).toBe(form === "abortable" ? "ready:a" : "ready:[object Promise]");
    });
  });
});

describe("the task's fn", () => {
  test("runs once, before task returns, with no argument", () => {
    expect.assertions(1);
    const calls: unknown[][] = [];
    using _ = own(() =>
      task((...args: unknown[]) => {
        calls.push(args);
        return never();
      }),
    );
    expect(calls).toStrictEqual([[]]);
  });

  test("runs though nobody reads the task", () => {
    expect.assertions(1);
    const id = signal(1);
    let runs = 0;
    using _ = own(() =>
      task(() => {
        get(id);
        runs++;
      }),
    );
    set(id, 2);
    expect(runs).toBe(2);
  });

  test("a throw in the first run does not reach task's caller", () => {
    expect.assertions(2);
    let runs = 0;
    expect(() => {
      using _ = own(() =>
        task(() => {
          runs++;
          throw new Error("x");
        }),
      );
    }).not.toThrow();
    expect(runs).toBe(1);
  });

  test("a throw in a later run does not reach who wrote the input", () => {
    expect.assertions(2);
    let runs = 0;
    const id = signal(1);
    using _ = own(() =>
      task(() => {
        runs++;
        if (get(id) === 2) throw new Error("x");
      }),
    );
    expect(() => {
      set(id, 2);
    }).not.toThrow();
    expect(runs).toBe(2);
  });

  test("an input computed's throw is the task's error, and recovers with it", () => {
    expect.assertions(1);
    const id = signal(1);
    const log: string[] = [];
    using t = own(() => {
      const key = computed(() => {
        if (get(id) === 1) throw new Error("key");
        return get(id);
      });
      return task(() => get(key));
    });
    log.push(shown(t.r));
    set(id, 2);
    log.push(shown(t.r));
    expect(log).toStrictEqual(["error:undefined!Error: key", "ready:2"]);
  });

  test("a promise that fn began before it threw is dropped", async () => {
    expect.assertions(1);
    const { promise, resolve } = Promise.withResolvers<string>();
    using t = own(() =>
      task<string>(() => {
        promise.then(noop, noop);
        throw new Error("x");
      }),
    );
    resolve("late");
    await turn();
    expect(shown(t.r)).toBe("error:undefined!Error: x");
  });

  test("a function as the fallback is a value", () => {
    expect.assertions(1);
    using t = own(() => task(never, noop));
    expect(t.r.v.value).toBe(noop);
  });

  test.each([0, "", false, null])("%p as the fallback is the value until the first lands", (fb) => {
    expect.assertions(1);
    using t = own(() => task(never, fb));
    expect(t.r.v.value).toBe(fb);
  });

  // Accepted tradeoff: `undefined` is no fallback
  test("an explicit undefined as the fallback is as none", () => {
    expect.assertions(1);
    using t = own(() => task(never, undefined));
    expect(t.r.v).toStrictEqual({ status: TaskStatus.Pending, value: undefined });
  });
});

describe("what runs it", () => {
  /** A task over `id`, with every load's key. */
  const keyed = (id = signal(1)) => {
    const l = loader<number, string>();
    const t = own(() => task(() => l.load(get(id))));
    return { id, calls: l.calls, keys: () => l.calls.map((c) => c.arg), t };
  };

  test("several writes of a key in a batch are one load, the last one's", () => {
    expect.assertions(1);
    const k = keyed();
    batch(() => {
      set(k.id, 2);
      set(k.id, 3);
    });
    k.t.end();
    expect(k.keys()).toStrictEqual([1, 3]);
  });

  test("two inputs written in a batch are one load", () => {
    expect.assertions(1);
    const [a, b] = [signal(1), signal(1)];
    let runs = 0;
    using _ = own(() =>
      task(() => {
        runs++;
        return get(a) + get(b);
      }),
    );
    batch(() => {
      set(a, 2);
      set(b, 2);
    });
    expect(runs).toBe(2);
  });

  test("a batch that puts the key back leaves the load in flight, which lands", async () => {
    expect.assertions(1);
    const k = keyed();
    batch(() => {
      set(k.id, 2);
      set(k.id, 1);
    });
    await k.calls[0].resolve("one");
    k.t.end();
    expect([k.keys(), shown(k.t.r)]).toStrictEqual([[1], "ready:one"]);
  });

  // Authority is the run's, never the key's
  test("a key left and come back to is loaded again, and its first load does not land", async () => {
    expect.assertions(1);
    const k = keyed();
    set(k.id, 2);
    set(k.id, 1);
    await k.calls[0].resolve("first");
    k.t.end();
    expect([k.keys(), shown(k.t.r)]).toStrictEqual([[1, 2, 1], "pending:undefined"]);
  });

  test("a key written with the value it has starts nothing", () => {
    expect.assertions(1);
    const k = keyed();
    set(k.id, 1);
    k.t.end();
    expect(k.keys()).toStrictEqual([1]);
  });

  test("a trigger of its input loads again", () => {
    expect.assertions(1);
    const k = keyed();
    trigger(k.id);
    k.t.end();
    expect(k.keys()).toStrictEqual([1, 1]);
  });

  test("a computed input whose value stays starts nothing", () => {
    expect.assertions(1);
    const id = signal(1);
    let runs = 0;
    using _ = own(() => {
      const odd = computed(() => get(id) % 2 === 1);
      return task(() => {
        get(odd);
        runs++;
      });
    });
    set(id, 3);
    expect(runs).toBe(1);
  });

  test("in a batch neither the load nor the state moves until its end", () => {
    expect.assertions(1);
    const id = signal(1);
    using t = own(() => task(() => get(id)));
    const seen: string[] = [];
    batch(() => {
      set(id, 2);
      seen.push(shown(t.r));
    });
    seen.push(shown(t.r));
    expect(seen).toStrictEqual(["ready:1", "ready:2"]);
  });

  test("a trigger of the task runs its subscribers, starts no load, and leaves the one in flight", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    let reads = 0;
    using t = own(() => {
      const r = task(() => l.load(1));
      effect(() => {
        get(r);
        reads++;
      });
      return r;
    });
    trigger(t.r);
    const before = [reads, l.calls.length];
    await l.calls[0].resolve("one");
    expect([...before, shown(t.r)]).toStrictEqual([2, 1, "ready:one"]);
  });

  test("a load in flight lands over a state that a transaction staged", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    using t = own(() => task(() => l.load(1)));
    transaction((tx) => {
      tx.set(t.r, { status: TaskStatus.Ready, value: "staged" });
    });
    await l.calls[0].resolve("loaded");
    expect(shown(t.r)).toBe("ready:loaded");
  });
});

describe("when it lands", () => {
  /** The order in which `task`, or what stands for it, and later reactions to the same promise run. */
  const order = async (
    how: "resolve" | "reject",
    make: (p: Promise<string>, log: () => void) => void,
  ) => {
    const { promise, resolve, reject } = Promise.withResolvers<string>();
    const log: string[] = [];
    promise.then(noop, noop).then(noop, noop);
    const first = promise.then(
      () => log.push("before"),
      () => log.push("before"),
    );
    using _ = own(() => {
      make(promise, () => log.push("landed"));
    });
    promise.then(
      () => log.push("after"),
      () => log.push("after"),
    );
    if (how === "resolve") resolve("a");
    else reject(new Error("x"));
    await first;
    await turn();
    return log;
  };
  const landsWhen = (t: Task<string>, log: () => void): void => {
    effect(() => {
      if (get(t).status !== TaskStatus.Pending) log();
    });
  };

  // No tick of its own: who awaits the same promise after it finds it landed
  test.each(["resolve", "reject"] as const)(
    "a native promise lands in the turn it settles in (%s), in the order of its callbacks",
    async (how) => {
      expect.assertions(1);
      expect(
        await order(how, (p, log) => {
          landsWhen(
            task(() => p),
            log,
          );
        }),
      ).toStrictEqual(["before", "landed", "after"]);
    },
  );

  test.each(["resolve", "reject"] as const)(
    "so it does with abortable's handlers (%s)",
    async (how) => {
      expect.assertions(1);
      expect(
        await order(how, (p, log) => {
          abortable(() => p, log, log);
        }),
      ).toStrictEqual(["before", "landed", "after"]);
    },
  );

  // Accepted tradeoff: its promise is one of abortable's own
  test.each(["resolve", "reject"] as const)(
    "through abortable, a task lands a microtask later (%s)",
    async (how) => {
      expect.assertions(1);
      expect(
        await order(how, (p, log) => {
          landsWhen(
            task(() => abortable(() => p)),
            log,
          );
        }),
      ).toStrictEqual(["before", "after", "landed"]);
    },
  );

  test("a promise already settled is pending first", async () => {
    expect.assertions(1);
    const log: string[] = [];
    using _ = own(() => {
      const t = task(() => Promise.resolve("a"));
      effect(() => {
        get(t);
        log.push(shown(t));
      });
    });
    await turn();
    expect(log).toStrictEqual(["pending:undefined", "ready:a"]);
  });

  // How to show no pending state for a load that has already settled
  test("a subscriber scheduled in a microtask does not see that pending state", async () => {
    expect.assertions(1);
    const id = signal(1);
    const log: string[] = [];
    using _ = own(() => {
      const t = task(() => Promise.resolve(get(id)));
      scheduledEffect(() => {
        get(t);
        log.push(shown(t));
      });
    });
    await turn();
    log.length = 0;
    set(id, 2);
    await turn();
    expect(log).toStrictEqual(["ready:2"]);
  });

  test("a scheduled subscriber is not run by a load that came and went before its turn", async () => {
    expect.assertions(1);
    const id = signal(1);
    const waiting: (() => void)[] = [];
    let runs = 0;
    let loads = 0;
    using _ = own(() => {
      const t = task(() => {
        loads++;
        return get(id);
      });
      const value = computed(() => get(t).value);
      scheduledEffect(
        () => {
          get(value);
          runs++;
        },
        (run) => waiting.push(run),
      );
    });
    set(id, 2);
    set(id, 1);
    for (const run of waiting) run();
    expect([loads, runs]).toStrictEqual([3, 1]);
  });

  test("a write at rest returns after the pending state reached every subscriber", () => {
    expect.assertions(1);
    const id = signal(1);
    let seen = "";
    using _ = own(() => {
      const t = task((): number | Promise<number> => (get(id) === 1 ? 1 : never()));
      effect(() => {
        get(t);
        seen = shown(t);
      });
    });
    set(id, 2);
    expect(seen).toBe("pending:1");
  });

  test("a load that supersedes one in flight runs no subscriber", () => {
    expect.assertions(1);
    const id = signal(1);
    let runs = 0;
    let loads = 0;
    using _ = own(() => {
      const t = task(() => {
        get(id);
        loads++;
        return never();
      });
      effect(() => {
        get(t);
        runs++;
      });
    });
    set(id, 2);
    set(id, 3);
    expect([loads, runs]).toStrictEqual([3, 1]);
  });

  // Accepted tradeoff: landings are not batched with each other
  test("two loads that land in one turn are two runs of a subscriber of both", async () => {
    expect.assertions(1);
    let runs = 0;
    using _ = own(() => {
      const [a, b] = [task(() => Promise.resolve(1)), task(() => Promise.resolve(2))];
      effect(() => {
        get(a);
        get(b);
        runs++;
      });
    });
    await turn();
    expect(runs).toBe(3);
  });

  test("the same error again is a new record", () => {
    expect.assertions(1);
    const id = signal(1);
    const error = new Error("x");
    let runs = 0;
    using _ = own(() => {
      const t = task(() => {
        get(id);
        throw error;
      });
      effect(() => {
        get(t);
        runs++;
      });
    });
    set(id, 2);
    expect(runs).toBe(2);
  });

  // Accepted tradeoff: as every landing; a subscriber to the value alone does not run
  test("idle again is a new record", () => {
    expect.assertions(1);
    const id = signal(1);
    let runs = 0;
    using _ = own(() => {
      const t = task<string>(() => {
        get(id);
        return IDLE;
      });
      effect(() => {
        get(t);
        runs++;
      });
    });
    set(id, 2);
    expect(runs).toBe(2);
  });

  // The header's view: one branch for each status
  test("a view sees idle, loading, loaded, loading, failed, and idle", async () => {
    expect.assertions(1);
    const id = signal<number | undefined>(undefined);
    const seen: string[] = [];
    using _ = own(() => {
      const t = task(() => {
        const key = get(id);
        if (key === undefined) return IDLE;
        return key === 1 ? Promise.resolve("ada") : Promise.reject(new Error("x"));
      });
      effect(() => {
        get(t);
        seen.push(shown(t));
      });
    });
    for (const key of [1, 2, undefined]) {
      set(id, key);
      await turn();
    }
    expect(seen).toStrictEqual([
      "idle:undefined",
      "pending:undefined",
      "ready:ada",
      "pending:ada",
      "error:ada!Error: x",
      "idle:undefined",
    ]);
  });

  test("a record that a reader kept does not change after it", async () => {
    expect.assertions(1);
    const id = signal(1);
    using t = own(() => task(() => Promise.resolve(get(id))));
    await turn();
    const kept = t.r.v;
    set(id, 2);
    await turn();
    expect(kept).toStrictEqual({ status: TaskStatus.Ready, value: 1 });
  });

  test("no reader finds a status of one state with the value of another", async () => {
    expect.assertions(1);
    const id = signal(1);
    const seen: [TaskStatus, number | undefined][] = [];
    using _ = own(() => {
      const t = task(() =>
        get(id) === 2 ? Promise.reject(new Error("x")) : Promise.resolve(get(id)),
      );
      const status = computed(() => get(t).status);
      const value = computed(() => get(t).value);
      effect(() => {
        seen.push([get(status), get(value)]);
      });
    });
    await turn();
    set(id, 2);
    await turn();
    set(id, 3);
    await turn();
    expect(seen).toStrictEqual([
      [TaskStatus.Pending, undefined],
      [TaskStatus.Ready, 1],
      [TaskStatus.Pending, 1],
      [TaskStatus.Error, 1],
      [TaskStatus.Pending, 1],
      [TaskStatus.Ready, 3],
    ]);
  });
});

describe("torn reads", () => {
  // Any state that an effect writes has this: the header's "compare a key the value carries". Each
  // target reads the task and another signal, and what it shows is the key there is then
  const reader = (
    show: (t: Task<{ key: number }>, id: Signal<number>) => () => unknown,
  ): string[] => {
    const [id, other] = [signal(1), signal(1)];
    const seen: string[] = [];
    using _ = own(() => {
      const t = task(() => ({ key: get(id) }));
      const read = show(t, id);
      effect(() => {
        get(other);
        seen.push(`${id.v}:${String(read())}`);
      });
    });
    seen.length = 0;
    batch(() => {
      set(id, 2);
      set(other, 2);
    });
    return seen;
  };

  test("trap: after a batch over the key and another signal, a subscriber of that and the task runs with the last record", () => {
    expect.assertions(1);
    expect(reader((t) => () => get(t).value?.key)).toStrictEqual(["2:1", "2:2"]);
  });

  test("a computed that compares the key the value carries never shows the last one's", () => {
    expect.assertions(1);
    const seen = reader((t, id) => {
      const mine = computed(() => {
        const { value } = get(t);
        return value?.key === get(id) ? value.key : undefined;
      });
      return () => get(mine);
    });
    expect([seen.includes("2:1"), seen.at(-1)]).toStrictEqual([false, "2:2"]);
  });

  // `v?.key === get(id) ? v.x : …` is true when both are undefined
  test("trap: with a key that may be undefined, that comparison is true of no value", () => {
    expect.assertions(1);
    const id = signal<number | undefined>(undefined);
    using t = own(() => task((): { key: number } | Promise<{ key: number }> => never()));
    expect(t.r.v.value?.key === id.v).toBe(true);
  });
});

describe("a subscriber's throw", () => {
  test("at the pending state reaches who wrote the input, and the load lands", async () => {
    expect.assertions(2);
    const id = signal(1);
    const l = loader<number, string>();
    using t = own(() => {
      const r = task((): string | Promise<string> => (get(id) === 1 ? "one" : l.load(get(id))));
      effect(() => {
        if (get(r).status === TaskStatus.Pending) throw new Error("reader");
      });
      return r;
    });
    expect(() => {
      set(id, 2);
    }).toThrow("reader");
    await l.calls[0].resolve("two");
    expect(shown(t.r)).toBe("ready:two");
  });

  test("keeps no other subscriber from the state", () => {
    expect.assertions(2);
    const id = signal(1);
    const seen: unknown[] = [];
    using _ = own(() => {
      const t = task(() => get(id));
      effect(() => {
        if (get(t).value === 2) throw new Error("reader");
      });
      effect(() => {
        seen.push(get(t).value);
      });
    });
    expect(() => {
      set(id, 2);
    }).toThrow("reader");
    expect(seen).toStrictEqual([1, 2]);
  });

  // Inherited from the core: a throw out of a first run disposes what was being made
  test("of what fn writes in its first run throws out of task", () => {
    expect.assertions(1);
    const s = signal(1);
    expect(() => {
      using _ = own(() => {
        effect(() => {
          if (get(s) === 2) throw new Error("reader");
        });
        task(() => {
          set(s, 2);
        });
      });
    }).toThrow("reader");
  });
});

describe("what is tracked", () => {
  test("a load called untracked has no inputs of its own", () => {
    expect.assertions(1);
    const locale = signal("en");
    let runs = 0;
    using _ = own(() =>
      task(() => {
        runs++;
        return untracked(() => get(locale));
      }),
    );
    set(locale, "fr");
    expect(runs).toBe(1);
  });

  test("untracked around abortable: the load's reads are not followed, and it is aborted", () => {
    expect.assertions(1);
    const [id, locale] = [signal(1), signal("en")];
    const abortSignals: AbortSignal[] = [];
    using _ = own(() => {
      effect(() => {
        get(id);
        untracked(() => {
          abortable(
            (abort) => {
              get(locale);
              abortSignals.push(abort);
              return never();
            },
            noop,
            noop,
          );
        });
      });
    });
    set(locale, "fr");
    set(id, 2);
    expect(abortSignals.map((s) => s.aborted)).toStrictEqual([true, false]);
  });

  test("what fn reads before it throws is an input", () => {
    expect.assertions(1);
    const id = signal(1);
    using t = own(() =>
      task(() => {
        if (get(id) === 1) throw new Error("x");
        return get(id);
      }),
    );
    set(id, 2);
    expect(shown(t.r)).toBe("ready:2");
  });

  // Nothing was read before the throw, so nothing can run it again
  test("trap: an fn that throws before it reads anything never runs again", () => {
    expect.assertions(1);
    const id = signal(1);
    let broken = true;
    using t = own(() =>
      task(() => {
        if (broken) throw new Error("x");
        return get(id);
      }),
    );
    broken = false;
    set(id, 2);
    expect(shown(t.r)).toBe("error:undefined!Error: x");
  });

  test("a child effect of fn that reads the task does not run fn again", async () => {
    expect.assertions(1);
    let runs = 0;
    const id = signal(1);
    using _ = own(() => {
      const r: Task<number> = task(() => {
        runs++;
        if (get(id) === 2) {
          effect(() => {
            get(r);
          });
        }
        return Promise.resolve(runs);
      });
    });
    set(id, 2);
    await turn();
    expect(runs).toBe(2);
  });

  test("a landing subscribes nothing: what its subscribers read is theirs", async () => {
    expect.assertions(1);
    const s = signal(1);
    let runs = 0;
    const l = loader<number, string>();
    using _ = own(() => {
      const t = task(() => {
        runs++;
        return l.load(1);
      });
      effect(() => {
        if (get(t).status === TaskStatus.Ready) get(s);
      });
    });
    await l.calls[0].resolve("a");
    set(s, 2);
    expect(runs).toBe(1);
  });
});

describe("development errors in the core", () => {
  // oxlint-disable-next-line node/no-process-env
  const DEV = process.env.NODE_ENV !== "production";

  test.serial.if(DEV)("abortable in a computed throws", () => {
    expect.assertions(1);
    using _ = spyOn(console, "warn").mockImplementation(noop);
    const c = computed(() => {
      abortable(never, noop, noop);
    });
    expect(() => {
      get(c);
    }).toThrow("stage1: ");
  });

  test.if(DEV)("a set of a task in a computed throws", () => {
    expect.assertions(1);
    using t = own(() => task(never));
    const c = computed(() => {
      set(t.r, { status: TaskStatus.Pending, value: undefined });
    });
    expect(() => {
      get(c);
    }).toThrow("stage1: ");
  });
});

test("abortable with handlers returns nothing, so an effect may return it", () => {
  expect.assertions(1);
  using t = own(() => abortable(never, noop, noop));
  expect(t.r).toBeUndefined();
});
