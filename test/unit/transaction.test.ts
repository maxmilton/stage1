// What transaction promises: src/composables/transaction.ts (header and JSDoc), its stage1/lite and
// stage1/semilite copies, and README "Transactions". Run in both modes: `bun test` and `NODE_ENV=production bun test`.

// Exercise callable and noncallable then properties.
// oxlint-disable unicorn/no-thenable

import { describe, expect, expectTypeOf, test } from "bun:test";
import { type Sync, type Transaction, transaction } from "../../src/composables/transaction.ts";
import {
  type Transaction as LiteTransaction,
  transaction as liteTransaction,
} from "../../src/lite/composables/transaction.ts";
import * as lite from "../../src/lite/signal.ts";
import {
  type Transaction as SemiliteTransaction,
  transaction as semiliteTransaction,
} from "../../src/semilite/composables/transaction.ts";
import * as semilite from "../../src/semilite/signal.ts";
import {
  type AnySignal,
  batch,
  computed,
  dispose,
  effect,
  get,
  type ReadonlySignal,
  scope,
  set,
  type Signal,
  signal,
  sub,
} from "../../src/signal.ts";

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

describe("transaction", () => {
  test("returns what its callback returns", () => {
    expect.assertions(1);
    expect(transaction(() => 42)).toBe(42);
  });

  test("publishes a staged write once its callback returns", () => {
    expect.assertions(1);
    const a = signal(1);
    transaction((tx) => {
      tx.set(a, 10);
    });
    expect(a.v).toBe(10);
  });

  test("a staged write leaves the signal's value unchanged during the callback", () => {
    expect.assertions(1);
    const a = signal(1);
    expect(
      transaction((tx) => {
        tx.set(a, 10);
        return a.v;
      }),
    ).toBe(1);
  });

  test("tx.get reads the value staged for a signal", () => {
    expect.assertions(1);
    const a = signal(1);
    expect(
      transaction((tx) => {
        tx.set(a, 10);
        return tx.get(a);
      }),
    ).toBe(10);
  });

  test("tx.get reads an unstaged signal's current value", () => {
    expect.assertions(1);
    const a = signal(1);
    expect(transaction((tx) => tx.get(a))).toBe(1);
  });

  test("tx.get reads the last of repeated staged writes", () => {
    expect.assertions(1);
    const a = signal(1);
    expect(
      transaction((tx) => {
        tx.set(a, 10);
        tx.set(a, 20);
        return tx.get(a);
      }),
    ).toBe(20);
  });

  test("ordinary get inside the callback reads the committed value", () => {
    expect.assertions(1);
    const a = signal(1);
    expect(
      transaction((tx) => {
        tx.set(a, 10);
        return get(a);
      }),
    ).toBe(1);
  });

  test("repeated writes to one signal publish the last one", () => {
    expect.assertions(1);
    const a = signal(1);
    transaction((tx) => {
      tx.set(a, 10);
      tx.set(a, 20);
      tx.set(a, 30);
    });
    expect(a.v).toBe(30);
  });

  test("a staged explicit undefined is read back as undefined, not as the committed value", () => {
    expect.assertions(1);
    const a = signal<number | undefined>(1);
    expect(
      transaction((tx) => {
        tx.set(a, undefined);
        return tx.get(a);
      }),
    ).toBeUndefined();
  });

  test("a staged explicit undefined is published", () => {
    expect.assertions(1);
    const a = signal<number | undefined>(1);
    transaction((tx) => {
      tx.set(a, undefined);
    });
    expect(a.v).toBeUndefined();
  });

  test.each([null, 0, false, ""])("a staged %p is read back", (v) => {
    expect.assertions(1);
    const a = signal<unknown>(1);
    expect(
      transaction((tx) => {
        tx.set(a, v);
        return tx.get(a);
      }),
    ).toBe(v);
  });

  test.each([null, 0, false, ""])("a staged %p is published", (v) => {
    expect.assertions(1);
    const a = signal<unknown>(1);
    transaction((tx) => {
      tx.set(a, v);
    });
    expect(a.v).toBe(v);
  });

  test("a staged object is published as the same object", () => {
    expect.assertions(1);
    const a = signal<object>({});
    const o = {};
    transaction((tx) => {
      tx.set(a, o);
    });
    expect(a.v).toBe(o);
  });

  test("a staged value that is a signal is not taken for that signal's own staged value", () => {
    expect.assertions(1);
    const a = signal(1);
    const holder = signal<Signal<number> | null>(null);
    expect(
      transaction((tx) => {
        tx.set(holder, a);
        const before = tx.get(a);
        tx.set(a, 2);
        return [before, tx.get(a)];
      }),
    ).toEqual([1, 2]);
  });

  // The oracle is set's own compare (===), which publication uses
  test("a staged -0 over +0 leaves +0, as set does", () => {
    expect.assertions(1);
    const a = signal(0);
    transaction((tx) => {
      tx.set(a, -0);
    });
    expect(Object.is(a.v, 0)).toBe(true);
  });

  test("a staged NaN over NaN runs subscribers again, as set does", () => {
    expect.assertions(1);
    const a = signal(Number.NaN);
    using w = watch(() => get(a));
    transaction((tx) => {
      tx.set(a, Number.NaN);
    });
    // VAL-01 requires invalidation, not an exact NaN delivery count.
    expect(w.log.length).toBeGreaterThan(1);
  });

  test("staging the committed value runs no subscriber", () => {
    expect.assertions(1);
    const a = signal(1);
    using w = watch(() => get(a));
    transaction((tx) => {
      tx.set(a, 2);
      tx.set(a, 1);
    });
    expect(w.log).toEqual([1]);
  });

  test("a subscriber runs once, after every staged signal is written", () => {
    expect.assertions(1);
    const a = signal(1);
    const b = signal(2);
    using w = watch(() => [get(a), get(b)]);
    transaction((tx) => {
      tx.set(a, 10);
      tx.set(b, 20);
      tx.set(a, 30);
    });
    expect(w.log).toEqual([
      [1, 2],
      [30, 20],
    ]);
  });

  test("a single staged write runs its subscriber once", () => {
    expect.assertions(1);
    const a = signal(1);
    using w = watch(() => get(a));
    transaction((tx) => {
      tx.set(a, 10);
    });
    expect(w.log).toEqual([1, 10]);
  });

  test("a computed reads the published values", () => {
    expect.assertions(1);
    const a = signal(1);
    const b = signal(2);
    const sum = computed(() => get(a) + get(b));
    get(sum);
    transaction((tx) => {
      tx.set(a, 10);
      tx.set(b, 20);
    });
    expect(get(sum)).toBe(30);
  });

  // The first assertion guards the second: subscribers must not have run before the batch ended
  test("inside an outer batch, subscribers run when that batch ends", () => {
    expect.assertions(2);
    const a = signal(1);
    const b = signal(2);
    using w = watch(() => [get(a), get(b)]);
    batch(() => {
      transaction((tx) => {
        tx.set(a, 10);
        tx.set(b, 20);
      });
      expect(w.log).toHaveLength(1);
    });
    expect(w.log).toEqual([
      [1, 2],
      [10, 20],
    ]);
  });

  test("inside an effect, subscribers of the published signals run after that effect's run", () => {
    expect.assertions(1);
    const trigger = signal(0);
    const a = signal(1);
    const b = signal(2);
    const order: string[] = [];
    using _ = own(() => {
      effect(() => {
        order.push(`reader ${get(a)} ${get(b)}`);
      });
      effect(() => {
        if (get(trigger) === 0) return;
        transaction((tx) => {
          tx.set(a, 10);
          tx.set(b, 20);
        });
        order.push("writer done");
      });
    });
    set(trigger, 1);
    expect(order).toEqual(["reader 1 2", "writer done", "reader 10 20"]);
  });

  test("inside a subscription callback, the staged writes are delivered after the callback returns", () => {
    expect.assertions(1);
    const source = signal(0);
    const a = signal(1);
    const order: string[] = [];
    using _ = own(() => {
      sub(a, (v) => {
        order.push(`a ${v}`);
      });
      sub(source, (v) => {
        if (v === 0) return;
        transaction((tx) => {
          tx.set(a, v);
        });
        order.push("callback done");
      });
    });
    set(source, 5);
    expect(order).toEqual(["a 1", "callback done", "a 5"]);
  });

  test("a subscriber may run an independent transaction of its own", () => {
    expect.assertions(1);
    const a = signal(1);
    const b = signal(0);
    using _ = own(() => {
      effect(() => {
        const v = get(a);
        transaction((tx) => {
          tx.set(b, v * 2);
        });
      });
    });
    transaction((tx) => {
      tx.set(a, 5);
    });
    expect(b.v).toBe(10);
  });

  test("a subscriber's error after publishing propagates from transaction", () => {
    expect.assertions(1);
    const a = signal(0);
    const error = new Error("reader");
    using _ = own(() => {
      effect(() => {
        if (get(a) === 1) throw error;
      });
    });
    expect(
      thrown(() => {
        transaction((tx) => {
          tx.set(a, 1);
        });
      }),
    ).toBe(error);
  });

  test("a subscriber's error after publishing leaves every write committed", () => {
    expect.assertions(1);
    const a = signal(0);
    const b = signal(0);
    using _ = own(() => {
      effect(() => {
        if (get(a) === 1) throw new Error("reader");
      });
    });
    thrown(() => {
      transaction((tx) => {
        tx.set(a, 1);
        tx.set(b, 1);
      });
    });
    expect([a.v, b.v]).toEqual([1, 1]);
  });

  test("when several subscribers throw after publishing, every subscriber still runs", () => {
    expect.assertions(1);
    const a = signal(0);
    const ran: string[] = [];
    using _ = own(() => {
      for (const name of ["x", "y", "z"]) {
        effect(() => {
          if (get(a) === 0) return;
          ran.push(name);
          if (name !== "y") throw new Error(name);
        });
      }
    });
    thrown(() => {
      transaction((tx) => {
        tx.set(a, 1);
      });
    });
    expect(ran.toSorted()).toEqual(["x", "y", "z"]);
  });

  test("types", () => {
    expect.assertions(0);
    expectTypeOf(transaction).not.toBeAny();
    expectTypeOf(transaction).toBeFunction();
    expectTypeOf(transaction<number>).parameters.toEqualTypeOf<[fn: (tx: Transaction) => number]>();
    expectTypeOf(transaction<number>).returns.not.toBeAny();
    expectTypeOf(transaction<number>).returns.not.toBeNever();
    expectTypeOf(transaction<number>).returns.toEqualTypeOf<number>();
    expectTypeOf(transaction<Promise<number>>).parameters.toEqualTypeOf<
      [fn: (tx: Transaction) => never]
    >();
    expectTypeOf<Sync<number>>().toEqualTypeOf<number>();
    expectTypeOf<Sync<Promise<number>>>().toBeNever();
    expectTypeOf<Sync<PromiseLike<number> | number>>().toEqualTypeOf<number>();
    expectTypeOf<Sync<{ then: () => void }>>().toBeNever();
    expectTypeOf<Sync<{ then: (value: number) => void }>>().toBeNever();
    expectTypeOf<Sync<{ then: string }>>().toEqualTypeOf<{ then: string }>();
    expectTypeOf<keyof Transaction>().toEqualTypeOf<"get" | "transaction" | "set">();
    expectTypeOf<Transaction["get"]>().toEqualTypeOf<<T>(source: ReadonlySignal<T>) => T>();
    expectTypeOf<Transaction["set"]>().toEqualTypeOf<
      <T>(signal: AnySignal<unknown, T>, value: NoInfer<T>) => void
    >();
    expectTypeOf<Transaction["transaction"]>().toEqualTypeOf<
      <R>(fn: (tx: Transaction) => Sync<R>) => R
    >();
    // The committed-value reader a derived function takes outside a transaction
    expectTypeOf({ get }).toExtend<{ get: Transaction["get"] }>();
    // Never invoked: tsc checks the calls
    expectTypeOf(() => {
      const a = signal(1);
      const u = signal<number | undefined>(1);
      const union = signal<"x" | "y">("x");
      const one = computed(() => 1);
      expectTypeOf(transaction(() => 1)).toEqualTypeOf<number>();
      transaction((tx) => {
        expectTypeOf(tx).toEqualTypeOf<Transaction>();
        expectTypeOf(tx.get(a)).toEqualTypeOf<number>();
        expectTypeOf(tx.get(u)).toEqualTypeOf<number | undefined>();
        const narrow = signal<"x">("x");
        const common: AnySignal<unknown, "x"> = narrow;
        tx.set(common, "x");
        // @ts-expect-error - write outside the known write capability
        tx.set(common, "y");
        const view: ReadonlySignal<"x" | "y"> = narrow;
        expectTypeOf(tx.get(view)).toEqualTypeOf<"x" | "y">();
        // @ts-expect-error - a readonly view cannot be written
        tx.set(view, "y");
        // @ts-expect-error - explicit type arguments cannot widen writable signals
        tx.set<"x" | "y">(narrow, "y");
        expectTypeOf(
          tx.transaction((inner) => {
            expectTypeOf(inner).toEqualTypeOf<Transaction>();
            return "s";
          }),
        ).toEqualTypeOf<string>();
        tx.set(u, undefined);
        tx.set(union, "y");
        // @ts-expect-error - a number signal takes numbers
        tx.set(a, "1");
        // @ts-expect-error - a union signal takes its members only
        tx.set(union, "z");
        // @ts-expect-error - a computed is not written
        tx.set(one, 1);
        // @ts-expect-error - a computed is read with get, not tx.get
        tx.get(one);
        // @ts-expect-error - a stage1/lite signal belongs to the lite transaction
        tx.set(lite.signal(1), 1);
        // @ts-expect-error - a savepoint is synchronous
        void tx.transaction(async () => {});
      });
      // @ts-expect-error - a transaction is synchronous
      void transaction(async () => {});
      // @ts-expect-error - a callable then is unsupported, even without PromiseLike's signature
      transaction(() => ({ then() {} }));
      // @ts-expect-error - a result that may be a thenable is not synchronous
      transaction(() => (Math.random() > 0.5 ? 1 : { then() {} }));
      expectTypeOf(transaction(() => ({ then: "not callable" }))).toEqualTypeOf<{ then: string }>();
      // oxlint-disable-next-line typescript/no-confusing-void-expression -- check inferred return type
      expectTypeOf(() => transaction(() => {})).returns.toEqualTypeOf<ReturnType<() => void>>();
      transaction((tx) => {
        // @ts-expect-error - the same restriction applies to savepoints
        tx.transaction(() => ({ then() {} }));
      });
      // @ts-expect-error - a transaction is synchronous
      void transaction(() => Promise.resolve(1));
    }).toBeFunction();
  });
});

