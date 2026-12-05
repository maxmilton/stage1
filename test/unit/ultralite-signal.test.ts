// stage1/ultralite's signals beyond lite-contract.test.ts (which runs its one-subscription tests on this
// tier): one subscription per signal (a second is a dev error; production replaces the first), the signal as
// the handle, every write calling the subscription at once (nested inside callbacks), errors, the stack edge
// and memory. Run in both modes: `bun test` (dev checks on) and `NODE_ENV=production bun test`.
// oxlint-disable node/no-process-env

import { estimateShallowMemoryUsageOf, heapStats } from "bun:jsc";
import { describe, expect, test } from "bun:test";
import * as lite from "../../src/lite/signal.ts";
import * as semilite from "../../src/semilite/signal.ts";
import * as full from "../../src/signal.ts";
import type * as Ultralite from "../../src/ultralite/signal.ts";
import {
  dispose,
  type Effect,
  get,
  set,
  type Signal,
  signal,
  sub,
} from "../../src/ultralite/signal.ts";

const DEV = process.env.NODE_ENV !== "production";

/** A subscription that records every value it is called with. */
const watch = <T>(source: Signal<T>): T[] => {
  const seen: T[] = [];
  sub(source, (value) => {
    seen.push(value);
  });
  return seen;
};

/** What `fn` threw, boxed (so a thrown undefined shows), or undefined when it returned. */
const outcome = (fn: () => void): { error: unknown } | undefined => {
  try {
    fn();
  } catch (error) {
    return { error };
  }
  return undefined;
};

/** One callback for subscriptions whose calls do not matter. */
const noop = (): void => {};

/** How many of 20 objects from `make` survive a full collection. */
const survivors = async (make: () => object): Promise<number> => {
  const refs = Array.from({ length: 20 }, () => new WeakRef(make()));
  await Bun.sleep(0); // a WeakRef keeps its target until the current job ends
  Bun.gc(true);
  return refs.filter((ref) => ref.deref() !== undefined).length;
};

/** Heap bytes after a full collection. */
const heap = (): number => {
  Bun.gc(true);
  return heapStats().heapSize;
};

/** Signals in a chain: each one's subscription writes its value to the next. */
const chain = (links: number) => {
  const signals = Array.from({ length: links + 1 }, () => signal(0));
  for (let index = 0; index < links; index++) {
    const next = signals[index + 1];
    sub(signals[index], (value) => {
      set(next, value);
    });
  }
  let last = 0;
  sub(signals[links], (value) => {
    last = value;
  });
  return { head: signals[0], last: () => last };
};

