// What transact promises: src/composables/transact.ts (header and JSDoc) and README
// "Compensation". Its staging is a copy of transaction's: "transact: staging" checks it against
// transaction itself on seeded random scripts (test/unit/transaction.test.ts pins transaction's
// own); the rest covers what compensation adds. Run in both modes: `bun test` and
// `NODE_ENV=production bun test`.

// Exercise callable then properties.
// oxlint-disable unicorn/no-thenable
// The staging test's seeded PRNG:
// oxlint-disable no-bitwise unicorn/prefer-math-trunc

import { describe, expect, expectTypeOf, spyOn, test } from "bun:test";
import { transact, type Transactable } from "../../src/composables/transact.ts";
import { type Sync, type Transaction, transaction } from "../../src/composables/transaction.ts";
import {
  type AnySignal,
  batch,
  computed,
  defer,
  dispose,
  effect,
  get,
  owner,
  type ReadonlySignal,
  type Scope,
  scope,
  set,
  type Signal,
  signal,
} from "../../src/signal.ts";
import { captureReports } from "../fixtures/reports.ts";

// oxlint-disable-next-line node/no-process-env
const DEV = process.env.NODE_ENV !== "production";

/** What `fn` throws; fails the test if it returns. */
const thrown = (fn: () => unknown): unknown => {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error("expected a throw");
};

/** Runs `fn` in a scope that `using` disposes, with what it returns as `r`. */
const own = <T>(fn: () => T): { r: T } & Disposable => {
  let r!: T;
  const sc = scope(() => {
    r = fn();
  });
  return {
    r,
    [Symbol.dispose]: () => {
      dispose(sc);
    },
  };
};

/** An effect logging what `read` returns on each run, disposed by `using`. */
const watch = <T>(read: () => T): { log: T[] } & Disposable => {
  const log: T[] = [];
  const sc = scope(() => {
    effect(() => {
      log.push(read());
    });
  });
  return {
    log,
    [Symbol.dispose]: () => {
      dispose(sc);
    },
  };
};

/** A resource that records whether it was closed. */
interface Resource {
  readonly name: string;
  closed: boolean;
  close: () => void;
}

const resource = (name: string): Resource => {
  // oxlint-disable-next-line oxclippy/let-and-return -- close refers to it
  const r: Resource = {
    name,
    closed: false,
    close: () => {
      r.closed = true;
    },
  };
  return r;
};