describe("transaction: abort", () => {
  test("a throw publishes none of the staged writes", () => {
    expect.assertions(1);
    const a = signal(1);
    const b = signal(2);
    thrown(() => {
      transaction((tx) => {
        tx.set(a, 10);
        tx.set(b, 20);
        throw new Error("abort");
      });
    });
    expect([a.v, b.v]).toEqual([1, 2]);
  });

  test("the callback's error propagates as thrown", () => {
    expect.assertions(1);
    const error = new Error("abort");
    expect(
      thrown(() => {
        transaction(() => {
          throw error;
        });
      }),
    ).toBe(error);
  });

  test("a thrown undefined propagates as undefined", () => {
    expect.assertions(1);
    expect(
      thrown(() => {
        transaction(() => {
          // oxlint-disable-next-line no-throw-literal only-throw-error -- the value under test
          throw undefined;
        });
      }),
    ).toBeUndefined();
  });

  test("no subscriber runs for an aborted write", () => {
    expect.assertions(1);
    const a = signal(1);
    using w = watch(() => get(a));
    thrown(() => {
      transaction((tx) => {
        tx.set(a, 10);
        throw new Error("abort");
      });
    });
    expect(w.log).toEqual([1]);
  });

  test("an aborted write leaves a computed that read the signal current", () => {
    expect.assertions(1);
    const a = signal(1);
    let evaluations = 0;
    const double = computed(() => {
      evaluations++;
      return get(a) * 2;
    });
    get(double);
    thrown(() => {
      transaction((tx) => {
        tx.set(a, 10);
        throw new Error("abort");
      });
    });
    get(double);
    expect(evaluations).toBe(1);
  });

  // The first assertion guards the second: the batch's write must not have been delivered early
  test("an abort inside a batch leaves the batch's own writes to its end", () => {
    expect.assertions(2);
    const a = signal(1);
    const b = signal(2);
    using w = watch(() => [get(a), get(b)]);
    batch(() => {
      set(b, 20);
      thrown(() => {
        transaction((tx) => {
          tx.set(a, 10);
          throw new Error("abort");
        });
      });
      expect(w.log).toHaveLength(1);
    });
    expect(w.log).toEqual([
      [1, 2],
      [1, 20],
    ]);
  });

  test("a transaction after an aborted one publishes", () => {
    expect.assertions(1);
    const a = signal(1);
    thrown(() => {
      transaction((tx) => {
        tx.set(a, 10);
        throw new Error("abort");
      });
    });
    transaction((tx) => {
      tx.set(a, 20);
    });
    expect(a.v).toBe(20);
  });
});

