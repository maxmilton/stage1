// stage1/semilite's own behaviour (src/semilite/signal.ts): effects, computeds and cleanups without
// owners. Its subscriptions keep the shared tier contract (lite-contract.test.ts), its scheduled
// variants are in signal-scheduled.test.ts, its type contracts in semilite-signal-types.test.ts,
// and alien-signals' conformance suite runs in semilite-conformance.test.ts.
// Run in both modes: `bun test` (dev checks on) and `NODE_ENV=production bun test`.
// oxlint-disable node/no-process-env

import { describe, expect, test } from "bun:test";
import * as lite from "../../src/lite/signal.ts";
import * as semilite from "../../src/semilite/signal.ts";
import * as full from "../../src/signal.ts";

const { batch, computed, dispose, effect, get, set, signal, sub, trigger, untracked } = semilite;

const DEV = process.env.NODE_ENV !== "production";

/** What `fn` threw (undefined if it returned). */
const thrownBy = (fn: () => unknown): unknown => {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
};

describe("effect", () => {
  test("runs once for a batch that writes two of its dependencies", () => {
    expect.assertions(1);
    const a = signal(1);
    const b = signal(1);
    const seen: number[] = [];
    effect(() => {
      seen.push(get(a) + get(b));
    });
    batch(() => {
      set(a, 2);
      set(b, 3);
    });
    expect(seen).toEqual([2, 5]);
  });

  test("stops following a dependency its last run did not read", () => {
    expect.assertions(1);
    const on = signal(true);
    const x = signal(0);
    let runs = 0;
    effect(() => {
      runs++;
      if (get(on)) get(x);
    });
    set(on, false);
    set(x, 1);
    expect(runs).toBe(2);
  });

  test("runs no more once disposed", () => {
    expect.assertions(1);
    const x = signal(0);
    let runs = 0;
    const e = effect(() => {
      runs++;
      get(x);
    });
    dispose(e);
    set(x, 1);
    expect(runs).toBe(1);
  });

  // Regression: a read after the disposal linked it again, and set's at-rest path ran it
  test("disposed in its run is not run by a write to what it read after", () => {
    expect.assertions(1);
    const on = signal(false);
    const x = signal(0);
    let runs = 0;
    const e = effect(() => {
      runs++;
      if (get(on)) {
        dispose(e);
        get(x);
      }
    });
    set(on, true);
    set(x, 1);
    expect(runs).toBe(2);
  });

  test("whose first run throws is disposed, and effect() rethrows", () => {
    expect.assertions(2);
    const x = signal(0);
    let runs = 0;
    expect(() =>
      effect(() => {
        runs++;
        get(x);
        throw new Error("first");
      }),
    ).toThrow("first");
    set(x, 1);
    expect(runs).toBe(1);
  });

  test("is not run again for its own write to what it read", () => {
    expect.assertions(1);
    const x = signal(0);
    let runs = 0;
    effect(() => {
      runs++;
      if (get(x) === 1) set(x, 2);
    });
    set(x, 1);
    expect(runs).toBe(2);
  });

  test("runs again when a signal it read is triggered", () => {
    expect.assertions(1);
    const list = signal([1]);
    let runs = 0;
    effect(() => {
      runs++;
      get(list);
    });
    get(list).push(2);
    trigger(list);
    expect(runs).toBe(2);
  });

  test("made in another's run outlives that run", () => {
    expect.assertions(1);
    const outer = signal(0);
    const inner = signal(0);
    let innerRuns = 0;
    effect(() => {
      get(outer);
      effect(() => {
        innerRuns++;
        get(inner);
      });
    });
    set(outer, 1);
    set(inner, 1);
    // Two inner effects, each made once and run again by the write to inner
    expect(innerRuns).toBe(4);
  });

  test("made in another's run does not make that one depend on what it reads", () => {
    expect.assertions(1);
    const inner = signal(0);
    let outerRuns = 0;
    effect(() => {
      outerRuns++;
      effect(() => {
        get(inner);
      });
    });
    set(inner, 1);
    expect(outerRuns).toBe(1);
  });
});

