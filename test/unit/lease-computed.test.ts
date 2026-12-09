// leaseScope as an explicit cold computed: a computed (or a graph of them) that exists only while
// consumers hold leases, built by the generation's scope and torn down by its disposal (README
// "Shared resources"). Run in both modes: `bun test` (dev checks on) and `NODE_ENV=production bun test`.

import { describe, expect, test } from "bun:test";
import { leaseScope } from "../../src/composables/lease-scope.ts";
import {
  type Computed,
  computed,
  defer,
  dispose,
  effect,
  get,
  type Scope,
  scope,
  set,
  type Signal,
  signal,
  sub,
  untracked,
} from "../../src/signal.ts";

/**
 * One shared computed, `source * 2`, made per generation; `derived()` is the running generation's
 * (cleared by its own cleanup only), and `stats` counts generations, evaluations and stops.
 */
const cold = () => {
  const source = signal(1);
  const stats = { created: 0, evals: 0, stops: 0 };
  let current: Computed<number> | undefined;
  const acquire = leaseScope(
    scope(() => {}),
    () => {
      const c = computed(() => {
        stats.evals++;
        return get(source) * 2;
      });
      stats.created++;
      current = c;
      return () => {
        stats.stops++;
        if (current === c) current = undefined;
      };
    },
  );
  return { acquire, derived: () => current, source, stats };
};

/** What `read` returns, or the error it throws (dev builds throw for a disposed computed). */
const attempt = (read: () => unknown): unknown => {
  try {
    return read();
  } catch (error) {
    return error;
  }
};

/** A consumer scope holding a lease, with an effect that records each value `read` gives. */
const consumer = (acquire: () => () => void, read: () => number, seen: number[] = []): Scope =>
  scope(() => {
    defer(acquire());
    effect(() => {
      seen.push(read());
    });
  });