describe("transact", () => {
  test("returns what its callback returns", () => {
    expect.assertions(1);
    expect(transact(() => 42)).toBe(42);
  });

  test("publishes the staged writes when its callback returns", () => {
    expect.assertions(1);
    const a = signal(1);
    transact((tx) => {
      tx.set(a, 2);
    });
    expect(a.v).toBe(2);
  });

  test("publishes nothing when its callback throws", () => {
    expect.assertions(1);
    const a = signal(1);
    thrown(() => {
      transact((tx) => {
        tx.set(a, 2);
        throw new Error("abort");
      });
    });
    expect(a.v).toBe(1);
  });

  test("runs no errdefer fn when its callback returns", () => {
    expect.assertions(1);
    const log: string[] = [];
    transact((tx) => {
      tx.errdefer(() => {
        log.push("a");
      });
    });
    expect(log).toEqual([]);
  });

  test("runs every errdefer fn, newest first, when its callback throws", () => {
    expect.assertions(1);
    const log: string[] = [];
    thrown(() => {
      transact((tx) => {
        tx.errdefer(() => {
          log.push("a");
        });
        tx.errdefer(() => {
          log.push("b");
        });
        tx.errdefer(() => {
          log.push("c");
        });
        throw new Error("abort");
      });
    });
    expect(log).toEqual(["c", "b", "a"]);
  });

  test("passes the callback's error to every errdefer fn", () => {
    expect.assertions(1);
    const error = new Error("abort");
    const seen: unknown[] = [];
    thrown(() => {
      transact((tx) => {
        tx.errdefer((e) => {
          seen.push(e);
        });
        tx.errdefer((e) => {
          seen.push(e);
        });
        throw error;
      });
    });
    expect(seen).toEqual([error, error]);
  });

  test("propagates the callback's error as thrown", () => {
    expect.assertions(1);
    const error = new Error("abort");
    expect(
      thrown(() => {
        transact((tx) => {
          tx.errdefer(() => {});
          throw error;
        });
      }),
    ).toBe(error);
  });

  test("propagates a thrown undefined as undefined", () => {
    expect.assertions(1);
    expect(
      thrown(() => {
        transact((tx) => {
          tx.errdefer(() => {});
          // oxlint-disable-next-line no-throw-literal only-throw-error -- a thrown undefined
          throw undefined;
        });
      }),
    ).toBeUndefined();
  });

  test("passes a thrown undefined to an errdefer fn", () => {
    expect.assertions(1);
    const seen: unknown[] = [];
    thrown(() => {
      transact((tx) => {
        tx.errdefer((e) => {
          seen.push(e);
        });
        // oxlint-disable-next-line no-throw-literal only-throw-error -- a thrown undefined
        throw undefined;
      });
    });
    expect(seen).toEqual([undefined]);
  });

  test("an errdefer fn reads the committed values, not the staged ones", () => {
    expect.assertions(1);
    const a = signal(1);
    let seen: number | undefined;
    thrown(() => {
      transact((tx) => {
        tx.errdefer(() => {
          seen = get(a);
        });
        tx.set(a, 2);
        throw new Error("abort");
      });
    });
    expect(seen).toBe(1);
  });

  test("an error the callback catches runs no errdefer fn", () => {
    expect.assertions(1);
    const log: string[] = [];
    transact((tx) => {
      tx.errdefer(() => {
        log.push("a");
      });
      try {
        throw new Error("caught");
      } catch {
        // handled
      }
    });
    expect(log).toEqual([]);
  });

  test("types", () => {
    expect.assertions(0);
    expectTypeOf(transact).not.toBeAny();
    expectTypeOf(transact).toBeFunction();
    expectTypeOf(transact<number>).parameters.toEqualTypeOf<[fn: (tx: Transactable) => number]>();
    expectTypeOf(transact<number>).returns.not.toBeAny();
    expectTypeOf(transact<number>).returns.not.toBeNever();
    expectTypeOf(transact<number>).returns.toEqualTypeOf<number>();
    expectTypeOf(transact<Promise<number>>).parameters.toEqualTypeOf<
      [fn: (tx: Transactable) => never]
    >();
    expectTypeOf<keyof Transactable>().toEqualTypeOf<"errdefer" | "get" | "set" | "transaction">();
    expectTypeOf<Pick<Transactable, "errdefer" | "get" | "set" | "transaction">>().toEqualTypeOf<{
      get: <T>(source: ReadonlySignal<T>) => T;
      set: <T>(signal: AnySignal<unknown, T>, value: NoInfer<T>) => void;
      errdefer: (fn: (error: unknown) => void) => void;
      transaction: <R>(fn: (tx: Transactable) => Sync<R>) => R;
    }>();
    // A `transact` handle goes where a transaction's does
    expectTypeOf<Transactable>().toExtend<Transaction>();
    expectTypeOf<Transactable>().toExtend<{ get: Transaction["get"] }>();
    // Never invoked: tsc checks the calls
    expectTypeOf(() => {
      const a = signal(1);
      const union = signal<"x" | "y">("x");
      const one = computed(() => 1);
      const total = (r: Transaction): number => r.get(a) * 2;
      expectTypeOf(transact(() => "s")).toEqualTypeOf<string>();
      transact((tx) => {
        expectTypeOf(tx).toEqualTypeOf<Transactable>();
        expectTypeOf(tx.get(a)).toEqualTypeOf<number>();
        expectTypeOf(total(tx)).toEqualTypeOf<number>();
        tx.set(union, "y");
        // @ts-expect-error - a union signal takes its members only
        tx.set(union, "z");
        const view: ReadonlySignal<number> = a;
        // @ts-expect-error - a readonly view cannot be written
        tx.set(view, 2);
        const common: AnySignal<unknown, "x"> = signal<"x">("x");
        tx.set(common, "x");
        // @ts-expect-error - a computed is not written
        tx.set(one, 1);
        tx.errdefer((e) => {
          expectTypeOf(e).toBeUnknown();
        });
        tx.errdefer(() => {});
        expectTypeOf(
          tx.transaction((inner) => {
            expectTypeOf(inner).toEqualTypeOf<Transactable>();
            inner.errdefer(() => {});
            return 1;
          }),
        ).toEqualTypeOf<number>();
        const { errdefer, transaction: savepoint, get: read } = tx;
        expectTypeOf(errdefer).toEqualTypeOf<(fn: (error: unknown) => void) => void>();
        expectTypeOf(savepoint((inner) => inner.get(a))).toEqualTypeOf<number>();
        expectTypeOf(read(union)).toEqualTypeOf<"x" | "y">();
        // @ts-expect-error - a savepoint is synchronous
        void tx.transaction(async () => {});
        // A savepoint of an ordinary transaction takes a `transact` handle too
        transaction((plain) => plain.transaction(() => total(tx)));
      });
      // @ts-expect-error - transact is synchronous
      void transact(async () => {});
      // @ts-expect-error - a callable then is unsupported
      transact(() => ({ then() {} }));
      transact((tx) => {
        // @ts-expect-error - errdefer takes a function
        tx.errdefer(1);
      });
    }).toBeFunction();
  });
});