describe("transaction: savepoints", () => {
  test("a savepoint reads its parent's staged value", () => {
    expect.assertions(1);
    const a = signal(1);
    expect(
      transaction((tx) => {
        tx.set(a, 10);
        return tx.transaction((inner) => inner.get(a));
      }),
    ).toBe(10);
  });

  test("a savepoint's write shadows its parent's inside the savepoint", () => {
    expect.assertions(1);
    const a = signal(1);
    expect(
      transaction((tx) => {
        tx.set(a, 10);
        return tx.transaction((inner) => {
          inner.set(a, 20);
          return inner.get(a);
        });
      }),
    ).toBe(20);
  });

  test("a returned savepoint's writes join its parent's", () => {
    expect.assertions(1);
    const a = signal(1);
    const b = signal(2);
    expect(
      transaction((tx) => {
        tx.set(a, 10);
        tx.transaction((inner) => {
          inner.set(a, 20);
          inner.set(b, 30);
        });
        return [tx.get(a), tx.get(b)];
      }),
    ).toEqual([20, 30]);
  });

  test("a returned savepoint publishes nothing before the outermost transaction returns", () => {
    expect.assertions(1);
    const a = signal(1);
    expect(
      transaction((tx) => {
        tx.transaction((inner) => {
          inner.set(a, 20);
        });
        return a.v;
      }),
    ).toBe(1);
  });

  test("a returned savepoint's writes are published with the outermost transaction", () => {
    expect.assertions(1);
    const a = signal(1);
    transaction((tx) => {
      tx.transaction((inner) => {
        inner.set(a, 30);
      });
    });
    expect(a.v).toBe(30);
  });

  test("a thrown savepoint's writes are discarded, back to its parent's staged values", () => {
    expect.assertions(1);
    const a = signal(1);
    const b = signal(2);
    expect(
      transaction((tx) => {
        tx.set(a, 10);
        thrown(() =>
          tx.transaction((inner) => {
            inner.set(a, 20);
            inner.set(b, 30);
            throw new Error("invalid");
          }),
        );
        return [tx.get(a), tx.get(b)];
      }),
    ).toEqual([10, 2]);
  });

  test("a parent that catches its savepoint's throw publishes its own writes", () => {
    expect.assertions(1);
    const a = signal(1);
    transaction((tx) => {
      tx.set(a, 10);
      thrown(() =>
        tx.transaction(() => {
          throw new Error("invalid");
        }),
      );
    });
    expect(a.v).toBe(10);
  });

  test("a thrown savepoint's writes are not published", () => {
    expect.assertions(1);
    const b = signal(2);
    transaction((tx) => {
      thrown(() =>
        tx.transaction((inner) => {
          inner.set(b, 30);
          throw new Error("invalid");
        }),
      );
    });
    expect(b.v).toBe(2);
  });

  test("a savepoint's error propagates to its parent's callback as thrown", () => {
    expect.assertions(1);
    const error = new Error("invalid");
    expect(
      transaction((tx) =>
        thrown(() =>
          tx.transaction(() => {
            throw error;
          }),
        ),
      ),
    ).toBe(error);
  });

  test("a savepoint returns what its callback returns", () => {
    expect.assertions(1);
    expect(transaction((tx) => tx.transaction(() => "inner"))).toBe("inner");
  });

  test("a sibling savepoint reads the writes of the one before it", () => {
    expect.assertions(1);
    const a = signal(1);
    expect(
      transaction((tx) => {
        tx.transaction((first) => {
          first.set(a, 10);
        });
        return tx.transaction((second) => second.get(a));
      }),
    ).toBe(10);
  });

  test("a thrown sibling savepoint leaves an earlier sibling's writes", () => {
    expect.assertions(1);
    const a = signal(1);
    const b = signal(2);
    transaction((tx) => {
      tx.transaction((first) => {
        first.set(a, 10);
      });
      thrown(() =>
        tx.transaction((second) => {
          second.set(a, 99);
          second.set(b, 99);
          throw new Error("invalid");
        }),
      );
    });
    expect([a.v, b.v]).toEqual([10, 2]);
  });

  test("the innermost of nested savepoints reads every level's staged value", () => {
    expect.assertions(1);
    const s = [signal(0), signal(0), signal(0), signal(0)];
    expect(
      transaction((tx) => {
        tx.set(s[0], 1);
        return tx.transaction((one) => {
          one.set(s[1], 2);
          return one.transaction((two) => {
            two.set(s[2], 3);
            return two.transaction((three) => {
              three.set(s[3], 4);
              return s.map((x) => three.get(x));
            });
          });
        });
      }),
    ).toEqual([1, 2, 3, 4]);
  });

  test("returned nested savepoints' writes are published with the outermost transaction", () => {
    expect.assertions(1);
    const s = [signal(0), signal(0), signal(0)];
    transaction((tx) => {
      tx.set(s[0], 1);
      tx.transaction((one) => {
        one.set(s[1], 2);
        one.transaction((two) => {
          two.set(s[2], 3);
        });
      });
    });
    expect(s.map((x) => x.v)).toEqual([1, 2, 3]);
  });

  test("a throw at one level discards that level and the levels inside it", () => {
    expect.assertions(1);
    const s = [signal(0), signal(0), signal(0)];
    transaction((tx) => {
      tx.set(s[0], 1);
      thrown(() =>
        tx.transaction((one) => {
          one.set(s[1], 2);
          one.transaction((two) => {
            two.set(s[2], 3);
          });
          throw new Error("invalid");
        }),
      );
    });
    expect(s.map((x) => x.v)).toEqual([1, 0, 0]);
  });

  test("an outer throw discards the writes of savepoints that returned", () => {
    expect.assertions(1);
    const a = signal(1);
    thrown(() => {
      transaction((tx) => {
        tx.transaction((inner) => {
          inner.set(a, 20);
        });
        throw new Error("abort outer");
      });
    });
    expect(a.v).toBe(1);
  });

  test("one signal written at several levels publishes the innermost returned value", () => {
    expect.assertions(1);
    const a = signal(0);
    transaction((tx) => {
      tx.set(a, 1);
      tx.transaction((one) => {
        one.set(a, 2);
        one.transaction((two) => {
          two.set(a, 3);
        });
        thrown(() =>
          one.transaction((two) => {
            two.set(a, 4);
            throw new Error("invalid");
          }),
        );
      });
    });
    expect(a.v).toBe(3);
  });

  test("an explicit undefined in a savepoint shadows its parent's value", () => {
    expect.assertions(1);
    const a = signal<number | undefined>(1);
    expect(
      transaction((tx) => {
        tx.set(a, 10);
        tx.transaction((inner) => {
          inner.set(a, undefined);
        });
        return tx.get(a);
      }),
    ).toBeUndefined();
  });

  test("a thrown savepoint's explicit undefined leaves its parent's value", () => {
    expect.assertions(1);
    const a = signal<number | undefined>(1);
    expect(
      transaction((tx) => {
        tx.set(a, 10);
        thrown(() =>
          tx.transaction((inner) => {
            inner.set(a, undefined);
            throw new Error("invalid");
          }),
        );
        return tx.get(a);
      }),
    ).toBe(10);
  });
});