describe("leaseScope as a cold computed", () => {
  describe("one computed", () => {
    test("no computed exists before the first acquisition", () => {
      expect.assertions(2);
      const { derived, stats } = cold();
      expect(stats.created).toBe(0);
      expect(derived()).toBeUndefined();
    });

    test("the first acquisition makes it without evaluating it", () => {
      expect.assertions(2);
      const { acquire, stats } = cold();
      acquire();
      expect(stats.created).toBe(1);
      expect(stats.evals).toBe(0);
    });

    test("its first read evaluates it", () => {
      expect.assertions(1);
      const { acquire, derived } = cold();
      const seen: number[] = [];
      consumer(acquire, () => get(derived() ?? computed(() => Number.NaN)), seen);
      expect(seen).toEqual([2]);
    });

    test("consumers share one computed and one evaluation per change", () => {
      expect.assertions(2);
      const { acquire, derived, source, stats } = cold();
      const read = (): number => get(derived() ?? computed(() => Number.NaN));
      const a: number[] = [];
      const b: number[] = [];
      consumer(acquire, read, a);
      consumer(acquire, read, b);
      set(source, 5);
      expect([a, b]).toEqual([
        [2, 10],
        [2, 10],
      ]);
      expect(stats.evals).toBe(2);
    });

    test("a release that leaves a consumer keeps it current for that consumer", () => {
      expect.assertions(1);
      const { acquire, derived, source } = cold();
      const read = (): number => get(derived() ?? computed(() => Number.NaN));
      const first = consumer(acquire, read);
      const seen: number[] = [];
      consumer(acquire, read, seen);
      dispose(first);
      set(source, 3);
      expect(seen).toEqual([2, 6]);
    });

    test("after the last release, writes evaluate nothing", () => {
      expect.assertions(1);
      const { acquire, derived, source, stats } = cold();
      dispose(consumer(acquire, () => get(derived() ?? computed(() => Number.NaN))));
      set(source, 2);
      set(source, 3);
      expect(stats.evals).toBe(1);
    });

    // An unread computed evaluates nothing either way (computeds are lazy): following its source
    // is what tells a disposed one from one still subscribed
    test("after the last release, the old computed no longer follows its source", () => {
      expect.assertions(1);
      const { acquire, derived, source } = cold();
      const release = acquire();
      const old = derived() ?? computed(() => Number.NaN);
      get(old);
      release();
      set(source, 3);
      expect(attempt(() => get(old))).not.toBe(6);
    });

    test("the last release clears the generation's reference", () => {
      expect.assertions(1);
      const { acquire, derived } = cold();
      acquire()();
      expect(derived()).toBeUndefined();
    });

    test("a reacquisition makes a new computed that reads the latest source", () => {
      expect.assertions(2);
      const { acquire, derived, source } = cold();
      acquire()();
      const first = derived();
      acquire()();
      set(source, 7);
      acquire();
      expect(derived()).not.toBe(first);
      expect(get(derived() ?? computed(() => Number.NaN))).toBe(14);
    });

    test("a cleanup that clears only its own reference survives a reacquisition during teardown", () => {
      expect.assertions(1);
      const source = signal(1);
      let current: Computed<number> | undefined;
      let again = false;
      const acquire = leaseScope(
        scope(() => {}),
        () => {
          const c = computed(() => get(source));
          current = c;
          defer(() => {
            if (!again) {
              again = true;
              acquire();
            }
          });
          return () => {
            if (current === c) current = undefined;
          };
        },
      );
      acquire()();
      expect(current).toBeDefined();
    });
  });

  describe("semantics", () => {
    test("a held lease keeps it with no subscriber", () => {
      expect.assertions(2);
      const { acquire, derived, stats } = cold();
      const release = acquire();
      expect(get(derived() ?? computed(() => Number.NaN))).toBe(2);
      release();
      expect(stats.stops).toBe(1);
    });

    test("a consumer whose effect stops reading it keeps its lease", () => {
      expect.assertions(2);
      const { acquire, derived, stats } = cold();
      const enabled = signal(true);
      const held = scope(() => {
        defer(acquire());
        effect(() => {
          if (get(enabled)) get(derived() ?? computed(() => Number.NaN));
        });
      });
      set(enabled, false);
      expect(stats.stops).toBe(0);
      dispose(held);
      expect(stats.stops).toBe(1);
    });

    test("reads and re-runs acquire nothing: one release per acquisition stops it", () => {
      expect.assertions(2);
      const { acquire, derived, source, stats } = cold();
      const held = consumer(acquire, () => get(derived() ?? computed(() => Number.NaN)));
      for (let value = 2; value < 6; value++) set(source, value);
      dispose(held);
      expect(stats.created).toBe(1);
      expect(stats.stops).toBe(1);
    });

    test("an untracked read outside every consumer does not hold it", () => {
      expect.assertions(1);
      const { acquire, derived, stats } = cold();
      const held = consumer(acquire, () => get(derived() ?? computed(() => Number.NaN)));
      untracked(() => get(derived() ?? computed(() => Number.NaN)));
      dispose(held);
      expect(stats.stops).toBe(1);
    });

    test("an init that throws after reading its computeds leaves no subscription", () => {
      expect.assertions(2);
      const source = signal(1);
      let evals = 0;
      const acquire = leaseScope(
        scope(() => {}),
        () => {
          get(
            computed(() => {
              evals++;
              return get(source);
            }),
          );
          throw new Error("init");
        },
      );
      expect(() => acquire()).toThrow("init");
      set(source, 2);
      expect(evals).toBe(1);
    });
  });

  // Each shape builds its graph in `init` over sources made outside it and returns the reader of
  // its leaves; `work` counts every getter, effect and subscription call. `expected` is the same value as a
  // plain function of the source values (the oracle).
  interface Shape {
    sources: number;
    make: (s: Signal<number>[], work: () => void) => () => () => number;
    expected: (v: number[]) => number;
  }
  const shapes: Record<string, Shape> = {
    "a chain of 50": {
      sources: 1,
      make: (s, work) => () => {
        let last = computed(() => {
          work();
          return get(s[0]) + 1;
        });
        for (let index = 1; index < 50; index++) {
          const prev = last;
          last = computed(() => {
            work();
            return get(prev) + 1;
          });
        }
        return () => get(last);
      },
      expected: (v) => v[0] + 50,
    },
    "a diamond": {
      sources: 1,
      make: (s, work) => () => {
        const a = computed(() => {
          work();
          return get(s[0]) * 2;
        });
        const b = computed(() => {
          work();
          return get(a) + 1;
        });
        const c = computed(() => {
          work();
          return get(a) + 2;
        });
        const d = computed(() => {
          work();
          return get(b) + get(c);
        });
        return () => get(d);
      },
      expected: (v) => v[0] * 4 + 3,
    },
    "a fanout of 200 into one leaf": {
      sources: 1,
      make: (s, work) => () => {
        const wide = Array.from({ length: 200 }, (_, index) =>
          computed(() => {
            work();
            return get(s[0]) + index;
          }),
        );
        const leaf = computed(() => {
          work();
          return wide.reduce((sum, c) => sum + get(c), 0);
        });
        return () => get(leaf);
      },
      expected: (v) => v[0] * 200 + 19_900,
    },
    "a shared intermediate under two leaves": {
      sources: 2,
      make: (s, work) => () => {
        const x = computed(() => {
          work();
          return get(s[0]) * get(s[1]);
        });
        const y = computed(() => {
          work();
          return get(x) + 1;
        });
        const z = computed(() => {
          work();
          return get(x) * 2;
        });
        return () => get(y) + get(z);
      },
      expected: (v) => v[0] * v[1] * 3 + 1,
    },
    "dynamic dependencies": {
      sources: 3,
      make: (s, work) => () => {
        const pick = computed(() => {
          work();
          return get(s[0]) % 2 === 0 ? get(s[1]) : get(s[2]);
        });
        return () => get(pick);
      },
      expected: (v) => (v[0] % 2 === 0 ? v[1] : v[2]),
    },
    "a nested scope over another leased computed": {
      sources: 1,
      make: (s, work) => {
        let inner: Computed<number> | undefined;
        const acquireInner = leaseScope(
          scope(() => {}),
          () => {
            const c = computed(() => {
              work();
              return get(s[0]) * 3;
            });
            inner = c;
            return () => {
              if (inner === c) inner = undefined;
            };
          },
        );
        return () => {
          defer(acquireInner());
          let outer: Computed<number> | undefined;
          scope(() => {
            outer = computed(() => {
              work();
              return get(inner ?? computed(() => Number.NaN)) + 1;
            });
          });
          return () => get(outer ?? computed(() => Number.NaN));
        };
      },
      expected: (v) => v[0] * 3 + 1,
    },
    "computeds, an effect and a subscription": {
      sources: 2,
      make: (s, work) => () => {
        const mid = signal(0);
        effect(() => {
          work();
          set(mid, get(s[0]) + get(s[1]));
        });
        sub(s[1], () => {
          work();
        });
        const c = computed(() => {
          work();
          return get(mid) * 2;
        });
        return () => get(c);
      },
      expected: (v) => (v[0] + v[1]) * 2,
    },
  };

  /** A shape's sources, work count and lease, its reader cleared by its own generation only. */
  const fixture = (shape: Shape) => {
    const sources = Array.from({ length: shape.sources }, (_, index) => signal(index + 1));
    const count = { work: 0 };
    const build = shape.make(sources, () => {
      count.work++;
    });
    let read: (() => number) | undefined;
    const acquire = leaseScope(
      scope(() => {}),
      () => {
        const reader = build();
        read = reader;
        return () => {
          if (read === reader) read = undefined;
        };
      },
    );
    const values = (): number[] => sources.map((s) => s.v);
    const write = (step: number): void => {
      set(sources[step % sources.length], step + 2);
    };
    const reader = (): number => read?.() ?? Number.NaN;
    return { acquire, count, current: () => read, reader, values, write };
  };

  describe.each(Object.keys(shapes))("%s", (name) => {
    const shape = shapes[name];

    test("a consumer sees what a plain function of the sources gives, across writes", () => {
      expect.assertions(1);
      const { acquire, reader, values, write } = fixture(shape);
      const seen: number[] = [];
      consumer(acquire, reader, seen);
      for (let step = 0; step < 6; step++) write(step);
      expect(seen.at(-1)).toBe(shape.expected(values()));
    });

    test("a second consumer adds no work", () => {
      expect.assertions(1);
      const { acquire, count, reader } = fixture(shape);
      consumer(acquire, reader);
      const before = count.work;
      consumer(acquire, reader);
      expect(count.work).toBe(before);
    });

    test("after the last release, writes do no work", () => {
      expect.assertions(1);
      const { acquire, count, reader, write } = fixture(shape);
      dispose(consumer(acquire, reader));
      const before = count.work;
      for (let step = 0; step < 6; step++) write(step);
      expect(count.work).toBe(before);
    });

    test("after the last release, its leaves no longer follow the sources", () => {
      expect.assertions(1);
      const { acquire, current, reader, values, write } = fixture(shape);
      let old: (() => number) | undefined;
      dispose(
        scope(() => {
          defer(acquire());
          old = current();
          effect(() => {
            reader();
          });
        }),
      );
      for (let step = 0; step < 6; step++) write(step);
      expect(attempt(() => old?.())).not.toBe(shape.expected(values()));
    });

    test("a reacquisition sees the writes made while released", () => {
      expect.assertions(1);
      const { acquire, reader, values, write } = fixture(shape);
      dispose(consumer(acquire, reader));
      for (let step = 0; step < 6; step++) write(step);
      const seen: number[] = [];
      consumer(acquire, reader, seen);
      expect(seen).toEqual([shape.expected(values())]);
    });
  });

  describe("retention", () => {
    /**
     * Whether a generation's computed, read by its effect and revalidated (`walk`), survives a full
     * collection after the last release; `overwrite` runs an unrelated deeper walk first.
     */
    const survives = async (walk: boolean, overwrite: boolean): Promise<boolean> => {
      const source = signal(0);
      let ref: WeakRef<object> | undefined;
      const acquire = leaseScope(
        scope(() => {}),
        () => {
          const big = computed(() => ({ payload: get(source) }));
          ref = new WeakRef(big);
          const top = computed(() => get(big).payload);
          effect(() => {
            get(top);
          });
        },
      );
      const release = acquire();
      if (walk) set(source, 1);
      release();
      if (overwrite) {
        const s = signal(0);
        const a = computed(() => get(s) + 1);
        const b = computed(() => get(a) + 1);
        const c = computed(() => get(b) + 1);
        effect(() => {
          get(c);
        });
        set(s, 1);
      }
      await Bun.sleep(0); // a WeakRef keeps its target until the current job ends
      Bun.gc(true);
      // Reads acquire after the collection, so the lease itself stays reachable through it
      return ref?.deref() !== undefined && acquire.length === 0;
    };

    /** Of 20 trials (one collection each), how many generations survived. */
    const trials = async (walk: boolean, overwrite: boolean): Promise<number> => {
      let survived = 0;
      // One at a time: trials in parallel would share one collection
      // oxlint-disable-next-line no-await-in-loop
      for (let trial = 0; trial < 20; trial++) if (await survives(walk, overwrite)) survived++;
      return survived;
    };

    test("a released generation that was never revalidated is collectable", async () => {
      expect.assertions(1);
      expect(await trials(false, false)).toBeLessThan(5);
    });

    // The core's walk stack (src/signal.ts `stack`) keeps the links its last walk pushed: they hold
    // the generation's nodes, and through their older-sibling pointers most of the generation
    test("Characterization: the core's walk stack keeps the last revalidated generation until a later walk", async () => {
      expect.assertions(2);
      expect(await trials(true, false)).toBeGreaterThan(15);
      expect(await trials(true, true)).toBeLessThan(5);
    });
  });
});