describe("transact: savepoints", () => {
  test("a savepoint receives the outer handle", () => {
    expect.assertions(1);
    transact((tx) => {
      tx.transaction((inner) => {
        expect(inner).toBe(tx);
      });
    });
  });

  test("a thrown savepoint runs the fns registered in it, newest first", () => {
    expect.assertions(1);
    const log: string[] = [];
    transact((tx) => {
      thrown(() => {
        tx.transaction((inner) => {
          inner.errdefer(() => {
            log.push("a");
          });
          inner.errdefer(() => {
            log.push("b");
          });
          throw new Error("abort savepoint");
        });
      });
    });
    expect(log).toEqual(["b", "a"]);
  });

  test("a thrown savepoint leaves the fns registered before it", () => {
    expect.assertions(1);
    const log: string[] = [];
    transact((tx) => {
      tx.errdefer(() => {
        log.push("outer");
      });
      thrown(() => {
        tx.transaction((inner) => {
          inner.errdefer(() => {
            log.push("inner");
          });
          throw new Error("abort savepoint");
        });
      });
    });
    expect(log).toEqual(["inner"]);
  });

  test("a thrown savepoint passes its own error to its fns", () => {
    expect.assertions(1);
    const error = new Error("abort savepoint");
    const seen: unknown[] = [];
    transact((tx) => {
      thrown(() => {
        tx.transaction((inner) => {
          inner.errdefer((e) => {
            seen.push(e);
          });
          throw error;
        });
      });
    });
    expect(seen).toEqual([error]);
  });

  test("a thrown savepoint propagates its error as thrown", () => {
    expect.assertions(1);
    const error = new Error("abort savepoint");
    expect(
      transact((tx) =>
        thrown(() => {
          tx.transaction((inner) => {
            inner.errdefer(() => {});
            throw error;
          });
        }),
      ),
    ).toBe(error);
  });

  test("a returned savepoint's fns run when its transaction throws later", () => {
    expect.assertions(1);
    const log: string[] = [];
    thrown(() => {
      transact((tx) => {
        tx.transaction((inner) => {
          inner.errdefer(() => {
            log.push("inner");
          });
        });
        throw new Error("abort");
      });
    });
    expect(log).toEqual(["inner"]);
  });

  test("a returned savepoint's fns run when an enclosing savepoint throws", () => {
    expect.assertions(1);
    const log: string[] = [];
    transact((tx) => {
      tx.errdefer(() => {
        log.push("root");
      });
      thrown(() => {
        tx.transaction((middle) => {
          middle.errdefer(() => {
            log.push("middle");
          });
          middle.transaction((inner) => {
            inner.errdefer(() => {
              log.push("inner");
            });
          });
          throw new Error("abort middle");
        });
      });
    });
    expect(log).toEqual(["inner", "middle"]);
  });

  test("an uncaught savepoint throw runs every fn once, newest first", () => {
    expect.assertions(1);
    const log: string[] = [];
    thrown(() => {
      transact((tx) => {
        tx.errdefer(() => {
          log.push("root");
        });
        tx.transaction((middle) => {
          middle.errdefer(() => {
            log.push("middle");
          });
          middle.transaction((inner) => {
            inner.errdefer(() => {
              log.push("inner");
            });
            throw new Error("abort");
          });
        });
      });
    });
    expect(log).toEqual(["inner", "middle", "root"]);
  });

  test("a returned sibling's fns stay through a thrown sibling's compensation", () => {
    expect.assertions(1);
    const log: string[] = [];
    thrown(() => {
      transact((tx) => {
        tx.errdefer(() => {
          log.push("root");
        });
        tx.transaction((first) => {
          first.errdefer(() => {
            log.push("first");
          });
        });
        thrown(() => {
          tx.transaction((second) => {
            second.errdefer(() => {
              log.push("second");
            });
            throw new Error("abort second");
          });
        });
        tx.transaction((third) => {
          third.errdefer(() => {
            log.push("third");
          });
        });
        throw new Error("abort");
      });
    });
    expect(log).toEqual(["second", "third", "first", "root"]);
  });

  test("each fn receives the error that ended its level", () => {
    expect.assertions(1);
    const inner = new Error("abort savepoint");
    const outer = new Error("abort");
    const seen: [string, unknown][] = [];
    thrown(() => {
      transact((tx) => {
        tx.errdefer((e) => {
          seen.push(["root", e]);
        });
        thrown(() => {
          tx.transaction((nested) => {
            nested.errdefer((e) => {
              seen.push(["nested", e]);
            });
            throw inner;
          });
        });
        throw outer;
      });
    });
    expect(seen).toEqual([
      ["nested", inner],
      ["root", outer],
    ]);
  });

  test("the handle registers again after a thrown savepoint", () => {
    expect.assertions(1);
    const log: string[] = [];
    thrown(() => {
      transact((tx) => {
        thrown(() => {
          tx.transaction(() => {
            throw new Error("abort savepoint");
          });
        });
        tx.errdefer(() => {
          log.push("after");
        });
        throw new Error("abort");
      });
    });
    expect(log).toEqual(["after"]);
  });

  test("a thrown savepoint's writes are discarded, back to its parent's staged values", () => {
    expect.assertions(1);
    const a = signal(1);
    expect(
      transact((tx) => {
        tx.set(a, 2);
        thrown(() => {
          tx.transaction((inner) => {
            inner.errdefer(() => {});
            inner.set(a, 3);
            throw new Error("abort savepoint");
          });
        });
        return tx.get(a);
      }),
    ).toBe(2);
  });

  test("nested fallback: the failed primary is closed, the fallback published, the shared resource kept", () => {
    expect.assertions(4);
    // oxlint-disable-next-line unicorn/no-useless-undefined
    const active = signal<Resource | undefined>(undefined);
    const shared = resource("shared");
    const primary = resource("primary");
    const fallback = resource("fallback");
    transact((tx) => {
      tx.errdefer(() => {
        shared.close();
      });
      try {
        tx.transaction((inner) => {
          inner.errdefer(() => {
            primary.close();
          });
          inner.set(active, primary);
          throw new Error("primary failed validation");
        });
      } catch {
        tx.errdefer(() => {
          fallback.close();
        });
        tx.set(active, fallback);
      }
    });
    expect(primary.closed).toBe(true);
    expect(active.v).toBe(fallback);
    expect(fallback.closed).toBe(false);
    expect(shared.closed).toBe(false);
  });
});