describe("ultralite signals", () => {
  describe("signal", () => {
    test("a new signal holds the value it was made with", () => {
      expect.assertions(2);
      const value = {};
      const source = signal(value);
      expect(get(source)).toBe(value);
      expect(source.v).toBe(value);
    });
  });

  describe.if(DEV)("dev checks", () => {
    test("get of a stage1/lite signal throws", () => {
      expect.assertions(1);
      expect(() => get(lite.signal(0) as never)).toThrow(
        /^stage1: get of an object, not a stage1\/ultralite signal \(another tier's signal or handle is not one\)$/u,
      );
    });

    test("get of a stage1 signal throws", () => {
      expect.assertions(1);
      expect(() => get(full.signal(0) as never)).toThrow(
        /^stage1: get of an object, not a stage1\/ultralite signal/u,
      );
    });

    test("get of a stage1/semilite signal throws", () => {
      expect.assertions(1);
      expect(() => get(semilite.signal(0) as never)).toThrow(
        /^stage1: get of an object, not a stage1\/ultralite signal/u,
      );
    });

    test("get of a plain value throws", () => {
      expect.assertions(1);
      expect(() => get(5 as never)).toThrow(
        /^stage1: get of a number, not a stage1\/ultralite signal/u,
      );
    });

    test("get of undefined throws", () => {
      expect.assertions(1);
      expect(() => get(undefined as never)).toThrow(
        /^stage1: get of undefined, not a stage1\/ultralite signal/u,
      );
    });

    test("set of a stage1/lite signal throws", () => {
      expect.assertions(1);
      expect(() => {
        set(lite.signal(0) as never, 1);
      }).toThrow(/^stage1: set of an object, not a stage1\/ultralite signal/u);
    });

    test("set of a stage1/lite signal leaves its value", () => {
      expect.assertions(1);
      const source = lite.signal(0);
      outcome(() => {
        set(source as never, 1);
      });
      expect(lite.get(source)).toBe(0);
    });

    test("calling sub() with a stage1/lite signal throws", () => {
      expect.assertions(1);
      expect(() => sub(lite.signal(0) as never, noop)).toThrow(
        /^stage1: sub of an object, not a stage1\/ultralite signal/u,
      );
    });

    test("dispose of a stage1/lite subscription's handle throws", () => {
      expect.assertions(1);
      const source = lite.signal(0);
      const handle = lite.sub(source, noop);
      expect(() => {
        dispose(handle as never);
      }).toThrow(/^stage1: dispose of an object, not a stage1\/ultralite signal/u);
    });

    test("dispose of a stage1/lite subscription's handle leaves that subscription", () => {
      expect.assertions(1);
      const source = lite.signal(0);
      const seen: number[] = [];
      const handle = lite.sub(source, (value) => {
        seen.push(value);
      });
      outcome(() => {
        dispose(handle as never);
      });
      lite.set(source, 1);
      expect(seen).toEqual([0, 1]);
    });

    test("dispose of a stage1 effect throws", () => {
      expect.assertions(1);
      const fx = full.effect(noop);
      expect(() => {
        dispose(fx as never);
      }).toThrow(/^stage1: dispose of an object, not a stage1\/ultralite signal/u);
      full.dispose(fx);
    });

    // A shape check cannot tell copies of the module apart
    test("Accepted tradeoff: get of a signal of another copy of the tier returns its value", async () => {
      expect.assertions(1);
      const other = (await import(
        `../../src/ultralite/signal.ts?${crypto.randomUUID()}`
      )) as typeof Ultralite;
      expect(get(other.signal(7))).toBe(7);
    });
  });

  describe("one subscription per signal", () => {
    test("a subscription's handle is its signal", () => {
      expect.assertions(1);
      const source = signal(0);
      expect(sub(source, noop)).toBe(source as unknown as Effect);
    });

    test.if(DEV)(
      "dev: a second subscription on a signal holding a live subscription throws",
      () => {
        expect.assertions(1);
        const source = signal(0);
        sub(source, noop);
        expect(() => {
          sub(source, noop);
        }).toThrow(
          /^stage1: sub of a signal that already has a subscription; dispose that first$/u,
        );
      },
    );

    test.if(DEV)(
      "dev: a rejected second subscription is never called and leaves the first subscribed",
      () => {
        expect.assertions(1);
        const source = signal(0);
        const first = watch(source);
        const second: number[] = [];
        outcome(() => {
          sub(source, (value) => {
            second.push(value);
          });
        });
        set(source, 1);
        expect([first, second]).toEqual([[0, 1], []]);
      },
    );

    test.if(!DEV)(
      "production: a second subscription replaces the first, which is never called again",
      () => {
        expect.assertions(1);
        const source = signal(0);
        const first = watch(source);
        const second = watch(source);
        set(source, 1);
        expect([first, second]).toEqual([[0], [0, 1]]);
      },
    );

    test.if(!DEV)(
      "production: a subscription made inside the replaced subscription's call gets that call's later write",
      () => {
        expect.assertions(1);
        const source = signal(0);
        let seen: number[] = [];
        sub(source, (value) => {
          if (value === 1) {
            seen = watch(source);
            set(source, 2);
          }
        });
        set(source, 1);
        expect(seen).toEqual([1, 2]);
      },
    );

    test("a callback that disposes its own subscription may subscribe to its signal again", () => {
      expect.assertions(1);
      const source = signal(0);
      const seen: number[] = [];
      const handle = sub(source, (value) => {
        if (value === 1) {
          dispose(handle);
          sub(source, (each) => {
            seen.push(each);
          });
        }
      });
      set(source, 1);
      set(source, 2);
      expect(seen).toEqual([1, 2]);
    });

    test("a subscription made after its signal's subscription was disposed is called once per change", () => {
      expect.assertions(1);
      const source = signal(0);
      dispose(sub(source, noop));
      const seen = watch(source);
      set(source, 1);
      set(source, 1);
      set(source, 2);
      expect(seen).toEqual([0, 1, 2]);
    });

    test("a handle disposed twice leaves its signal free for the next subscription", () => {
      expect.assertions(1);
      const source = signal(0);
      const handle = sub(source, noop);
      dispose(handle);
      dispose(handle);
      const seen = watch(source);
      set(source, 1);
      expect(seen).toEqual([0, 1]);
    });

    test("Accepted tradeoff: disposing a handle again after its signal got a new subscription disposes that subscription", () => {
      expect.assertions(1);
      const source = signal(0);
      const first = sub(source, noop);
      dispose(first);
      const seen = watch(source);
      dispose(first);
      set(source, 1);
      expect(seen).toEqual([0]);
    });

    test("Accepted tradeoff: a first call that disposes its subscription, subscribes to its signal again and throws leaves the signal with no subscription", () => {
      expect.assertions(1);
      const source = signal(0);
      const seen: number[] = [];
      outcome(() => {
        sub(source, () => {
          dispose(source as unknown as Effect);
          sub(source, (value) => {
            seen.push(value);
          });
          throw new Error("after re-subbing");
        });
      });
      set(source, 1);
      expect(seen).toEqual([0]);
    });
  });

  describe("writes", () => {
    test("a subscription is called with its signal already holding the new value", () => {
      expect.assertions(1);
      const source = signal(0);
      const held: number[] = [];
      sub(source, () => {
        held.push(get(source));
      });
      set(source, 1);
      expect(held).toEqual([0, 1]);
    });

    test("a write in a callback calls the written signal's subscription before the callback goes on", () => {
      expect.assertions(1);
      const source = signal(0);
      const target = signal(0);
      const log: string[] = [];
      sub(target, (value) => {
        log.push(`target ${value}`);
      });
      sub(source, (value) => {
        if (value === 1) {
          set(target, 1);
          log.push("source returns");
        }
      });
      set(source, 1);
      expect(log).toEqual(["target 0", "target 1", "source returns"]);
    });

    test("a callback that writes its own signal is re-entered with the new value", () => {
      expect.assertions(1);
      const source = signal(0);
      const log: string[] = [];
      sub(source, (value) => {
        log.push(`start ${value}`);
        if (value === 1) set(source, 2);
        log.push(`end ${value}`);
      });
      set(source, 1);
      expect(log).toEqual(["start 0", "end 0", "start 1", "start 2", "end 2", "end 1"]);
    });

    test("a subscription that writes its own signal below a bound is called with each value up to it", () => {
      expect.assertions(1);
      const source = signal(0);
      const seen: number[] = [];
      sub(source, (value) => {
        seen.push(value);
        if (value < 3) set(source, value + 1);
      });
      expect([seen, get(source)]).toEqual([[0, 1, 2, 3], 3]);
    });

    test("an error from the subscription a callback's write calls is thrown into that callback", () => {
      expect.assertions(1);
      const source = signal(0);
      const target = signal(0);
      const error = new Error("target");
      sub(target, (value) => {
        if (value === 1) throw error;
      });
      let caught: unknown;
      sub(source, (value) => {
        if (value === 1) {
          caught = outcome(() => {
            set(target, 1);
          });
        }
      });
      set(source, 1);
      expect(caught).toEqual({ error });
    });

    test("a 10k chain of subscriptions, each writing the next signal, reaches the last", () => {
      expect.assertions(1);
      const { head, last } = chain(10_000);
      set(head, 1);
      expect(last()).toBe(1);
    });

    // Each link nests a call: far past the stack (about 16k links on V8, 31k on JSC)
    test("after a chain overflows the stack, a write to another signal calls back at once", () => {
      expect.assertions(1);
      const { head } = chain(300_000);
      outcome(() => {
        set(head, 1);
      });
      const other = signal(0);
      const seen = watch(other);
      set(other, 1);
      expect(seen).toEqual([0, 1]);
    });
  });

  describe("errors", () => {
    test("sub() rethrows a first call's thrown undefined", () => {
      expect.assertions(1);
      expect(
        outcome(() => {
          sub(signal(0), () => {
            // oxlint-disable-next-line no-throw-literal typescript/only-throw-error -- the case under test
            throw undefined;
          });
        }),
      ).toEqual({ error: undefined });
    });

    test("a subscription whose first call threw undefined is never called again", () => {
      expect.assertions(1);
      const source = signal(0);
      let calls = 0;
      outcome(() => {
        sub(source, () => {
          calls++;
          // oxlint-disable-next-line no-throw-literal typescript/only-throw-error -- the case under test
          throw undefined;
        });
      });
      set(source, 1);
      expect(calls).toBe(1);
    });

    test("a write rethrows the error its subscription threw", () => {
      expect.assertions(1);
      const source = signal(0);
      const error = new Error("sub");
      sub(source, (value) => {
        if (value === 1) throw error;
      });
      expect(
        outcome(() => {
          set(source, 1);
        }),
      ).toEqual({ error });
    });

    test("a write whose subscription throws has stored the value", () => {
      expect.assertions(1);
      const source = signal(0);
      sub(source, (value) => {
        if (value === 1) throw new Error("sub");
      });
      outcome(() => {
        set(source, 1);
      });
      expect(get(source)).toBe(1);
    });

    test("a subscription that threw on a write is called on the next change", () => {
      expect.assertions(1);
      const source = signal(0);
      const seen: number[] = [];
      sub(source, (value) => {
        seen.push(value);
        if (value === 1) throw new Error("sub");
      });
      outcome(() => {
        set(source, 1);
      });
      set(source, 2);
      expect(seen).toEqual([0, 1, 2]);
    });
  });

  describe("equality", () => {
    test("loosely equal values written one after another all call back", () => {
      expect.assertions(1);
      const source = signal<unknown>(1);
      const seen = watch(source);
      for (const value of ["1", 1, true, null, undefined, 0, false, ""]) set(source, value);
      expect(seen).toEqual([1, "1", 1, true, null, undefined, 0, false, ""]);
    });

    test("+0 written over -0 calls back nothing", () => {
      expect.assertions(1);
      const source = signal(-0);
      const seen = watch(source);
      set(source, 0);
      expect(seen).toHaveLength(1);
    });
  });

  // JSC throws RangeError only at calls; V8 also at loop back-edges, but this core has no loop
  describe("stack edge", () => {
    // Pads with growing frames, so calls land at many offsets from the stack limit
    const pads: ((fn: () => void) => void)[] = Array.from({ length: 12 }, (_item, size) => {
      const args = Array.from({ length: size }, (_arg, index) => `a${index}`);
      // oxlint-disable-next-line no-new-func typescript/no-implied-eval -- frames of chosen sizes
      return new Function(
        "f",
        ...args,
        `${args.map((arg) => `var l${arg}=${arg};`).join("")}return f();`,
      ) as never;
    });
    /** Runs `attempt` in every frame from the stack limit up, at every pad, swallowing throws. */
    const atEdge = (attempt: () => void): void => {
      // try/catch in place, not a helper: a helper's own call could overflow outside the `try`
      const dive = (): void => {
        try {
          dive();
        } catch {
          // the stack limit
        }
        for (const pad of pads) {
          try {
            pad(attempt);
          } catch {
            // what `attempt` threw, an overflow included
          }
        }
      };
      dive();
    };

    test("after writes run at the stack limit, a write calls back at once", () => {
      expect.assertions(1);
      const source = signal(0);
      sub(source, noop);
      let next = 0;
      atEdge(() => {
        set(source, ++next);
      });
      const other = signal(0);
      const seen = watch(other);
      set(other, 1);
      expect(seen).toEqual([0, 1]);
    });

    test("a subscription that throws at the stack limit leaves its callback unsubscribed", () => {
      expect.assertions(1);
      const failed: [Signal<number>, { calls: number }][] = [];
      atEdge(() => {
        const source = signal(0);
        const count = { calls: 0 };
        try {
          sub(source, () => {
            count.calls++;
          });
        } catch {
          if (count.calls <= 1) failed.push([source, count]);
        }
      });
      const zombies = failed.filter(([source, count]) => {
        const before = count.calls;
        set(source, 1);
        return count.calls > before;
      });
      expect(zombies).toHaveLength(0);
    });
  });

  describe("memory", () => {
    test("a signal keeps none of the callbacks of the subscriptions made and disposed on it", async () => {
      expect.assertions(1);
      const source = signal(0);
      const alive = await survivors(() => {
        // A distinct callback per subscription, each held only by it
        const fn = (): void => {};
        dispose(sub(source, fn));
        return fn;
      });
      set(source, 1); // the signal lives past the collection
      expect(alive).toBeLessThan(10);
    });

    test("a signal keeps none of the callbacks whose first call threw", async () => {
      expect.assertions(1);
      const source = signal(0);
      const alive = await survivors(() => {
        const fn = (): void => {
          throw new Error("first call");
        };
        outcome(() => {
          sub(source, fn);
        });
        return fn;
      });
      set(source, 1); // the signal lives past the collection
      expect(alive).toBeLessThan(10);
    });

    test("a subscription allocates nothing", () => {
      expect.assertions(1);
      const sources = Array.from({ length: 100_000 }, () => signal(0));
      const before = heap();
      for (const source of sources) sub(source, noop);
      const grown = heap() - before;
      set(sources[0], 1); // the signals live past the measurement
      // A node or closure per subscription is 32 B or more on JSC: 3.2 MB
      expect(grown).toBeLessThan(400_000);
    });

    // Shallow size, not a heap delta (which other test files' garbage can skew): a third field is
    // 48 B on JSC against 32
    test("a signal takes no more heap than a two-field object", () => {
      expect.assertions(1);
      expect(estimateShallowMemoryUsageOf(signal(0))).toBeLessThanOrEqual(
        estimateShallowMemoryUsageOf({ a: 0, b: 0 }),
      );
    });
  });
});