describe("transaction: handles", () => {
  test("a savepoint receives the outer handle", () => {
    expect.assertions(1);
    expect(transaction((tx) => tx.transaction((inner) => inner === tx))).toBe(true);
  });

  test("an outer handle reads a write staged through the nested handle", () => {
    expect.assertions(1);
    const a = signal(1);
    const b = signal(2);
    expect(
      transaction((tx) => {
        tx.set(a, 10);
        return tx.transaction((inner) => {
          inner.set(b, 30);
          return tx.get(b);
        });
      }),
    ).toBe(30);
  });

  test("a thrown savepoint rolls back writes through the outer handle", () => {
    expect.assertions(2);
    const a = signal(1);
    const error = new Error("abort");
    transaction((tx) => {
      tx.set(a, 10);
      expect(
        thrown(() =>
          tx.transaction(() => {
            tx.set(a, 20);
            throw error;
          }),
        ),
      ).toBe(error);
    });
    expect(a.v).toBe(10);
  });

  test("a savepoint propagates a thrown undefined", () => {
    expect.assertions(1);
    transaction((tx) => {
      expect(
        thrown(() =>
          tx.transaction(() => {
            // oxlint-disable-next-line no-throw-literal typescript/only-throw-error -- the payload under test
            throw undefined;
          }),
        ),
      ).toBeUndefined();
    });
  });

  test("the outer handle remains usable after a thrown savepoint", () => {
    expect.assertions(1);
    const a = signal(1);
    transaction((tx) => {
      thrown(() =>
        tx.transaction(() => {
          throw new Error("invalid");
        }),
      );
      tx.set(a, 10);
    });
    expect(a.v).toBe(10);
  });

  test("a savepoint handle remains usable after the savepoint returns", () => {
    expect.assertions(1);
    const a = signal(1);
    transaction((tx) => {
      const kept = tx.transaction((inner) => inner);
      kept.set(a, 10);
    });
    expect(a.v).toBe(10);
  });

  const uses = {
    get: (tx: Transaction) => tx.get(signal(1)),
    set: (tx: Transaction) => {
      tx.set(signal(1), 2);
    },
    transaction: (tx: Transaction) => {
      tx.transaction(() => {});
    },
  };

  test.each(["get", "set", "transaction"] as const)(
    "tx.%s throws once its transaction has returned",
    (name) => {
      expect.assertions(1);
      let kept!: Transaction;
      transaction((tx) => {
        kept = tx;
      });
      expect(() => uses[name](kept)).toThrow();
    },
  );

  test.each(["get", "set", "transaction"] as const)(
    "tx.%s throws once its transaction has thrown",
    (name) => {
      expect.assertions(1);
      let kept!: Transaction;
      thrown(() => {
        transaction((tx) => {
          kept = tx;
          throw new Error("abort");
        });
      });
      expect(() => uses[name](kept)).toThrow();
    },
  );

  test.each(["get", "set", "transaction"] as const)(
    "tx.%s throws inside a later transaction once its own has returned",
    (name) => {
      expect.assertions(1);
      let kept!: Transaction;
      transaction((tx) => {
        kept = tx;
      });
      transaction(() => {
        expect(() => uses[name](kept)).toThrow();
      });
    },
  );

  test("an independent transaction's handle throws in the outer callback once it has returned", () => {
    expect.assertions(1);
    const a = signal(1);
    transaction(() => {
      const kept = transaction((inner) => inner);
      expect(() => {
        kept.set(a, 5);
      }).toThrow();
    });
  });

  test("a subscriber running at publication cannot stage through the handle", () => {
    expect.assertions(1);
    const a = signal(1);
    let kept: Transaction | undefined;
    let error: unknown;
    using _ = own(() => {
      effect(() => {
        if (get(a) === 2) error = thrown(() => kept?.set(a, 3));
      });
    });
    transaction((tx) => {
      kept = tx;
      tx.set(a, 2);
    });
    expect(error).toBeInstanceOf(Error);
  });

  test("a subscriber running at an independent transaction's publication cannot stage through its handle", () => {
    expect.assertions(1);
    const a = signal(1);
    let kept: Transaction | undefined;
    let error: unknown;
    using _ = own(() => {
      effect(() => {
        if (get(a) === 2) {
          try {
            kept?.set(a, 3);
          } catch (error_) {
            error = error_;
          }
        }
      });
    });
    transaction(() => {
      transaction((inner) => {
        kept = inner;
        inner.set(a, 2);
      });
    });
    expect(error).toBeInstanceOf(Error);
  });

  test("a handle used after an await throws", async () => {
    expect.assertions(1);
    const a = signal(1);
    const { promise, resolve } = Promise.withResolvers<null>();
    let continued = Promise.resolve();
    transaction((tx) => {
      continued = (async () => {
        await promise;
        tx.set(a, 10);
      })();
    });
    resolve(null);
    let rejected = false;
    try {
      await continued;
    } catch {
      rejected = true;
    }
    expect(rejected).toBe(true);
  });

  test("detached get reads a staged value", () => {
    expect.assertions(1);
    const a = signal(1);
    expect(
      transaction((handle) => {
        handle.set(a, 10);
        const { get: read } = handle;
        return read(a);
      }),
    ).toBe(10);
  });

  test("detached set stages a write", () => {
    expect.assertions(1);
    const a = signal(1);
    transaction(({ set: write }) => {
      write(a, 10);
    });
    expect(a.v).toBe(10);
  });

  test("detached transaction stages nested writes", () => {
    expect.assertions(1);
    const a = signal(1);
    transaction(({ transaction: nested }) => {
      nested((inner) => {
        inner.set(a, 10);
      });
    });
    expect(a.v).toBe(10);
  });

  test("a function given the handle reads its staged values", () => {
    expect.assertions(1);
    const price = signal(2);
    const qty = signal(3);
    const total = (r: { get: Transaction["get"] }): number => r.get(price) * r.get(qty);
    expect(
      transaction((tx) => {
        tx.set(price, 10);
        tx.set(qty, 5);
        return total(tx);
      }),
    ).toBe(50);
  });
});