describe("untracked", () => {
  test("returns what fn returns", () => {
    expect.assertions(1);
    expect(untracked(() => 42)).toBe(42);
  });

  test("does not make the running effect depend on a read in fn", () => {
    expect.assertions(1);
    const x = signal(0);
    let runs = 0;
    effect(() => {
      runs++;
      untracked(() => get(x));
    });
    set(x, 1);
    expect(runs).toBe(1);
  });

  test("after fn throws, the running effect depends on what it reads next", () => {
    expect.assertions(1);
    const x = signal(0);
    let runs = 0;
    effect(() => {
      runs++;
      thrownBy(() =>
        untracked(() => {
          throw new Error("untracked");
        }),
      );
      get(x);
    });
    set(x, 1);
    expect(runs).toBe(2);
  });
});

describe("effect cleanup", () => {
  test("is called before the effect's next run", () => {
    expect.assertions(1);
    const x = signal(0);
    const log: string[] = [];
    effect(() => {
      const value = get(x);
      log.push(`run ${value}`);
      return () => {
        log.push(`cleanup ${value}`);
      };
    });
    set(x, 1);
    expect(log).toEqual(["run 0", "cleanup 0", "run 1"]);
  });

  test("is called once when the effect is disposed", () => {
    expect.assertions(1);
    let cleanups = 0;
    const e = effect(() => () => {
      cleanups++;
    });
    dispose(e);
    dispose(e);
    expect(cleanups).toBe(1);
  });

  test("returned by the run that disposed its effect is called as that run ends", () => {
    expect.assertions(1);
    const on = signal(false);
    let cleanups = 0;
    const e = effect(() => {
      if (get(on)) dispose(e);
      return () => {
        cleanups++;
      };
    });
    set(on, true);
    // The first run's cleanup before the second run, then the second run's own
    expect(cleanups).toBe(2);
  });

  test("does not make the effect depend on what it reads", () => {
    expect.assertions(1);
    const x = signal(0);
    const other = signal(0);
    let runs = 0;
    effect(() => {
      runs++;
      get(x);
      return () => {
        get(other);
      };
    });
    set(x, 1);
    set(other, 1);
    expect(runs).toBe(2);
  });

  // dispose does not hold delivery as stage1's does: batch the cleanup's writes, or the dispose
  test("Accepted tradeoff: a write in a cleanup that dispose runs at rest is delivered at once", () => {
    expect.assertions(1);
    const a = signal(0);
    const b = signal(0);
    const seen: string[] = [];
    effect(() => {
      seen.push(`${get(a)},${get(b)}`);
    });
    const e = effect(() => () => {
      set(a, 1);
      set(b, 1);
    });
    dispose(e);
    expect(seen).toEqual(["0,0", "1,0", "1,1"]);
  });

  test("whose effect is disposed in a batch has its writes delivered at the batch end", () => {
    expect.assertions(1);
    const a = signal(0);
    const b = signal(0);
    const seen: string[] = [];
    effect(() => {
      seen.push(`${get(a)},${get(b)}`);
    });
    const e = effect(() => () => {
      set(a, 1);
      set(b, 1);
    });
    batch(() => {
      dispose(e);
    });
    expect(seen).toEqual(["0,0", "1,1"]);
  });

  // A cleanup's throw is not caught: it reaches the caller as an effect body's would
  test("Accepted tradeoff: a throw reaches the write, and the run it preceded does not happen", () => {
    expect.assertions(2);
    const x = signal(0);
    const error = new Error("cleanup");
    const runs: number[] = [];
    effect(() => {
      runs.push(get(x));
      return () => {
        throw error;
      };
    });
    expect(
      thrownBy(() => {
        set(x, 1);
      }),
    ).toBe(error);
    expect(runs).toEqual([0]);
  });

  test("after it threw, the effect's next change runs it", () => {
    expect.assertions(1);
    const x = signal(0);
    const runs: number[] = [];
    effect(() => {
      const value = get(x);
      runs.push(value);
      return () => {
        if (value === 0) throw new Error("cleanup");
      };
    });
    thrownBy(() => {
      set(x, 1);
    });
    set(x, 2);
    expect(runs).toContain(2);
  });

  test("Accepted tradeoff: a throw on disposal reaches dispose's caller", () => {
    expect.assertions(1);
    const error = new Error("cleanup");
    const e = effect(() => () => {
      throw error;
    });
    expect(
      thrownBy(() => {
        dispose(e);
      }),
    ).toBe(error);
  });

  test("whose throw reached dispose's caller leaves the effect disposed", () => {
    expect.assertions(1);
    const x = signal(0);
    let runs = 0;
    const e = effect(() => {
      runs++;
      get(x);
      return () => {
        throw new Error("cleanup");
      };
    });
    thrownBy(() => {
      dispose(e);
    });
    set(x, 1);
    expect(runs).toBe(1);
  });
});