describe("transact: handles", () => {
  /** Each handle method, called as an app would. */
  const uses = {
    get: (tx: Transactable) => tx.get(signal(1)),
    set: (tx: Transactable) => {
      tx.set(signal(1), 2);
    },
    errdefer: (tx: Transactable) => {
      tx.errdefer(() => {});
    },
    transaction: (tx: Transactable) => tx.transaction(() => 1),
  };
  const names = Object.keys(uses) as (keyof typeof uses)[];

  test.each(names)("tx.%s throws once its transaction has returned", (name) => {
    expect.assertions(1);
    const kept = transact((tx) => {
      tx.errdefer(() => {});
      return tx;
    });
    expect(() => uses[name](kept)).toThrow();
  });

  test.each(names)("tx.%s throws once its transaction has thrown", (name) => {
    expect.assertions(1);
    let kept!: Transactable;
    thrown(() => {
      transact((tx) => {
        kept = tx;
        tx.errdefer(() => {});
        throw new Error("abort");
      });
    });
    expect(() => uses[name](kept)).toThrow();
  });

  test.each(names)("a subscriber running at publication cannot call tx.%s", (name) => {
    expect.assertions(1);
    const a = signal(1);
    let kept: Transactable | undefined;
    let error: unknown;
    using _ = own(() => {
      effect(() => {
        const handle = kept;
        if (get(a) === 2 && handle !== undefined) error = thrown(() => uses[name](handle));
      });
    });
    transact((tx) => {
      kept = tx;
      tx.set(a, 2);
    });
    expect(error).toBeInstanceOf(Error);
  });

  test("detached errdefer registers a fn", () => {
    expect.assertions(1);
    const log: string[] = [];
    thrown(() => {
      transact(({ errdefer }) => {
        errdefer(() => {
          log.push("a");
        });
        throw new Error("abort");
      });
    });
    expect(log).toEqual(["a"]);
  });

  test("detached transaction runs a savepoint that compensates", () => {
    expect.assertions(1);
    const log: string[] = [];
    transact(({ transaction: savepoint }) => {
      thrown(() => {
        savepoint((inner) => {
          inner.errdefer(() => {
            log.push("a");
          });
          throw new Error("abort savepoint");
        });
      });
    });
    expect(log).toEqual(["a"]);
  });

  test("detached get and set stage writes", () => {
    expect.assertions(1);
    const a = signal(1);
    expect(
      transact(({ get: read, set: write }) => {
        write(a, 2);
        return read(a);
      }),
    ).toBe(2);
  });

  test("a function taking a transaction's handle reads transact's staged values", () => {
    expect.assertions(1);
    const a = signal(1);
    const double = (r: { get: Transaction["get"] }): number => r.get(a) * 2;
    expect(
      transact((tx) => {
        tx.set(a, 5);
        return double(tx);
      }),
    ).toBe(10);
  });

  test("an inner transact call that returned keeps its fns from the outer call's throw", () => {
    expect.assertions(1);
    const log: string[] = [];
    thrown(() => {
      transact(() => {
        transact((inner) => {
          inner.errdefer(() => {
            log.push("inner");
          });
        });
        throw new Error("abort outer");
      });
    });
    expect(log).toEqual([]);
  });

  test("an inner transact call's throw runs none of the outer call's fns", () => {
    expect.assertions(1);
    const log: string[] = [];
    transact((outer) => {
      outer.errdefer(() => {
        log.push("outer");
      });
      thrown(() => {
        transact((inner) => {
          inner.errdefer(() => {
            log.push("inner");
          });
          throw new Error("abort inner");
        });
      });
    });
    expect(log).toEqual(["inner"]);
  });

  test("a fn registered through the outer handle inside an inner transact call belongs to the outer one", () => {
    expect.assertions(1);
    const log: string[] = [];
    thrown(() => {
      transact((outer) => {
        transact(() => {
          outer.errdefer(() => {
            log.push("outer");
          });
        });
        throw new Error("abort outer");
      });
    });
    expect(log).toEqual(["outer"]);
  });

  test("an errdefer fn may call transact, which publishes", () => {
    expect.assertions(1);
    const a = signal(1);
    thrown(() => {
      transact((tx) => {
        tx.errdefer(() => {
          transact((own_) => {
            own_.set(a, 2);
          });
        });
        throw new Error("abort");
      });
    });
    expect(a.v).toBe(2);
  });

  test.serial("a transact call in an errdefer fn compensates on its own throw", () => {
    captureReports();
    expect.assertions(1);
    const log: string[] = [];
    // Its throw is the outer fn's: logged in development builds
    using _ = spyOn(console, "error").mockImplementation(() => {});
    thrown(() => {
      transact((tx) => {
        tx.errdefer(() => {
          log.push("outer");
        });
        tx.errdefer(() => {
          transact((own_) => {
            own_.errdefer(() => {
              log.push("own");
            });
            throw new Error("abort own");
          });
        });
        throw new Error("abort");
      });
    });
    expect(log).toEqual(["own", "outer"]);
  });
});