describe("transaction: what it does not cover", () => {
  test("an ordinary set inside the callback stays when the callback throws", () => {
    expect.assertions(1);
    const b = signal(2);
    thrown(() => {
      transaction(() => {
        set(b, 20);
        throw new Error("abort");
      });
    });
    expect(b.v).toBe(20);
  });

  test("an ordinary set inside the callback runs its subscribers at once", () => {
    expect.assertions(1);
    const b = signal(2);
    using w = watch(() => get(b));
    expect(
      transaction(() => {
        set(b, 20);
        return w.log.length;
      }),
    ).toBe(2);
  });

  test("a computed does not see staged values", () => {
    expect.assertions(1);
    const a = signal(1);
    const double = computed(() => get(a) * 2);
    expect(
      transaction((tx) => {
        tx.set(a, 10);
        return get(double);
      }),
    ).toBe(2);
  });

  test("tx.get inside an effect subscribes it to nothing", () => {
    expect.assertions(1);
    const a = signal(1);
    using w = watch(() => transaction((tx) => tx.get(a)));
    set(a, 2);
    expect(w.log).toEqual([1]);
  });

  test("a change made in place to a value read through tx.get stays after a throw", () => {
    expect.assertions(1);
    const items = signal([1, 2]);
    thrown(() => {
      transaction((tx) => {
        tx.get(items).push(3);
        throw new Error("abort");
      });
    });
    expect(items.v).toEqual([1, 2, 3]);
  });

  test("an effect created in an aborted transaction lives on", () => {
    expect.assertions(1);
    const a = signal(1);
    const log: number[] = [];
    using _ = own(() => {
      thrown(() => {
        transaction(() => {
          effect(() => {
            log.push(get(a));
          });
          throw new Error("abort");
        });
      });
    });
    set(a, 2);
    expect(log).toEqual([1, 2]);
  });

  test("a transaction called inside another's callback publishes when it returns", () => {
    expect.assertions(1);
    const a = signal(1);
    expect(
      transaction(() => {
        transaction((independent) => {
          independent.set(a, 10);
        });
        return a.v;
      }),
    ).toBe(10);
  });

  test("a transaction called inside another's callback stays published when the other throws", () => {
    expect.assertions(1);
    const a = signal(1);
    thrown(() => {
      transaction(() => {
        transaction((independent) => {
          independent.set(a, 10);
        });
        throw new Error("abort outer");
      });
    });
    expect(a.v).toBe(10);
  });

  test("a write through the outer handle inside an independent transaction waits for the outer one", () => {
    expect.assertions(1);
    const a = signal(1);
    expect(
      transaction((outer) => {
        transaction(() => {
          outer.set(a, 10);
        });
        return a.v;
      }),
    ).toBe(1);
  });

  test("a write through the outer handle inside an independent transaction is discarded when the outer one throws", () => {
    expect.assertions(1);
    const a = signal(1);
    thrown(() => {
      transaction((outer) => {
        transaction(() => {
          outer.set(a, 10);
        });
        throw new Error("abort outer");
      });
    });
    expect(a.v).toBe(1);
  });

  test("an unstaged tx.get reads a write made between two reads", () => {
    expect.assertions(1);
    const a = signal(1);
    expect(
      transaction((tx) => {
        const first = tx.get(a);
        set(a, 2);
        return [first, tx.get(a)];
      }),
    ).toEqual([1, 2]);
  });
});

describe("transaction: development checks", () => {
  const CLOSED = "stage1: a transaction handle used after its transaction ended";
  const ASYNC =
    "stage1: a transaction callback returned a thenable (such as a promise); transactions are synchronous, so its staged writes were discarded";
  const untyped = transaction as (fn: (tx: Transaction) => unknown) => unknown;

  test.if(DEV)("a handle used after its transaction ends throws the closed-handle error", () => {
    expect.assertions(1);
    let kept: Transaction | undefined;
    transaction((tx) => {
      kept = tx;
    });
    expect(() => kept?.get(signal(1))).toThrow(CLOSED);
  });

  test.if(DEV)("a promise-returning callback throws the thenable error", () => {
    expect.assertions(1);
    expect(() => untyped(async () => {})).toThrow(ASYNC);
  });

  test.if(DEV)("a non-Promise thenable result is rejected before publishing", () => {
    expect.assertions(2);
    const a = signal(1);
    expect(() =>
      transaction<unknown>((tx) => {
        tx.set(a, 10);
        return { then() {} };
      }),
    ).toThrow(ASYNC);
    expect(a.v).toBe(1);
  });

  test.if(DEV)("a promise-returning callback publishes nothing", () => {
    expect.assertions(1);
    const a = signal(1);
    thrown(() =>
      untyped((tx) => {
        tx.set(a, 10);
        return Promise.resolve();
      }),
    );
    expect(a.v).toBe(1);
  });

  test.if(DEV)("a promise-returning savepoint callback throws the thenable error", () => {
    expect.assertions(1);
    expect(
      transaction((tx) => {
        const savepoint = tx.transaction as typeof untyped;
        return (thrown(() => savepoint(async () => {})) as Error).message;
      }),
    ).toBe(ASYNC);
  });

  test.if(DEV)("a promise-returning savepoint callback's writes are discarded", () => {
    expect.assertions(1);
    const a = signal(1);
    expect(
      transaction((tx) => {
        const savepoint = tx.transaction as typeof untyped;
        thrown(() =>
          savepoint((inner) => {
            inner.set(a, 10);
            return Promise.resolve();
          }),
        );
        return tx.get(a);
      }),
    ).toBe(1);
  });

  // Production builds drop the check: the stale handle's missing array throws instead
  test.if(!DEV)("a handle used after its transaction ends throws a TypeError", () => {
    expect.assertions(1);
    let kept: Transaction | undefined;
    transaction((tx) => {
      kept = tx;
    });
    expect(() => kept?.get(signal(1))).toThrow(TypeError);
  });

  // Production builds trust the types and publish what was staged before the callback returned
  test.if(!DEV)(
    "Accepted tradeoff: a promise-returning callback publishes its synchronous writes",
    () => {
      expect.assertions(1);
      const a = signal(1);
      untyped((tx) => {
        tx.set(a, 10);
        return Promise.resolve();
      });
      expect(a.v).toBe(10);
    },
  );
});