describe("sub() in an effect's run", () => {
  // Regression: the first call ran tracked by the enclosing effect
  test("does not make the effect depend on what its first call reads", () => {
    expect.assertions(1);
    const x = signal(0);
    const y = signal(0);
    let outerRuns = 0;
    effect(() => {
      outerRuns++;
      sub(x, () => {
        get(y);
      });
    });
    set(y, 1);
    expect(outerRuns).toBe(1);
  });

  test("leaves the effect depending on what it reads after the subscription", () => {
    expect.assertions(1);
    const x = signal(0);
    const y = signal(0);
    let outerRuns = 0;
    effect(() => {
      outerRuns++;
      sub(x, () => {});
      get(y);
    });
    set(y, 1);
    expect(outerRuns).toBe(2);
  });
});

describe("computed", () => {
  test("does not evaluate until read", () => {
    expect.assertions(1);
    let runs = 0;
    computed(() => runs++);
    expect(runs).toBe(0);
  });

  test("diamond: an effect runs once per write and sees no mix of old and new values", () => {
    expect.assertions(1);
    const a = signal(1);
    const b = computed(() => get(a) * 2);
    const c = computed(() => get(a) + 1);
    const seen: string[] = [];
    effect(() => {
      seen.push(`${get(b)},${get(c)}`);
    });
    set(a, 2);
    expect(seen).toEqual(["2,2", "4,3"]);
  });

  test("stops an unchanged value (===) before its effects", () => {
    expect.assertions(1);
    const a = signal(2);
    const parity = computed(() => get(a) % 2);
    let runs = 0;
    effect(() => {
      runs++;
      get(parity);
    });
    set(a, 4);
    expect(runs).toBe(1);
  });

  test("read inside a batch sees the batch's earlier writes", () => {
    expect.assertions(1);
    const a = signal(1);
    const double = computed(() => get(a) * 2);
    effect(() => {
      get(double);
    });
    expect(
      batch(() => {
        set(a, 5);
        return get(double);
      }),
    ).toBe(10);
  });

  test("runs its effects again when a signal it read is triggered", () => {
    expect.assertions(1);
    const list = signal([1]);
    const size = computed(() => get(list).length);
    const seen: number[] = [];
    effect(() => {
      seen.push(get(size));
    });
    get(list).push(2);
    trigger(list);
    expect(seen).toEqual([1, 2]);
  });

  test.if(DEV)("dev: that reads itself throws", () => {
    expect.assertions(1);
    const c: semilite.Computed<number> = computed(() => get(c));
    expect(() => get(c)).toThrow("cycle");
  });

  test.if(!DEV)("production: that reads itself returns instead of overflowing the stack", () => {
    expect.assertions(1);
    const c: semilite.Computed<unknown> = computed(() => get(c));
    expect(() => get(c)).not.toThrow();
  });

  // Reading a disposed computed is outside the supported domain (DOMAIN-01)
  test("Characterization: a disposed computed keeps its last value without evaluating again", () => {
    expect.assertions(2);
    const a = signal(1);
    let runs = 0;
    const c = computed(() => {
      runs++;
      return get(a);
    });
    get(c);
    set(a, 2);
    dispose(c);
    expect(get(c)).toBe(1);
    expect(runs).toBe(1);
  });
});