describe("transact: errors", () => {
  test.serial("errdefer fns that throw leave the rest to run", () => {
    captureReports();
    expect.assertions(1);
    const log: string[] = [];
    using _ = spyOn(console, "error").mockImplementation(() => {});
    thrown(() => {
      transact((tx) => {
        tx.errdefer(() => {
          log.push("a");
        });
        tx.errdefer(() => {
          log.push("b");
          throw new Error("b failed");
        });
        tx.errdefer(() => {
          log.push("c");
          throw new Error("c failed");
        });
        throw new Error("abort");
      });
    });
    expect(log).toEqual(["c", "b", "a"]);
  });

  test.serial("an errdefer fn's throw leaves the callback's error to propagate", () => {
    captureReports();
    expect.assertions(1);
    const error = new Error("abort");
    using _ = spyOn(console, "error").mockImplementation(() => {});
    expect(
      thrown(() => {
        transact((tx) => {
          tx.errdefer(() => {
            throw new Error("compensation failed");
          });
          throw error;
        });
      }),
    ).toBe(error);
  });

  test.serial.if(!DEV)("compensation and rethrow survive a queueMicrotask failure", () => {
    expect.assertions(3);
    const original = new Error("abort");
    const conn = resource("connection");
    using queue = spyOn(globalThis, "queueMicrotask").mockImplementation(() => {
      throw new Error("cannot queue a microtask");
    });
    const error = thrown(() => {
      transact((tx) => {
        tx.errdefer(conn.close);
        tx.errdefer(() => {
          throw new Error("compensation failed");
        });
        throw original;
      });
    });
    expect(queue).toHaveBeenCalledTimes(1);
    expect(conn.closed).toBe(true);
    expect(error).toBe(original);
  });

  test.if(DEV)("a development build logs each errdefer fn's throw", () => {
    expect.assertions(1);
    const first = new Error("b failed");
    const second = new Error("a failed");
    using spy = spyOn(console, "error").mockImplementation(() => {});
    thrown(() => {
      transact((tx) => {
        tx.errdefer(() => {
          throw second;
        });
        tx.errdefer(() => {
          throw first;
        });
        throw new Error("abort");
      });
    });
    expect(spy.mock.calls).toEqual([
      ["stage1: an errdefer callback threw", first],
      ["stage1: an errdefer callback threw", second],
    ]);
  });

  test.serial(
    "errdefer failures are reported in unwind order after the original throw",
    async () => {
      expect.assertions(4);
      const reports = captureReports();
      using logs = spyOn(console, "error").mockImplementation(() => {});
      const original = new Error("abort");
      const second = new Error("second");
      const first = new Error("compensation");
      expect(() =>
        transact((tx) => {
          tx.errdefer(() => {
            throw second;
          });
          tx.errdefer(() => {
            throw first;
          });
          throw original;
        }),
      ).toThrow(original);
      expect(logs).toHaveBeenCalledTimes(DEV ? 2 : 0);
      expect(reports).not.toHaveBeenCalled();
      await Promise.resolve();
      expect(reports.mock.calls).toEqual(DEV ? [] : [[first], [second]]);
    },
  );

  test("a subscriber's throw after publishing runs no errdefer fn", () => {
    expect.assertions(2);
    const a = signal(1);
    const boom = new Error("subscriber failed");
    const log: string[] = [];
    using _ = own(() => {
      effect(() => {
        if (get(a) === 2) throw boom;
      });
    });
    expect(
      thrown(() => {
        transact((tx) => {
          tx.errdefer(() => {
            log.push("a");
          });
          tx.set(a, 2);
        });
      }),
    ).toBe(boom);
    expect(log).toEqual([]);
  });

  test.serial("a subscriber's throw on an errdefer fn's write counts as that fn's throw", () => {
    captureReports();
    expect.assertions(2);
    const status = signal("open");
    const error = new Error("abort");
    const log: string[] = [];
    using _ = own(() => {
      effect(() => {
        if (get(status) === "closed") throw new Error("subscriber failed");
      });
    });
    // oxlint-disable-next-line no-unused-vars -- disposed when the block ends
    using quiet = spyOn(console, "error").mockImplementation(() => {});
    expect(
      thrown(() => {
        transact((tx) => {
          tx.errdefer(() => {
            log.push("earlier");
          });
          tx.errdefer(() => {
            set(status, "closed");
          });
          throw error;
        });
      }),
    ).toBe(error);
    expect(log).toEqual(["earlier"]);
  });
});