describe("stage1/semilite transaction", () => {
  test.if(DEV)("a non-Promise thenable result is rejected before publishing", () => {
    expect.assertions(2);
    const a = semilite.signal(1);
    expect(() =>
      semiliteTransaction<unknown>((tx) => {
        tx.set(a, 10);
        return { then() {} };
      }),
    ).toThrow("returned a thenable (such as a promise); transactions are synchronous");
    expect(a.v).toBe(1);
  });

  /** Disposes semilite effects and subscriptions when `using` ends. */
  const disposing = (...handles: semilite.Effect[]): Disposable => ({
    [Symbol.dispose]: () => {
      for (const handle of handles) semilite.dispose(handle);
    },
  });

  /** A subscription logging each value of `s`, disposed by `using`. */
  const watchSemilite = <T>(s: semilite.Signal<T>): { log: T[] } & Disposable => {
    const log: T[] = [];
    const handle = semilite.sub(s, (v) => {
      log.push(v);
    });
    return { log, ...disposing(handle) };
  };

  test("returns what its callback returns", () => {
    expect.assertions(1);
    expect(semiliteTransaction(() => 42)).toBe(42);
  });

  test("publishes a single staged write", () => {
    expect.assertions(1);
    const a = semilite.signal(1);
    semiliteTransaction((tx) => {
      tx.set(a, 10);
    });
    expect(a.v).toBe(10);
  });

  test("each subscription is called once more, after every staged signal is written", () => {
    expect.assertions(1);
    const a = semilite.signal(1);
    const b = semilite.signal(2);
    const calls: string[] = [];
    using _ = disposing(
      semilite.sub(a, (v) => {
        calls.push(`a ${v}, b ${b.v}`);
      }),
      semilite.sub(b, (v) => {
        calls.push(`b ${v}, a ${a.v}`);
      }),
    );
    semiliteTransaction((tx) => {
      tx.set(a, 10);
      tx.set(b, 20);
      tx.set(a, 30);
    });
    expect(calls.toSorted()).toEqual(["a 1, b 2", "a 30, b 20", "b 2, a 1", "b 20, a 30"]);
  });

  test("an effect reading two staged signals runs once more, seeing both writes", () => {
    expect.assertions(1);
    const a = semilite.signal(1);
    const b = semilite.signal(2);
    const seen: number[][] = [];
    using _ = disposing(
      semilite.effect(() => {
        seen.push([semilite.get(a), semilite.get(b)]);
      }),
    );
    semiliteTransaction((tx) => {
      tx.set(a, 10);
      tx.set(b, 20);
    });
    expect(seen).toEqual([
      [1, 2],
      [10, 20],
    ]);
  });

  test("a throw publishes nothing", () => {
    expect.assertions(1);
    const a = semilite.signal(1);
    thrown(() => {
      semiliteTransaction((tx) => {
        tx.set(a, 10);
        throw new Error("abort");
      });
    });
    expect(a.v).toBe(1);
  });

  test("no subscription is called for an aborted write", () => {
    expect.assertions(1);
    const a = semilite.signal(1);
    using w = watchSemilite(a);
    thrown(() => {
      semiliteTransaction((tx) => {
        tx.set(a, 10);
        throw new Error("abort");
      });
    });
    expect(w.log).toEqual([1]);
  });

  test("a savepoint receives the outer handle", () => {
    expect.assertions(1);
    expect(semiliteTransaction((tx) => tx.transaction((inner) => inner === tx))).toBe(true);
  });

  test("a nested handle reads a write staged through the outer handle", () => {
    expect.assertions(1);
    const a = semilite.signal(1);
    expect(
      semiliteTransaction((tx) =>
        tx.transaction((inner) => {
          tx.set(a, 20);
          return inner.get(a);
        }),
      ),
    ).toBe(20);
  });

  test("a thrown savepoint restores overwritten staged values", () => {
    expect.assertions(2);
    const a = semilite.signal(1);
    const error = new Error("abort");
    semiliteTransaction((tx) => {
      tx.set(a, 10);
      expect(
        thrown(() =>
          tx.transaction(() => {
            tx.set(a, 20);
            throw error;
          }),
        ),
      ).toBe(error);
    });
    expect(a.v).toBe(10);
  });

  test("a thrown savepoint discards newly staged signals", () => {
    expect.assertions(2);
    const a = semilite.signal(1);
    const error = new Error("abort");
    semiliteTransaction((tx) => {
      expect(
        thrown(() =>
          tx.transaction((inner) => {
            inner.set(a, 20);
            throw error;
          }),
        ),
      ).toBe(error);
    });
    expect(a.v).toBe(1);
  });

  test("a handle throws after its transaction returns", () => {
    expect.assertions(1);
    const kept = semiliteTransaction((tx) => tx);
    expect(() => kept.get(semilite.signal(1))).toThrow();
  });

  test("a handle throws after its transaction aborts", () => {
    expect.assertions(2);
    let kept!: SemiliteTransaction;
    const error = new Error("abort");
    expect(
      thrown(() =>
        semiliteTransaction((tx) => {
          kept = tx;
          throw error;
        }),
      ),
    ).toBe(error);
    expect(() => kept.get(semilite.signal(1))).toThrow();
  });

  test("a subscriber running at publication cannot stage through the handle", () => {
    expect.assertions(1);
    const a = semilite.signal(1);
    let kept!: SemiliteTransaction;
    let error: unknown;
    using _ = disposing(
      semilite.sub(a, (value) => {
        if (value === 2) {
          try {
            kept.set(a, 3);
          } catch (error_) {
            error = error_;
          }
        }
      }),
    );
    semiliteTransaction((tx) => {
      kept = tx;
      tx.set(a, 2);
    });
    expect(error).toBeInstanceOf(Error);
  });

  test("detached get reads a staged value", () => {
    expect.assertions(1);
    const a = semilite.signal(1);
    expect(
      semiliteTransaction((handle) => {
        handle.set(a, 10);
        const { get: read } = handle;
        return read(a);
      }),
    ).toBe(10);
  });

  test("detached set stages a write", () => {
    expect.assertions(1);
    const a = semilite.signal(1);
    semiliteTransaction(({ set: write }) => {
      write(a, 10);
    });
    expect(a.v).toBe(10);
  });

  test("detached transaction stages nested writes", () => {
    expect.assertions(1);
    const a = semilite.signal(1);
    semiliteTransaction(({ transaction: nested }) => {
      nested((inner) => {
        inner.set(a, 10);
      });
    });
    expect(a.v).toBe(10);
  });

  test("a returned savepoint's writes are published", () => {
    expect.assertions(1);
    const a = semilite.signal(1);
    const b = semilite.signal(2);
    semiliteTransaction((tx) => {
      tx.set(a, 10);
      tx.transaction((inner) => {
        inner.set(b, inner.get(a) + 10);
      });
    });
    expect([a.v, b.v]).toEqual([10, 20]);
  });

  // The first assertion guards the second: the subscription must not have been called before the batch ended
  test("inside a semilite batch, subscriptions are called when the batch ends", () => {
    expect.assertions(2);
    const a = semilite.signal(1);
    using w = watchSemilite(a);
    semilite.batch(() => {
      semiliteTransaction((tx) => {
        tx.set(a, 10);
      });
      expect(w.log).toEqual([1]);
    });
    expect(w.log).toEqual([1, 10]);
  });

  test("a subscription's error after publishing propagates from transaction", () => {
    expect.assertions(1);
    const a = semilite.signal(1);
    const error = new Error("sub");
    using _ = disposing(
      semilite.sub(a, (v) => {
        if (v === 10) throw error;
      }),
    );
    expect(
      thrown(() => {
        semiliteTransaction((tx) => {
          tx.set(a, 10);
        });
      }),
    ).toBe(error);
  });

  test("a subscription's error after publishing leaves the write committed", () => {
    expect.assertions(1);
    const a = semilite.signal(1);
    using _ = disposing(
      semilite.sub(a, (v) => {
        if (v === 10) throw new Error("sub");
      }),
    );
    thrown(() => {
      semiliteTransaction((tx) => {
        tx.set(a, 10);
      });
    });
    expect(a.v).toBe(10);
  });

  test("types", () => {
    expect.assertions(0);
    expectTypeOf(semiliteTransaction).not.toBeAny();
    expectTypeOf(semiliteTransaction).toBeFunction();
    expectTypeOf(semiliteTransaction<string>).returns.not.toBeAny();
    expectTypeOf(semiliteTransaction<string>).returns.not.toBeNever();
    expectTypeOf(semiliteTransaction<string>).returns.toEqualTypeOf<string>();
    expectTypeOf(semiliteTransaction<string>).parameters.toEqualTypeOf<
      [fn: (tx: SemiliteTransaction) => string]
    >();
    expectTypeOf<keyof SemiliteTransaction>().toEqualTypeOf<"get" | "transaction" | "set">();
    expectTypeOf<SemiliteTransaction["get"]>().toEqualTypeOf<
      <T>(source: semilite.ReadonlySignal<T>) => T
    >();
    expectTypeOf<SemiliteTransaction["set"]>().toEqualTypeOf<
      <T>(signal: semilite.AnySignal<unknown, T>, value: NoInfer<T>) => void
    >();
    expectTypeOf<SemiliteTransaction["transaction"]>().toEqualTypeOf<
      <R>(fn: (tx: SemiliteTransaction) => Sync<R>) => R
    >();
    // Never invoked: tsc checks the calls
    expectTypeOf(() => {
      const a = semilite.signal(1);
      semiliteTransaction((tx) => {
        expectTypeOf(tx).toEqualTypeOf<SemiliteTransaction>();
        expectTypeOf(tx.get(a)).toEqualTypeOf<number>();
        const narrow = semilite.signal<"x">("x");
        const common: semilite.AnySignal<unknown, "x"> = narrow;
        tx.set(common, "x");
        // @ts-expect-error - write outside the known write capability
        tx.set(common, "y");
        const view: semilite.ReadonlySignal<"x" | "y"> = narrow;
        expectTypeOf(tx.get(view)).toEqualTypeOf<"x" | "y">();
        // @ts-expect-error - a readonly view cannot be written
        tx.set(view, "y");
        // @ts-expect-error - explicit type arguments cannot widen writable signals
        tx.set<"x" | "y">(narrow, "y");
        // @ts-expect-error - a stage1 signal belongs to stage1's transaction
        tx.set(signal(1), 1);
        // @ts-expect-error - a computed is read with get, not through the handle
        tx.get(semilite.computed(() => 1));
        // @ts-expect-error - a number signal takes numbers
        tx.set(a, "1");
      });
      // @ts-expect-error - a transaction is synchronous
      void semiliteTransaction(async () => {});
      // @ts-expect-error - a callable then is unsupported, even without PromiseLike's signature
      semiliteTransaction(() => ({ then() {} }));
      // @ts-expect-error - a result that may be a thenable is not synchronous
      semiliteTransaction(() => (Math.random() > 0.5 ? 1 : { then() {} }));
      expectTypeOf(semiliteTransaction(() => ({ then: "not callable" }))).toEqualTypeOf<{
        then: string;
      }>();
      // oxlint-disable-next-line typescript/no-confusing-void-expression -- check inferred return type
      expectTypeOf(() => semiliteTransaction(() => {})).returns.toEqualTypeOf<
        ReturnType<() => void>
      >();
      semiliteTransaction((tx) => {
        // @ts-expect-error - the same restriction applies to savepoints
        tx.transaction(() => ({ then() {} }));
      });
    }).toBeFunction();
  });
});