describe("computed errors", () => {
  test("a throw reaches the effect that reads it, not the write", () => {
    expect.assertions(2);
    const a = signal(0);
    const c = computed(() => {
      if (get(a) === 1) throw new Error("getter");
      return get(a);
    });
    const seen: unknown[] = [];
    effect(() => {
      try {
        seen.push(get(c));
      } catch {
        seen.push("caught");
      }
    });
    expect(() => {
      set(a, 1);
    }).not.toThrow();
    expect(seen).toEqual([0, "caught"]);
  });

  test("whose getter threw evaluates again on the next read after a change", () => {
    expect.assertions(2);
    const fail = signal(true);
    const c = computed(() => {
      if (get(fail)) throw new Error("getter");
      return 1;
    });
    expect(() => get(c)).toThrow("getter");
    set(fail, false);
    expect(get(c)).toBe(1);
  });

  // Regression: the reader was not linked to the computed whose throw it caught
  test("an effect that caught a throw runs again when the computed recovers to its old value", () => {
    expect.assertions(1);
    const a = signal(0);
    const c = computed(() => {
      if (get(a) === 1) throw new Error("getter");
      return 0;
    });
    const seen: unknown[] = [];
    effect(() => {
      try {
        seen.push(get(c));
      } catch {
        seen.push("caught");
      }
    });
    set(a, 1);
    set(a, 2);
    expect(seen).toEqual([0, "caught", 0]);
  });

  test("rethrows its error on every later read without evaluating again", () => {
    expect.assertions(4);
    const a = signal(true);
    let runs = 0;
    const c = computed(() => {
      runs++;
      if (get(a)) throw new Error("getter");
      return 1;
    });
    expect(() => get(c)).toThrow("getter");
    expect(() => get(c)).toThrow("getter");
    expect(() => get(c)).toThrow("getter");
    expect(runs).toBe(1);
  });

  // Nothing can change what it read, so nothing marks it valid again: it stays marked
  test("Characterization: one that threw having read nothing evaluates again at each read", () => {
    expect.assertions(1);
    let runs = 0;
    const c = computed(() => {
      runs++;
      throw new Error("getter");
    });
    for (let i = 0; i < 3; i++) thrownBy(() => get(c));
    expect(runs).toBe(3);
  });

  test("an effect runs again when the computed throws the value it returned", () => {
    expect.assertions(1);
    const failure = new Error("same");
    const a = signal(0);
    const c = computed(() => {
      if (get(a) === 1) throw failure;
      return failure;
    });
    const seen: unknown[] = [];
    effect(() => {
      try {
        seen.push(get(c) === failure ? "returned" : "other");
      } catch {
        seen.push("caught");
      }
    });
    set(a, 1);
    expect(seen).toEqual(["returned", "caught"]);
  });

  test("an effect that caught a throw runs again when a batch's write recovers the computed", () => {
    expect.assertions(1);
    const a = signal(1);
    const c = computed(() => {
      if (get(a) === 1) throw new Error("getter");
      return get(a);
    });
    const seen: unknown[] = [];
    effect(() => {
      try {
        seen.push(get(c));
      } catch {
        seen.push("caught");
      }
    });
    batch(() => {
      set(a, 2);
    });
    expect(seen).toEqual(["caught", 2]);
  });

  test("keeps rethrowing after a dependency re-evaluates to the same value", () => {
    expect.assertions(2);
    const a = signal(1);
    const parity = computed(() => get(a) % 2);
    const c = computed(() => {
      if (get(parity) === 1) throw new Error("getter");
      return 0;
    });
    expect(() => get(c)).toThrow("getter");
    set(a, 3);
    expect(() => get(c)).toThrow("getter");
  });
});