describe("transact: compensation context", () => {
  test("an errdefer fn's reads subscribe no effect", () => {
    expect.assertions(1);
    const x = signal(1);
    let runs = 0;
    using _ = own(() => {
      effect(() => {
        runs++;
        try {
          transact((tx) => {
            tx.errdefer(() => {
              get(x);
            });
            throw new Error("abort");
          });
        } catch {
          // handled
        }
      });
    });
    set(x, 2);
    expect(runs).toBe(1);
  });

  test("an errdefer fn runs under the owner of the code that called transact", () => {
    expect.assertions(1);
    let seen: unknown;
    let expected: unknown;
    using _ = own(() => {
      expected = owner();
      thrown(() => {
        transact((tx) => {
          tx.errdefer(() => {
            seen = owner();
          });
          throw new Error("abort");
        });
      });
    });
    expect(seen).toBe(expected);
  });

  test("at rest, an errdefer fn's write reaches its subscribers before the next fn runs", () => {
    expect.assertions(1);
    const status = signal("open");
    let seenByLater: string[] | undefined;
    using w = watch(() => get(status));
    thrown(() => {
      transact((tx) => {
        tx.errdefer(() => {
          seenByLater = [...w.log];
        });
        tx.errdefer(() => {
          set(status, "closed");
        });
        throw new Error("abort");
      });
    });
    expect(seenByLater).toEqual(["open", "closed"]);
  });

  test("inside a batch, the errdefer fns' writes reach subscribers when the batch ends", () => {
    expect.assertions(2);
    const status = signal("open");
    using w = watch(() => get(status));
    batch(() => {
      thrown(() => {
        transact((tx) => {
          tx.errdefer(() => {
            set(status, "closed");
          });
          throw new Error("abort");
        });
      });
      expect(w.log).toEqual(["open"]);
    });
    expect(w.log).toEqual(["open", "closed"]);
  });

  test("an errdefer fn may dispose a scope made in the callback", () => {
    expect.assertions(1);
    // oxlint-disable-next-line unicorn/no-useless-undefined
    const active = signal<Scope | undefined>(undefined);
    const log: string[] = [];
    thrown(() => {
      transact((tx) => {
        const provisional = scope(() => {
          defer(() => {
            log.push("disposed");
          });
        });
        tx.errdefer(() => {
          dispose(provisional);
        });
        tx.set(active, provisional);
        throw new Error("validation failed");
      });
    });
    expect(log).toEqual(["disposed"]);
  });

  test("a scope whose body throws before its errdefer is registered: only the earlier fns run", () => {
    expect.assertions(1);
    const log: string[] = [];
    thrown(() => {
      transact((tx) => {
        tx.errdefer(() => {
          log.push("earlier");
        });
        const provisional = scope(() => {
          defer(() => {
            log.push("scope cleanup");
          });
          throw new Error("init failed");
        });
        tx.errdefer(() => {
          dispose(provisional);
        });
      });
    });
    expect(log).toEqual(["scope cleanup", "earlier"]);
  });

  test("resource replacement: in a batch, the old resource closes after the new one is published, before subscribers run", () => {
    expect.assertions(3);
    const first = resource("first");
    const next = resource("next");
    const active = signal(first);
    const seen: [string, boolean][] = [];
    using _ = own(() => {
      effect(() => {
        seen.push([get(active).name, first.closed]);
      });
    });
    batch(() => {
      const previous = get(active);
      transact((tx) => {
        tx.errdefer(() => {
          next.close();
        });
        tx.set(active, next);
      });
      previous.close();
    });
    expect(first.closed).toBe(true);
    expect(next.closed).toBe(false);
    expect(seen).toEqual([
      ["first", false],
      ["next", true],
    ]);
  });

  test("resource replacement: a failed acquisition closes the new resource and keeps the old one", () => {
    expect.assertions(3);
    const first = resource("first");
    const next = resource("next");
    const active = signal(first);
    thrown(() => {
      batch(() => {
        const previous = get(active);
        transact((tx) => {
          tx.errdefer(() => {
            next.close();
          });
          tx.set(active, next);
          throw new Error("validation failed");
        });
        previous.close();
      });
    });
    expect(next.closed).toBe(true);
    expect(first.closed).toBe(false);
    expect(active.v).toBe(first);
  });

  test("an errdefer fn may restore a map entry the callback replaced", () => {
    expect.assertions(1);
    const registry = new Map([["key", "old"]]);
    thrown(() => {
      transact((tx) => {
        const previous = registry.get("key");
        registry.set("key", "new");
        tx.errdefer(() => {
          if (previous === undefined) registry.delete("key");
          else registry.set("key", previous);
        });
        throw new Error("validation failed");
      });
    });
    expect(registry.get("key")).toBe("old");
  });
});