describe("stage1/lite transaction", () => {
  test.if(DEV)("a non-Promise thenable result is rejected before publishing", () => {
    expect.assertions(2);
    const a = lite.signal(1);
    expect(() =>
      liteTransaction<unknown>((tx) => {
        tx.set(a, 10);
        return { then() {} };
      }),
    ).toThrow("returned a thenable (such as a promise); transactions are synchronous");
    expect(a.v).toBe(1);
  });

  /** Disposes lite subscriptions when `using` ends. */
  const disposing = (...handles: lite.Effect[]): Disposable => ({
    [Symbol.dispose]: () => {
      for (const handle of handles) lite.dispose(handle);
    },
  });

  /** A subscription logging each value of `s`, disposed by `using`. */
  const watchLite = <T>(s: lite.Signal<T>): { log: T[] } & Disposable => {
    const log: T[] = [];
    const handle = lite.sub(s, (v) => {
      log.push(v);
    });
    return { log, ...disposing(handle) };
  };

  test("returns what its callback returns", () => {
    expect.assertions(1);
    expect(liteTransaction(() => 42)).toBe(42);
  });

  test("publishes a single staged write", () => {
    expect.assertions(1);
    const a = lite.signal(1);
    liteTransaction((tx) => {
      tx.set(a, 10);
    });
    expect(a.v).toBe(10);
  });

  test("each subscription is called once more, after every staged signal is written", () => {
    expect.assertions(1);
    const a = lite.signal(1);
    const b = lite.signal(2);
    const calls: string[] = [];
    using _ = disposing(
      lite.sub(a, (v) => {
        calls.push(`a ${v}, b ${b.v}`);
      }),
      lite.sub(b, (v) => {
        calls.push(`b ${v}, a ${a.v}`);
      }),
    );
    liteTransaction((tx) => {
      tx.set(a, 10);
      tx.set(b, 20);
      tx.set(a, 30);
    });
    expect(calls.toSorted()).toEqual(["a 1, b 2", "a 30, b 20", "b 2, a 1", "b 20, a 30"]);
  });

  test("a throw publishes nothing", () => {
    expect.assertions(1);
    const a = lite.signal(1);
    thrown(() => {
      liteTransaction((tx) => {
        tx.set(a, 10);
        throw new Error("abort");
      });
    });
    expect(a.v).toBe(1);
  });

  test("a write through the outer handle inside an independent transaction is discarded when the outer one throws", () => {
    expect.assertions(1);
    const a = lite.signal(1);
    thrown(() => {
      liteTransaction((outer) => {
        liteTransaction(() => {
          outer.set(a, 10);
        });
        throw new Error("abort outer");
      });
    });
    expect(a.v).toBe(1);
  });

  test("no subscription is called for an aborted write", () => {
    expect.assertions(1);
    const a = lite.signal(1);
    using w = watchLite(a);
    thrown(() => {
      liteTransaction((tx) => {
        tx.set(a, 10);
        throw new Error("abort");
      });
    });
    expect(w.log).toEqual([1]);
  });

  test("a savepoint receives the outer handle", () => {
    expect.assertions(1);
    expect(liteTransaction((tx) => tx.transaction((inner) => inner === tx))).toBe(true);
  });

  test("a nested handle reads a write staged through the outer handle", () => {
    expect.assertions(1);
    const a = lite.signal(1);
    expect(
      liteTransaction((tx) =>
        tx.transaction((inner) => {
          tx.set(a, 20);
          return inner.get(a);
        }),
      ),
    ).toBe(20);
  });

  test("a thrown savepoint restores overwritten staged values", () => {
    expect.assertions(2);
    const a = lite.signal(1);
    const error = new Error("abort");
    liteTransaction((tx) => {
      tx.set(a, 10);
      expect(
        thrown(() =>
          tx.transaction(() => {
            tx.set(a, 20);
            throw error;
          }),
        ),
      ).toBe(error);
    });
    expect(a.v).toBe(10);
  });

  test("a thrown savepoint discards newly staged signals", () => {
    expect.assertions(2);
    const a = lite.signal(1);
    const error = new Error("abort");
    liteTransaction((tx) => {
      expect(
        thrown(() =>
          tx.transaction((inner) => {
            inner.set(a, 20);
            throw error;
          }),
        ),
      ).toBe(error);
    });
    expect(a.v).toBe(1);
  });

  test("a handle throws after its transaction returns", () => {
    expect.assertions(1);
    const kept = liteTransaction((tx) => tx);
    expect(() => kept.get(lite.signal(1))).toThrow();
  });

  test("a handle throws after its transaction aborts", () => {
    expect.assertions(2);
    let kept!: LiteTransaction;
    const error = new Error("abort");
    expect(
      thrown(() =>
        liteTransaction((tx) => {
          kept = tx;
          throw error;
        }),
      ),
    ).toBe(error);
    expect(() => kept.get(lite.signal(1))).toThrow();
  });

  test("a handle throws inside a later transaction once its own has returned", () => {
    expect.assertions(1);
    const kept = liteTransaction((tx) => tx);
    liteTransaction(() => {
      expect(() => {
        kept.set(lite.signal(1), 2);
      }).toThrow();
    });
  });

  test("a subscriber running at publication cannot stage through the handle", () => {
    expect.assertions(1);
    const a = lite.signal(1);
    let kept!: LiteTransaction;
    let error: unknown;
    using _ = disposing(
      lite.sub(a, (value) => {
        if (value === 2) {
          try {
            kept.set(a, 3);
          } catch (error_) {
            error = error_;
          }
        }
      }),
    );
    liteTransaction((tx) => {
      kept = tx;
      tx.set(a, 2);
    });
    expect(error).toBeInstanceOf(Error);
  });

  test("detached get reads a staged value", () => {
    expect.assertions(1);
    const a = lite.signal(1);
    expect(
      liteTransaction((handle) => {
        handle.set(a, 10);
        const { get: read } = handle;
        return read(a);
      }),
    ).toBe(10);
  });

  test("detached set stages a write", () => {
    expect.assertions(1);
    const a = lite.signal(1);
    liteTransaction(({ set: write }) => {
      write(a, 10);
    });
    expect(a.v).toBe(10);
  });

  test("detached transaction stages nested writes", () => {
    expect.assertions(1);
    const a = lite.signal(1);
    liteTransaction(({ transaction: nested }) => {
      nested((inner) => {
        inner.set(a, 10);
      });
    });
    expect(a.v).toBe(10);
  });

  test("a returned savepoint's writes are published", () => {
    expect.assertions(1);
    const a = lite.signal(1);
    const b = lite.signal(2);
    liteTransaction((tx) => {
      tx.set(a, 10);
      tx.transaction((inner) => {
        inner.set(b, inner.get(a) + 10);
      });
    });
    expect([a.v, b.v]).toEqual([10, 20]);
  });

  // The first assertion guards the second: the subscription must not have been called before the batch ended
  test("inside a lite batch, subscriptions are called when the batch ends", () => {
    expect.assertions(2);
    const a = lite.signal(1);
    using w = watchLite(a);
    lite.batch(() => {
      liteTransaction((tx) => {
        tx.set(a, 10);
      });
      expect(w.log).toEqual([1]);
    });
    expect(w.log).toEqual([1, 10]);
  });

  test("a subscription's error after publishing propagates from transaction", () => {
    expect.assertions(1);
    const a = lite.signal(1);
    const error = new Error("sub");
    using _ = disposing(
      lite.sub(a, (v) => {
        if (v === 10) throw error;
      }),
    );
    expect(
      thrown(() => {
        liteTransaction((tx) => {
          tx.set(a, 10);
        });
      }),
    ).toBe(error);
  });

  test("a subscription's error after publishing leaves the write committed", () => {
    expect.assertions(1);
    const a = lite.signal(1);
    using _ = disposing(
      lite.sub(a, (v) => {
        if (v === 10) throw new Error("sub");
      }),
    );
    thrown(() => {
      liteTransaction((tx) => {
        tx.set(a, 10);
      });
    });
    expect(a.v).toBe(10);
  });

  test("types", () => {
    expect.assertions(0);
    expectTypeOf(liteTransaction).not.toBeAny();
    expectTypeOf(liteTransaction).toBeFunction();
    expectTypeOf(liteTransaction<string>).returns.not.toBeAny();
    expectTypeOf(liteTransaction<string>).returns.not.toBeNever();
    expectTypeOf(liteTransaction<string>).returns.toEqualTypeOf<string>();
    expectTypeOf(liteTransaction<string>).parameters.toEqualTypeOf<
      [fn: (tx: LiteTransaction) => string]
    >();
    expectTypeOf<keyof LiteTransaction>().toEqualTypeOf<"get" | "transaction" | "set">();
    expectTypeOf<LiteTransaction["get"]>().toEqualTypeOf<
      <T>(source: lite.ReadonlySignal<T>) => T
    >();
    expectTypeOf<LiteTransaction["set"]>().toEqualTypeOf<
      <T>(signal: lite.AnySignal<unknown, T>, value: NoInfer<T>) => void
    >();
    expectTypeOf<LiteTransaction["transaction"]>().toEqualTypeOf<
      <R>(fn: (tx: LiteTransaction) => Sync<R>) => R
    >();
    // Never invoked: tsc checks the calls
    expectTypeOf(() => {
      const a = lite.signal(1);
      liteTransaction((tx) => {
        expectTypeOf(tx).toEqualTypeOf<LiteTransaction>();
        expectTypeOf(tx.get(a)).toEqualTypeOf<number>();
        const narrow = lite.signal<"x">("x");
        const common: lite.AnySignal<unknown, "x"> = narrow;
        tx.set(common, "x");
        // @ts-expect-error - write outside the known write capability
        tx.set(common, "y");
        const view: lite.ReadonlySignal<"x" | "y"> = narrow;
        expectTypeOf(tx.get(view)).toEqualTypeOf<"x" | "y">();
        // @ts-expect-error - a readonly view cannot be written
        tx.set(view, "y");
        // @ts-expect-error - explicit type arguments cannot widen writable signals
        tx.set<"x" | "y">(narrow, "y");
        // @ts-expect-error - a stage1 signal belongs to stage1's transaction
        tx.set(signal(1), 1);
        // @ts-expect-error - a number signal takes numbers
        tx.set(a, "1");
      });
      // @ts-expect-error - a transaction is synchronous
      void liteTransaction(async () => {});
      // @ts-expect-error - a callable then is unsupported, even without PromiseLike's signature
      liteTransaction(() => ({ then() {} }));
      // @ts-expect-error - a result that may be a thenable is not synchronous
      liteTransaction(() => (Math.random() > 0.5 ? 1 : { then() {} }));
      expectTypeOf(liteTransaction(() => ({ then: "not callable" }))).toEqualTypeOf<{
        then: string;
      }>();
      // oxlint-disable-next-line typescript/no-confusing-void-expression -- check inferred return type
      expectTypeOf(() => liteTransaction(() => {})).returns.toEqualTypeOf<ReturnType<() => void>>();
      liteTransaction((tx) => {
        // @ts-expect-error - the same restriction applies to savepoints
        tx.transaction(() => ({ then() {} }));
      });
    }).toBeFunction();
  });
});