describe("sub() of a computed", () => {
  test("calls fn with its value now and after each change", () => {
    expect.assertions(1);
    const a = signal(1);
    const parity = computed(() => get(a) % 2);
    const seen: number[] = [];
    sub(parity, (value) => {
      seen.push(value);
    });
    set(a, 2);
    set(a, 4);
    set(a, 5);
    expect(seen).toEqual([1, 0, 1]);
  });

  test("does not follow what fn reads", () => {
    expect.assertions(1);
    const other = signal(0);
    const c = computed(() => 1);
    let calls = 0;
    sub(c, () => {
      calls++;
      get(other);
    });
    set(other, 1);
    expect(calls).toBe(1);
  });

  test("a throw of its source reaches the write", () => {
    expect.assertions(1);
    const a = signal(0);
    const error = new Error("getter");
    const c = computed(() => {
      if (get(a) === 1) throw error;
      return get(a);
    });
    sub(c, () => {});
    expect(
      thrownBy(() => {
        set(a, 1);
      }),
    ).toBe(error);
  });

  // Regression: marks stop at a computed that threw, and a subscription linked only to it went deaf
  test("after its source threw, a change that recovers it calls fn", () => {
    expect.assertions(1);
    const a = signal(0);
    const c = computed(() => {
      if (get(a) === 1) throw new Error("getter");
      return get(a);
    });
    const seen: unknown[] = [];
    sub(c, (value) => {
      seen.push(value);
    });
    try {
      set(a, 1);
    } catch {
      seen.push("caught");
    }
    set(a, 2);
    expect(seen).toEqual([0, "caught", 2]);
  });

  test("after its source threw and recovered, a change that leaves it unchanged calls nothing", () => {
    expect.assertions(1);
    const a = signal(0);
    const c = computed(() => {
      if (get(a) === 1) throw new Error("getter");
      return get(a) % 2;
    });
    const seen: unknown[] = [];
    sub(c, (value) => {
      seen.push(value);
    });
    try {
      set(a, 1);
    } catch {
      seen.push("caught");
    }
    set(a, 2);
    set(a, 4);
    expect(seen).toEqual([0, "caught", 0]);
  });
});

describe.if(DEV)("dev checks", () => {
  test("set of a computed throws", () => {
    expect.assertions(1);
    expect(() => {
      set(computed(() => 1) as never, 2);
    }).toThrow(/^stage1: set of an object, not a stage1\/semilite signal$/u);
  });

  test("trigger of a computed throws", () => {
    expect.assertions(1);
    expect(() => {
      trigger(computed(() => [1]) as never);
    }).toThrow(/^stage1: trigger of an object, not a stage1\/semilite signal$/u);
  });

  test("get of an effect's handle throws", () => {
    expect.assertions(1);
    expect(() => get(effect(() => {}) as never)).toThrow(
      /^stage1: get of an object, not a stage1\/semilite signal or computed$/u,
    );
  });

  test("dispose of a signal throws", () => {
    expect.assertions(1);
    expect(() => {
      dispose(signal(1) as never);
    }).toThrow(/^stage1: dispose of an object, not a stage1\/semilite effect, sub, or computed$/u);
  });

  test("get of a plain value throws", () => {
    expect.assertions(1);
    expect(() => get(5 as never)).toThrow(
      /^stage1: get of a number, not a stage1\/semilite signal or computed$/u,
    );
  });

  // Regression: a lite signal has a q field too
  test("get of a stage1/lite signal throws", () => {
    expect.assertions(1);
    expect(() => get(lite.signal(1) as never)).toThrow(
      /^stage1: get of an object, not a stage1\/semilite signal or computed$/u,
    );
  });

  test("get of a stage1 signal throws", () => {
    expect.assertions(1);
    expect(() => get(full.signal(1) as never)).toThrow(
      /^stage1: get of an object, not a stage1\/semilite signal or computed$/u,
    );
  });

  test("dispose of a stage1/lite subscription's handle throws", () => {
    expect.assertions(1);
    const handle = lite.sub(lite.signal(1), () => {});
    expect(() => {
      dispose(handle as never);
    }).toThrow(/^stage1: dispose of an object, not a stage1\/semilite effect, sub, or computed$/u);
    lite.dispose(handle);
  });

  test("a write loop that never settles throws once a pass ran a million times", () => {
    expect.assertions(1);
    const source = signal(0);
    sub(source, (value) => {
      if (value > 0) set(source, value + 1);
    });
    expect(() => {
      set(source, 1);
    }).toThrow(/^stage1: cycle: a pass ran effects a million times$/u);
  });

  // A shape check cannot tell copies of the module apart
  test("Accepted tradeoff: get of a signal of another copy of the tier returns its value", async () => {
    expect.assertions(1);
    const other = (await import(
      `../../src/semilite/signal.ts?${crypto.randomUUID()}`
    )) as typeof semilite;
    expect(get(other.signal(7))).toBe(7);
  });
});