describe("transact: staging", () => {
  /** A step of a script: stage, read, or run a savepoint that returns or throws (caught). */
  type Step =
    | { op: "set"; at: number; value: number }
    | { op: "get"; at: number }
    | { op: "savepoint"; steps: Step[]; throws: boolean };

  /** Seeded random numbers, as test/unit/async-model.test.ts's: `r(n)` is in 0..n-1. */
  const random = (seed: number): ((n: number) => number) => {
    let s = Math.imul(seed, 2_654_435_761) >>> 0;
    return (n) => {
      s = (s + 1_831_565_813) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
      return ((t ^ (t >>> 14)) >>> 0) % n;
    };
  };

  const script = (r: (n: number) => number, depth: number): Step[] =>
    Array.from({ length: 1 + r(6) }, (): Step => {
      const roll = r(20);
      if (roll < 3 && depth < 3)
        return { op: "savepoint", steps: script(r, depth + 1), throws: r(2) === 0 };
      if (roll < 11) return { op: "set", at: r(4), value: r(3) };
      return { op: "get", at: r(4) };
    });

  /** Runs `steps` on `tx`, logging each read; a savepoint's throw is caught and logged. */
  const play = (
    tx: Transaction,
    signals: Signal<number>[],
    steps: Step[],
    log: unknown[],
  ): void => {
    for (const step of steps) {
      if (step.op === "set") tx.set(signals[step.at], step.value);
      else if (step.op === "get") log.push(tx.get(signals[step.at]));
      else {
        try {
          tx.transaction((inner) => {
            play(inner, signals, step.steps, log);
            if (step.throws) throw new Error("abort savepoint");
          });
        } catch {
          log.push("caught");
        }
      }
    }
  };

  /** What a run of `steps` reads, publishes, and whether it throws, through `run`. */
  const outcome = (
    run: (fn: (tx: Transaction) => void) => unknown,
    steps: Step[],
    throws: boolean,
  ): unknown[] => {
    const signals = [signal(0), signal(0), signal(0), signal(0)];
    const log: unknown[] = [];
    try {
      run((tx) => {
        play(tx, signals, steps, log);
        if (throws) throw new Error("abort");
      });
    } catch {
      log.push("thrown");
    }
    return [log, signals.map((s) => s.v)];
  };

  // The reference is transaction itself: staging, savepoints and publishing are its own
  test("random scripts read and publish what transaction's do", () => {
    expect.assertions(1);
    const r = random(1);
    const mismatches: unknown[] = [];
    for (let i = 0; i < 300; i++) {
      const steps = script(r, 0);
      const throws = r(10) < 3;
      const expected = outcome(transaction, steps, throws);
      const actual = outcome(transact, steps, throws);
      if (!Bun.deepEquals(actual, expected)) mismatches.push({ steps, throws, expected, actual });
    }
    expect(mismatches).toEqual([]);
  });
});

describe("transact: development checks", () => {
  const CLOSED = "stage1: a transaction handle used after its transaction ended";
  const BUSY = "stage1: a transaction handle used in an errdefer callback";
  const ASYNC =
    "stage1: a transaction callback returned a thenable (such as a promise); transactions are synchronous, so its staged writes were discarded";
  const untyped = transact as (fn: (tx: Transactable) => unknown) => unknown;
  const uses = {
    get: (tx: Transactable) => tx.get(signal(1)),
    set: (tx: Transactable) => {
      tx.set(signal(1), 2);
    },
    errdefer: (tx: Transactable) => {
      tx.errdefer(() => {});
    },
    transaction: (tx: Transactable) => tx.transaction(() => 1),
  };

  test.if(DEV)("errdefer once its transaction has returned throws the closed-handle error", () => {
    expect.assertions(1);
    const kept = transact((tx) => tx);
    expect(() => {
      kept.errdefer(() => {});
    }).toThrow(CLOSED);
  });

  test.if(DEV)(
    "tx.transaction once its transaction has returned throws the closed-handle error",
    () => {
      expect.assertions(1);
      const kept = transact((tx) => tx);
      expect(() => kept.transaction(() => 1)).toThrow(CLOSED);
    },
  );

  test.if(DEV).each(Object.keys(uses) as (keyof typeof uses)[])(
    "a detached %s used in an errdefer fn throws, after the callback's throw",
    (name) => {
      expect.assertions(1);
      let error: unknown;
      thrown(() => {
        transact((tx) => {
          const detached = { ...tx };
          tx.errdefer(() => {
            error = thrown(() => uses[name](detached));
          });
          throw new Error("abort");
        });
      });
      expect((error as Error).message).toBe(BUSY);
    },
  );

  test.if(DEV).each(Object.keys(uses) as (keyof typeof uses)[])(
    "a detached %s used in an errdefer fn throws, after a savepoint's throw",
    (name) => {
      expect.assertions(1);
      let error: unknown;
      transact((tx) => {
        const detached = { ...tx };
        thrown(() => {
          tx.transaction((inner) => {
            inner.errdefer(() => {
              error = thrown(() => uses[name](detached));
            });
            throw new Error("abort savepoint");
          });
        });
      });
      expect((error as Error).message).toBe(BUSY);
    },
  );

  test.if(DEV)("the handle is usable again after a savepoint's compensation", () => {
    expect.assertions(1);
    const a = signal(1);
    expect(
      transact((tx) => {
        thrown(() => {
          tx.transaction((inner) => {
            inner.errdefer(() => {});
            throw new Error("abort savepoint");
          });
        });
        tx.set(a, 2);
        return tx.get(a);
      }),
    ).toBe(2);
  });

  test.if(DEV)("a thenable result runs the errdefer fns with the thenable error", () => {
    expect.assertions(1);
    const seen: unknown[] = [];
    thrown(() =>
      untyped((tx) => {
        tx.errdefer((e) => {
          seen.push((e as Error).message);
        });
        return Promise.resolve();
      }),
    );
    expect(seen).toEqual([ASYNC]);
  });

  test.if(DEV)("a result whose then getter throws runs the errdefer fns with that error", () => {
    expect.assertions(1);
    const boom = new Error("then getter failed");
    const seen: unknown[] = [];
    thrown(() =>
      untyped((tx) => {
        tx.errdefer((e) => {
          seen.push(e);
        });
        return {
          get then(): never {
            throw boom;
          },
        };
      }),
    );
    expect(seen).toEqual([boom]);
  });

  test.if(DEV)("a savepoint's thenable result runs the fns registered in it", () => {
    expect.assertions(1);
    const log: string[] = [];
    transact((tx) => {
      const savepoint = tx.transaction as (fn: (tx: Transactable) => unknown) => unknown;
      thrown(() =>
        savepoint((inner) => {
          inner.errdefer(() => {
            log.push("inner");
          });
          return Promise.resolve();
        }),
      );
    });
    expect(log).toEqual(["inner"]);
  });

  test.if(DEV)(
    "Accepted tradeoff: a failure while publishing runs no errdefer fn, and leaves earlier writes published",
    () => {
      expect.assertions(2);
      const a = signal(1);
      const one = computed(() => 1);
      const log: string[] = [];
      thrown(() => {
        transact((tx) => {
          tx.errdefer(() => {
            log.push("a");
          });
          tx.set(a, 2);
          // The publishing set's dev check throws for a computed
          tx.set(one as unknown as Signal<number>, 2);
        });
      });
      expect(log).toEqual([]);
      expect(a.v).toBe(2);
    },
  );

  // Production builds drop the checks: the closed handle's missing array throws instead
  test.if(!DEV)("errdefer once its transaction has returned throws a TypeError", () => {
    expect.assertions(1);
    const kept = transact((tx) => tx);
    expect(() => {
      kept.errdefer(() => {});
    }).toThrow(TypeError);
  });

  // Production builds trust the types and publish what was staged before the callback returned
  test.if(!DEV)(
    "Accepted tradeoff: a promise-returning callback publishes and runs no errdefer fn",
    () => {
      expect.assertions(2);
      const a = signal(1);
      const log: string[] = [];
      untyped((tx) => {
        tx.errdefer(() => {
          log.push("a");
        });
        tx.set(a, 2);
        return Promise.resolve();
      });
      expect(a.v).toBe(2);
      expect(log).toEqual([]);
    },
  );
});