describe("transaction in an app's build", () => {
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
  const LITE = "../../src/lite/index.ts";
  const SEMILITE = "../../src/semilite/index.ts";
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

  test("an app that uses transaction bundles the same core as one that does not", async () => {
    expect.assertions(2);
    const without = section(
      await bundle("{ batch, effect, get, set, signal }", INDEX, "production"),
      "src/signal.ts",
    );
    const withTx = section(
      await bundle("{ batch, effect, get, set, signal, transaction }", INDEX, "production"),
      "src/signal.ts",
    );
    expect(without).not.toBe("");
    expect(withTx).toBe(without);
  });

  test("a stage1/lite app that uses transaction bundles the lite core alone", async () => {
    expect.assertions(2);
    const code = await bundle("{ set, signal, sub, transaction }", LITE, "production");
    expect(section(code, "src/lite/signal.ts")).not.toBe("");
    expect(section(code, "src/signal.ts")).toBe("");
  });

  test("a stage1/semilite app that uses transaction bundles the semilite core alone", async () => {
    expect.assertions(2);
    const code = await bundle("{ set, signal, effect, transaction }", SEMILITE, "production");
    expect(section(code, "src/semilite/signal.ts")).not.toBe("");
    expect(section(code, "src/signal.ts")).toBe("");
  });

  test("a production build keeps none of transaction's check messages", async () => {
    expect.assertions(2);
    const code = await bundle("{ transaction }", INDEX, "production");
    expect(code).not.toContain("transaction handle used after");
    expect(code).not.toContain("returned a thenable");
  });

  // Guards the test above: the strings find the checks when they are bundled
  test("a development build keeps transaction's check messages", async () => {
    expect.assertions(2);
    const code = await bundle("{ transaction }", INDEX, "development");
    expect(code).toContain("transaction handle used after");
    expect(code).toContain("returned a thenable");
  });
});