describe("transact in an app's build", () => {
  /** An app exporting `names` from `entry`, bundled unminified as its build would in `nodeEnv`. */
  const bundle = async (names: string, entry: string, nodeEnv: string): Promise<string> => {
    const file = JSON.stringify(Bun.resolveSync(entry, import.meta.dir));
    const out = await Bun.build({
      entrypoints: ["/app.ts"],
      files: { "/app.ts": `export ${names} from ${file};` },
      target: "browser",
      define: { "process.env.NODE_ENV": JSON.stringify(nodeEnv) },
    });
    return out.outputs[0].text();
  };

  const INDEX = "../../src/index.ts";
  /**
   * The code Bun bundled for the module at `path` (unminified, Bun heads each module's code with a
   * comment naming its path): to the next header, or the entry's exports.
   */
  const section = (code: string, path: string): string => {
    const start = code.indexOf(`// ${path}\n`);
    if (start === -1) return "";
    const ends = [code.indexOf("\n// src/", start + 1), code.indexOf("\nexport {", start)];
    return code.slice(start, Math.min(...ends.filter((end) => end !== -1))).trimEnd();
  };

  test("an app that uses transact bundles the same core as one that does not", async () => {
    expect.assertions(2);
    // transact imports untracked: the app without it imports untracked itself
    const without = section(
      await bundle("{ batch, effect, get, set, signal, untracked }", INDEX, "production"),
      "src/signal.ts",
    );
    const withIt = section(
      await bundle("{ batch, effect, get, set, signal, untracked, transact }", INDEX, "production"),
      "src/signal.ts",
    );
    expect(without).not.toBe("");
    expect(withIt).toBe(without);
  });

  test("an app that uses transact bundles the same transaction as one that does not", async () => {
    expect.assertions(2);
    const without = section(
      await bundle("{ transaction }", INDEX, "production"),
      "src/composables/transaction.ts",
    );
    const withIt = section(
      await bundle("{ transaction, transact }", INDEX, "production"),
      "src/composables/transaction.ts",
    );
    expect(without).not.toBe("");
    expect(withIt).toBe(without);
  });

  test("a production build keeps none of transact's check messages", async () => {
    expect.assertions(2);
    const code = await bundle("{ transact }", INDEX, "production");
    expect(code).not.toContain("errdefer callback");
    expect(code).not.toContain("transaction handle used");
  });

  // Guards the test above: the strings find the checks when they are bundled
  test("a development build keeps transact's check messages", async () => {
    expect.assertions(2);
    const code = await bundle("{ transact }", INDEX, "development");
    expect(code).toContain("errdefer callback");
    expect(code).toContain("transaction handle used");
  });
});
