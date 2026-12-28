// The scheduled runners' contract (src/signal.ts I10, src/lite/signal.ts I7, src/semilite/signal.ts):
// `scheduledEffect()` and `scheduledSub()` run like `effect()` and `sub()` at creation and in the
// flush (lite: the pass) their scheduler's callback starts; a change between those asks the
// scheduler once, and the callback runs them only if an observation differs or was forced.
// `scheduledSub()`'s subscription contract runs on stage1, stage1/lite, and stage1/semilite; what
// needs a graph (computed sources, tracking) runs on stage1 and stage1/semilite, and ownership on
// stage1 alone; each tier's own group pins where it differs. Most tests drive a manual scheduler;
// some run the default (queueMicrotask). Run in both modes: `bun test` (dev checks on) and
// `NODE_ENV=production bun test` (the dev checks groups skip).
// SCHED-01 in docs/internals/signal-semantics.md states the supported scheduler contract. Link identity is
// an implementation check and collectability is a runtime-specific quality check.

import { describe, expect, spyOn, test } from "bun:test";
import * as lite from "../../src/lite/signal.ts";
import { list } from "../../src/reconcile.ts";
import * as semilite from "../../src/semilite/signal.ts";
import * as stage1 from "../../src/signal.ts";
import { captureReports } from "../fixtures/reports.ts";

// oxlint-disable-next-line node/no-process-env
const DEV = process.env.NODE_ENV !== "production";

/** A scheduler that holds callbacks until `flush` calls the ones held then, in order. */
const manual = () => {
  let jobs: (() => void)[] = [];
  return {
    schedule: ((run) => {
      jobs.push(run);
    }) as stage1.Scheduler,
    flush(): void {
      const current = jobs;
      jobs = [];
      for (const run of current) run();
    },
    get pending(): number {
      return jobs.length;
    },
  };
};

/** What `fn` threw, or undefined. */
const thrownBy = (fn: () => void): unknown => {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
};

/** How many of 20 objects, each held only by what `make` built, survive a full collection. */
const survivors = async (make: () => object): Promise<number> => {
  const refs = Array.from({ length: 20 }, () => new WeakRef(make()));
  await Bun.sleep(0); // a WeakRef keeps its target until the current job ends
  Bun.gc(true);
  return refs.filter((ref) => ref.deref() !== undefined).length;
};

/** Tiers with a reactive graph; each module brands its own types, so semilite is driven as stage1. */
const GRAPHS = [
  ["stage1", stage1],
  ["stage1/semilite", semilite as unknown as typeof stage1],
] as const;

describe.each(GRAPHS)("scheduledEffect scheduling on %s", (_name, api) => {
  const { batch, get, scheduledEffect, set, signal } = api;
  test("runs fn at once", () => {
    expect.assertions(1);
    const m = manual();
    const seen: number[] = [];
    const a = signal(1);
    scheduledEffect(() => {
      seen.push(get(a));
    }, m.schedule);
    expect(seen).toEqual([1]);
  });

  test("[SCHED-01] changes ask the scheduler once and run nothing before its callback", () => {
    expect.assertions(1);
    const m = manual();
    const seen: number[] = [];
    const a = signal(0);
    scheduledEffect(() => {
      seen.push(get(a));
    }, m.schedule);
    set(a, 1);
    set(a, 2);
    set(a, 3);
    expect([seen, m.pending]).toEqual([[0], 1]);
  });

  test("the callback runs fn once, after its cleanup, with the latest value", () => {
    expect.assertions(1);
    const m = manual();
    const log: string[] = [];
    const a = signal(0);
    scheduledEffect(() => {
      const value = get(a);
      log.push(`run ${value}`);
      return () => {
        log.push(`cleanup ${value}`);
      };
    }, m.schedule);
    set(a, 1);
    set(a, 2);
    set(a, 3);
    m.flush();
    expect(log).toEqual(["run 0", "cleanup 0", "run 3"]);
  });

  test("a change after the callback asks again", () => {
    expect.assertions(1);
    const m = manual();
    const seen: number[] = [];
    const a = signal(0);
    scheduledEffect(() => {
      seen.push(get(a));
    }, m.schedule);
    set(a, 1);
    m.flush();
    set(a, 2);
    const { pending } = m;
    m.flush();
    expect([pending, seen]).toEqual([1, [0, 1, 2]]);
  });

  test("changes to several dependencies run it once", () => {
    expect.assertions(1);
    const m = manual();
    const seen: string[] = [];
    const a = signal(0);
    const b = signal(0);
    const c = signal(0);
    scheduledEffect(() => {
      seen.push(`${get(a)}${get(b)}${get(c)}`);
    }, m.schedule);
    set(c, 3);
    set(a, 1);
    set(b, 2);
    m.flush();
    expect(seen).toEqual(["000", "123"]);
  });

  test("writes in a batch ask at its end", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(0);
    scheduledEffect(() => {
      get(a);
    }, m.schedule);
    let inside = -1;
    batch(() => {
      set(a, 1);
      set(a, 2);
      inside = m.pending;
    });
    expect([inside, m.pending]).toEqual([0, 1]);
  });

  test("writes in nested batches ask at the outer end", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(0);
    scheduledEffect(() => {
      get(a);
    }, m.schedule);
    let afterInner = -1;
    batch(() => {
      batch(() => {
        set(a, 1);
      });
      afterInner = m.pending;
      set(a, 2);
    });
    expect([afterInner, m.pending]).toEqual([0, 1]);
  });

  test("scheduled effects on one signal ask and run independently", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(0);
    const seen: string[] = [];
    scheduledEffect(() => {
      seen.push(`x${get(a)}`);
    }, m.schedule);
    scheduledEffect(() => {
      seen.push(`y${get(a)}`);
    }, m.schedule);
    set(a, 1);
    set(a, 2);
    const { pending } = m;
    m.flush();
    expect([pending, seen.toSorted()]).toEqual([2, ["x0", "x2", "y0", "y2"]]);
  });

  test("by default, it runs in a microtask", async () => {
    expect.assertions(2);
    const a = signal(0);
    const seen: number[] = [];
    scheduledEffect(() => {
      seen.push(get(a));
    });
    set(a, 1);
    expect(seen).toEqual([0]);
    // Microtasks run in order: the callback the write queued runs before this await resumes
    await Promise.resolve();
    expect(seen).toEqual([0, 1]);
  });

  test("a scheduler that passes an argument, as requestAnimationFrame does, runs it", () => {
    expect.assertions(1);
    const frames: ((time: number) => void)[] = [];
    const a = signal(0);
    const seen: number[] = [];
    scheduledEffect(
      () => {
        seen.push(get(a));
      },
      (run) => {
        frames.push(run);
      },
    );
    set(a, 1);
    for (const run of frames) run(16.7);
    expect(seen).toEqual([0, 1]);
  });

  // This immediate duplicate does not establish safety of stale callbacks across requests.
  test("Characterization: an immediate second callback runs nothing, even after its run wrote a dependency", () => {
    expect.assertions(1);
    const held: (() => void)[] = [];
    const a = signal(0);
    let runs = 0;
    scheduledEffect(
      () => {
        if (get(a) === 1) set(a, 2);
        runs++;
      },
      (run) => {
        held.push(run);
      },
    );
    set(a, 1);
    held[0]();
    held[0]();
    expect(runs).toBe(2);
  });
});

describe.each(GRAPHS)("scheduledEffect dependencies on %s", (_name, api) => {
  const { batch, computed, get, scheduledEffect, set, signal } = api;
  test("[SCHED-01] a pending reader leaves a shared computed current for other readers", () => {
    expect.assertions(1);
    const m = manual();
    const input = signal(0);
    const value = computed(() => get(input) * 2);
    const live: number[] = [];
    const delayed: number[] = [];
    const ordinary = api.effect(() => {
      live.push(get(value));
    });
    const scheduled = scheduledEffect(() => {
      delayed.push(get(value));
    }, m.schedule);
    try {
      set(input, 1);
      batch(() => {
        set(input, 2);
        live.push(get(value));
        set(input, 3);
      });
      const { pending } = m;
      m.flush();
      set(input, 4);
      m.flush();
      expect({ pending, live, delayed }).toEqual({
        pending: 1,
        live: [0, 2, 4, 6, 8],
        delayed: [0, 6, 8],
      });
    } finally {
      api.dispose(scheduled);
      api.dispose(ordinary);
      api.dispose(value);
    }
  });

  test("a change undone before the callback runs nothing", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(0);
    let runs = 0;
    scheduledEffect(() => {
      get(a);
      runs++;
    }, m.schedule);
    set(a, 1);
    set(a, 0);
    m.flush();
    expect(runs).toBe(1);
  });

  test("a change undone in a batch asks nothing", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(0);
    scheduledEffect(() => {
      get(a);
    }, m.schedule);
    batch(() => {
      set(a, 1);
      set(a, 0);
    });
    expect(m.pending).toBe(0);
  });

  test("a change that leaves a computed it read unchanged asks nothing", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(1);
    const parity = computed(() => get(a) % 2);
    scheduledEffect(() => {
      get(parity);
    }, m.schedule);
    set(a, 3);
    expect(m.pending).toBe(0);
  });

  test("a computed it read, changed and changed back before the callback, runs nothing", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(1);
    const double = computed(() => get(a) * 2);
    let runs = 0;
    scheduledEffect(() => {
      get(double);
      runs++;
    }, m.schedule);
    set(a, 2);
    set(a, 1);
    m.flush();
    expect(runs).toBe(1);
  });

  test("a diamond of computeds runs it once with consistent values", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(1);
    const b = computed(() => get(a) * 2);
    const c = computed(() => get(a) + 1);
    const d = computed(() => `${get(a)}:${get(b)}:${get(c)}`);
    const seen: string[] = [];
    scheduledEffect(() => {
      seen.push(get(d));
    }, m.schedule);
    set(a, 2);
    set(a, 3);
    m.flush();
    expect(seen).toEqual(["1:2:2", "3:6:4"]);
  });

  test("a change to one dependency after another's change and undo runs it", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(0);
    const b = signal(0);
    const seen: string[] = [];
    scheduledEffect(() => {
      seen.push(`${get(a)}${get(b)}`);
    }, m.schedule);
    set(a, 1);
    set(b, 1);
    set(a, 0);
    m.flush();
    expect(seen).toEqual(["00", "01"]);
  });

  test("a dependency its last run did not read asks nothing", () => {
    expect.assertions(1);
    const m = manual();
    const flag = signal(true);
    const a = signal(0);
    const b = signal(0);
    scheduledEffect(() => {
      if (get(flag)) get(a);
      else get(b);
    }, m.schedule);
    set(flag, false);
    m.flush();
    set(a, 1);
    expect(m.pending).toBe(0);
  });

  test("a dependency its last run read first asks", () => {
    expect.assertions(1);
    const m = manual();
    const flag = signal(true);
    const a = signal(0);
    const b = signal(0);
    scheduledEffect(() => {
      if (get(flag)) get(a);
      else get(b);
    }, m.schedule);
    set(flag, false);
    m.flush();
    set(b, 1);
    expect(m.pending).toBe(1);
  });

  test("one that read nothing asks nothing", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(0);
    const seen: number[] = [];
    scheduledEffect(() => {
      seen.push(a.v);
    }, m.schedule);
    set(a, 1);
    expect(m.pending).toBe(0);
  });
});

describe.each(GRAPHS)("scheduledEffect cleanup and disposal on %s", (_name, api) => {
  const { dispose, get, scheduledEffect, set, signal } = api;
  test("its cleanup stays until the scheduled run", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(0);
    const log: string[] = [];
    scheduledEffect(() => {
      get(a);
      return () => {
        log.push("cleanup");
      };
    }, m.schedule);
    set(a, 1);
    const before = [...log];
    m.flush();
    expect([before, log]).toEqual([[], ["cleanup"]]);
  });

  test("disposed while a callback is pending: its cleanup runs, and the callback runs nothing", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(0);
    const log: string[] = [];
    const handle = scheduledEffect(() => {
      log.push(`run ${get(a)}`);
      return () => {
        log.push("cleanup");
      };
    }, m.schedule);
    set(a, 1);
    dispose(handle);
    m.flush();
    expect(log).toEqual(["run 0", "cleanup"]);
  });

  test("disposed during a scheduled run: the cleanup fn returns runs at once", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(0);
    const log: string[] = [];
    const handle = scheduledEffect(() => {
      const value = get(a);
      if (value === 1) dispose(handle);
      return () => {
        log.push(`cleanup ${value}`);
      };
    }, m.schedule);
    set(a, 1);
    m.flush();
    expect(log).toEqual(["cleanup 0", "cleanup 1"]);
  });

  test("disposed by its cleanup: the scheduled run does not call fn", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(0);
    let runs = 0;
    const handle = scheduledEffect(() => {
      get(a);
      runs++;
      return () => {
        dispose(handle);
      };
    }, m.schedule);
    set(a, 1);
    m.flush();
    expect(runs).toBe(1);
  });

  test("its cleanup's reads subscribe nothing", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(0);
    const z = signal(0);
    scheduledEffect(() => {
      get(a);
      return () => {
        get(z);
      };
    }, m.schedule);
    set(a, 1);
    m.flush();
    set(z, 1);
    expect(m.pending).toBe(0);
  });

  test("a write in its cleanup to a dependency is read by the run after it, and asks nothing more", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(0);
    const b = signal(0);
    const seen: string[] = [];
    scheduledEffect(() => {
      seen.push(`${get(a)}${get(b)}`);
      return () => {
        set(b, b.v + 1);
      };
    }, m.schedule);
    set(a, 1);
    m.flush();
    expect([seen, m.pending]).toEqual([["00", "11"], 0]);
  });
});

describe.each(GRAPHS)("scheduledEffect writes and errors on %s", (_name, api) => {
  const { computed, dispose, effect, get, scheduledEffect, set, signal } = api;
  test("its own write to a dependency after reading it does not run it again", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(0);
    let runs = 0;
    scheduledEffect(() => {
      runs++;
      const value = get(a);
      if (value < 3) set(a, value + 1);
    }, m.schedule);
    m.flush();
    expect([runs, a.v, m.pending]).toEqual([1, 1, 0]);
  });

  test("its own write to a dependency after reading it leaves the next change to run it", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(0);
    const seen: number[] = [];
    scheduledEffect(() => {
      const value = get(a);
      seen.push(value);
      if (value === 5) set(a, 6);
    }, m.schedule);
    set(a, 5);
    m.flush();
    set(a, 7);
    m.flush();
    expect(seen).toEqual([0, 5, 7]);
  });

  test("its own write to a dependency before reading it reads the new value, and asks nothing", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(0);
    const seen: number[] = [];
    scheduledEffect(() => {
      set(a, 1);
      seen.push(get(a));
    }, m.schedule);
    expect([seen, m.pending]).toEqual([[1], 0]);
  });

  test("its own write through a computed it read does not run it again; a later change does", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(0);
    const double = computed(() => get(a) * 2);
    const seen: number[] = [];
    scheduledEffect(() => {
      seen.push(get(double));
      if (a.v === 0) set(a, 1);
    }, m.schedule);
    const { pending } = m;
    set(a, 2);
    m.flush();
    expect([pending, seen]).toEqual([0, [0, 4]]);
  });

  test("a write that reaches it from another effect in the flush that runs it runs it again there", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(0);
    const b = signal(0);
    effect(() => {
      if (get(b) === 1) set(a, 10);
    });
    const seen: number[] = [];
    scheduledEffect(() => {
      const value = get(a);
      seen.push(value);
      if (value === 1) set(b, 1);
    }, m.schedule);
    set(a, 1);
    m.flush();
    expect([seen, m.pending]).toEqual([[0, 1, 10], 0]);
  });

  test("a write from another scheduled effect's run asks, and its callback runs it", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(0);
    const b = signal(0);
    const seen: number[] = [];
    scheduledEffect(() => {
      set(b, get(a));
    }, m.schedule);
    scheduledEffect(() => {
      seen.push(get(b));
    }, m.schedule);
    set(a, 1);
    m.flush();
    const afterFirst = [...seen];
    m.flush();
    expect([afterFirst, seen]).toEqual([[0], [0, 1]]);
  });

  test("an error in its first run reaches the caller", () => {
    expect.assertions(1);
    const m = manual();
    expect(() =>
      scheduledEffect(() => {
        throw new Error("first");
      }, m.schedule),
    ).toThrow("first");
  });

  test("an error in its first run disposes it: a change to what it read asks nothing", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(0);
    thrownBy(() => {
      scheduledEffect(() => {
        get(a);
        throw new Error("first");
      }, m.schedule);
    });
    set(a, 1);
    expect(m.pending).toBe(0);
  });

  test("an error in a scheduled run reaches the callback's caller", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(0);
    scheduledEffect(() => {
      if (get(a) === 1) throw new Error("run");
    }, m.schedule);
    set(a, 1);
    expect(() => {
      m.flush();
    }).toThrow("run");
  });

  test("after an error in a scheduled run, the next change runs it", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(0);
    const seen: number[] = [];
    scheduledEffect(() => {
      const value = get(a);
      if (value === 1) throw new Error("run");
      seen.push(value);
    }, m.schedule);
    set(a, 1);
    thrownBy(() => {
      m.flush();
    });
    set(a, 2);
    const before = [...seen];
    m.flush();
    expect([before, seen]).toEqual([[0], [0, 2]]);
  });

  test("after an error in a scheduled run, a change to a dependency it read before the error runs it", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(0);
    const b = signal(0);
    let threw = false;
    const seen: number[] = [];
    scheduledEffect(() => {
      seen.push(get(a));
      if (a.v === 1 && !threw) {
        get(b);
        threw = true;
        throw new Error("run");
      }
    }, m.schedule);
    set(a, 1);
    thrownBy(() => {
      m.flush();
    });
    set(b, 1);
    m.flush();
    expect(seen).toEqual([0, 1, 1]);
  });

  test.each([new Error("scheduler"), undefined, 42])(
    "submission errors are diagnosed in development (%p)",
    (cause) => {
      expect.assertions(DEV ? 3 : 1);
      const a = signal(0);
      const handle = scheduledEffect(
        () => {
          get(a);
        },
        () => {
          // oxlint-disable-next-line typescript/only-throw-error -- arbitrary submission payload
          throw cause;
        },
      );
      try {
        try {
          set(a, 1);
        } catch (error) {
          if (DEV) {
            const diagnostic = error as Error;
            expect(diagnostic.message).toBe(
              "stage1: a scheduler threw during submission; schedulers must not throw",
            );
            expect(Object.hasOwn(diagnostic, "cause")).toBe(true);
            expect(diagnostic.cause).toBe(cause);
          } else expect(error).toBe(cause);
        }
      } finally {
        dispose(handle);
      }
    },
  );

  // Regression: links recorded a returned value and a thrown one alike
  test("a computed that flips between returning and throwing the same value asks, and runs it", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(0);
    const error = new Error("E");
    const c = computed(() => {
      if (get(a) === 1) throw error;
      return error;
    });
    const seen: string[] = [];
    scheduledEffect(() => {
      seen.push(
        thrownBy(() => {
          get(c);
        }) === error
          ? "threw"
          : "returned",
      );
    }, m.schedule);
    set(a, 1);
    m.flush();
    set(a, 2);
    m.flush();
    expect(seen).toEqual(["returned", "threw", "returned"]);
  });
});

describe("scheduledEffect on stage1 only", () => {
  const { defer, dispose, effect, get, owner, scheduledEffect, scope, set, signal, within } =
    stage1;
  test("the callback gives back the owner it found", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(0);
    scheduledEffect(() => {
      get(a);
    }, m.schedule);
    set(a, 1);
    let same = false;
    const root = scope(() => {
      const before = owner();
      m.flush();
      same = owner() === before;
    });
    dispose(root);
    expect(same).toBeTrue();
  });

  test("its children stay until the scheduled run", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(0);
    const log: string[] = [];
    scheduledEffect(() => {
      get(a);
      defer(() => {
        log.push("defer");
      });
    }, m.schedule);
    set(a, 1);
    const before = [...log];
    m.flush();
    expect([before, log]).toEqual([[], ["defer"]]);
  });

  test("the scheduled run disposes its children newest first, then calls its cleanup", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(0);
    const log: string[] = [];
    scheduledEffect(() => {
      get(a);
      defer(() => {
        log.push("defer");
      });
      effect(() => () => {
        log.push("child");
      });
      return () => {
        log.push("cleanup");
      };
    }, m.schedule);
    set(a, 1);
    log.length = 0;
    m.flush();
    expect(log).toEqual(["child", "defer", "cleanup"]);
  });

  test("its children keep running until the scheduled run disposes them", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(0);
    const b = signal(0);
    const seen: string[] = [];
    scheduledEffect(() => {
      const round = get(a);
      effect(() => {
        seen.push(`${round}:${get(b)}`);
      });
    }, m.schedule);
    set(a, 1);
    set(b, 1);
    m.flush();
    set(b, 2);
    expect(seen).toEqual(["0:0", "0:1", "1:1", "1:2"]);
  });

  test("its owner disposed while a callback is pending: the callback runs nothing", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(0);
    let runs = 0;
    const root = scope(() => {
      scheduledEffect(() => {
        get(a);
        runs++;
      }, m.schedule);
    });
    set(a, 1);
    dispose(root);
    m.flush();
    expect(runs).toBe(1);
  });

  test("made in an effect's run, it is disposed when that effect re-runs", () => {
    expect.assertions(1);
    const m = manual();
    const t = signal(0);
    const log: string[] = [];
    effect(() => {
      const round = get(t);
      scheduledEffect(
        () => () => {
          log.push(`cleanup ${round}`);
        },
        m.schedule,
      );
    });
    set(t, 1);
    expect(log).toEqual(["cleanup 0"]);
  });

  test("owner() in fn is its handle", () => {
    expect.assertions(1);
    const m = manual();
    let inside: unknown;
    const handle = scheduledEffect(() => {
      inside = owner();
    }, m.schedule);
    expect(inside).toBe(handle);
  });

  test("what a within on it makes is disposed at its next scheduled run", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(0);
    const log: string[] = [];
    const handle = scheduledEffect(() => {
      get(a);
    }, m.schedule);
    within(handle, () => {
      defer(() => {
        log.push("cleanup");
      });
    });
    set(a, 1);
    const before = [...log];
    m.flush();
    expect([before, log]).toEqual([[], ["cleanup"]]);
  });

  test("an error in its first run disposes it: its children's cleanups run", () => {
    expect.assertions(1);
    const m = manual();
    const log: string[] = [];
    thrownBy(() => {
      scheduledEffect(() => {
        defer(() => {
          log.push("cleanup");
        });
        throw new Error("first");
      }, m.schedule);
    });
    expect(log).toEqual(["cleanup"]);
  });
});

test.each(["effect", "subscription"])(
  "[LIFE-01] scheduled %s disposed during commit finishes cleanup without a detached owner",
  (kind) => {
    expect.assertions(1);
    const m = manual();
    const s = stage1.signal(0);
    const seen: unknown[] = [];
    const run = (value: number): void => {
      if (!value) return;
      stage1.dispose(stage1.owner() as stage1.Effect);
      stage1.defer(() => {
        seen.push(stage1.owner());
      });
    };
    const parent = stage1.scope(() => {
      if (kind === "effect")
        stage1.scheduledEffect(() => {
          run(stage1.get(s));
        }, m.schedule);
      else stage1.scheduledSub(s, run, m.schedule);
    });
    stage1.set(s, 1);
    m.flush();
    stage1.dispose(parent);
    expect(seen).toEqual([undefined]);
  },
);

describe.each(GRAPHS)("scheduled cleanup on %s", (_name, api) => {
  // LIFE-01 applies at the live callback, including after a previous cleanup failure.
  test.serial(
    "a throwing cleanup neither stops the scheduled run nor loses the next request",
    () => {
      captureReports();
      expect.assertions(2);
      using spy = spyOn(console, "error").mockImplementation(() => {});
      const m = manual();
      const a = api.signal(0);
      const seen: number[] = [];
      const handle = api.scheduledEffect(() => {
        const value = api.get(a);
        seen.push(value);
        return () => {
          if (value === 0) throw new Error("cleanup");
        };
      }, m.schedule);
      try {
        api.set(a, 1);
        m.flush();
        api.set(a, 2);
        m.flush();
        expect(seen).toEqual([0, 1, 2]);
        expect(spy).toHaveBeenCalledTimes(DEV ? 1 : 0);
      } finally {
        api.dispose(handle);
      }
    },
  );
});

describe.each([
  ["stage1", stage1, "s"],
  ["stage1/semilite", semilite as unknown as typeof stage1, "n"],
] as const)("Implementation: scheduledEffect mechanisms on %s", (_name, api, field) => {
  const { get, scheduledEffect, set, signal } = api;
  // White-box: a signal's `s` (semilite: `n`) is its newest subscriber link
  test("checks and static scheduled runs keep its link objects", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(0);
    const b = signal(0);
    scheduledEffect(() => {
      get(a);
      get(b);
    }, m.schedule);
    const links = () => [
      (a as unknown as Record<string, object>)[field],
      (b as unknown as Record<string, object>)[field],
    ];
    const before = links();
    set(a, 1);
    set(b, 1);
    set(a, 2);
    m.flush();
    expect(links()).toEqual(before);
  });
});

describe.each(GRAPHS)("Quality: scheduledEffect memory on %s", (_name, api) => {
  const { dispose, get, scheduledEffect, set, signal } = api;
  test("a pending host callback releases the disposed effect body", async () => {
    expect.assertions(2);
    const m = manual();
    const alive = await survivors(() => {
      const s = signal(0);
      const body = (): void => {
        get(s);
      };
      const handle = scheduledEffect(body, m.schedule);
      set(s, 1);
      dispose(handle);
      return body;
    });
    expect(m.pending).toBe(20);
    expect(alive).toBeLessThan(10);
  });

  test("a disposed scheduled effect whose callback is pending is collectable once its scheduler lets it go", async () => {
    expect.assertions(1);
    const a = signal(0);
    const alive = await survivors(() => {
      const m = manual();
      const handle = scheduledEffect(() => {
        get(a);
      }, m.schedule);
      set(a, a.v + 1);
      dispose(handle);
      m.flush();
      return handle;
    });
    expect(alive).toBeLessThan(10);
  });
});

/** A tier's signal, loosely typed: both tiers run through one interface. */
interface Source<T> {
  readonly v: T;
}
interface Tier {
  readonly signal: <T>(value: T) => Source<T>;
  readonly set: <T>(signal: Source<T>, value: T) => void;
  readonly sub: <T>(source: Source<T>, fn: (value: T) => void) => unknown;
  readonly dispose: (handle: unknown) => void;
  readonly batch: <T>(fn: () => T) => T;
  readonly trigger: <T>(signal: Source<T>) => void;
  readonly scheduledSub: <T>(
    source: Source<T>,
    fn: (value: T) => void,
    schedule?: stage1.Scheduler,
  ) => unknown;
}

const STAGE1 = stage1 as unknown as Tier;
const LITE = lite as unknown as Tier;
/** Each tier, and another tier (whose signals it must reject in dev builds). */
const TIERS: readonly (readonly [name: string, tier: Tier, foreign: Tier])[] = [
  ["stage1", STAGE1, LITE],
  ["stage1/lite", LITE, STAGE1],
  ["stage1/semilite", semilite as unknown as Tier, LITE],
];

describe.each(TIERS)("scheduledSub on %s", (_name, t, foreign) => {
  test.each(["unobserved", "retired"])(
    "[RUN-01, SCHED-01] no retroactive NaN delivery or submission (%s)",
    (kind) => {
      expect.assertions(3);
      const s = t.signal(0);
      if (kind === "retired") t.dispose(t.sub(s, () => {}));
      const m = manual();
      const direct: number[] = [];
      const scheduled: number[] = [];
      t.batch(() => {
        t.set(s, Number.NaN);
        t.sub(s, (v) => {
          direct.push(v);
        });
        t.scheduledSub(
          s,
          (v) => {
            scheduled.push(v);
          },
          m.schedule,
        );
      });
      expect([direct, scheduled, m.pending]).toEqual([[Number.NaN], [Number.NaN], 0]);
      t.set(s, 1);
      expect(m.pending).toBe(1);
      m.flush();
      expect([direct, scheduled]).toEqual([
        [Number.NaN, 1],
        [Number.NaN, 1],
      ]);
    },
  );

  test.each(["force", "write"])(
    "[VAL-01] a later %s reaches earlier NaN observers in the same batch",
    (kind) => {
      expect.assertions(2);
      const s = t.signal(0);
      const m = manual();
      t.sub(s, () => {});
      const seen: number[] = [];
      t.batch(() => {
        t.set(s, Number.NaN);
        t.scheduledSub(
          s,
          (value) => {
            seen.push(value);
          },
          m.schedule,
        );
        if (kind === "force") t.trigger(s);
        else {
          t.set(s, 1);
          t.set(s, Number.NaN);
        }
      });
      expect(m.pending).toBe(1);
      m.flush();
      expect(seen).toEqual([Number.NaN, Number.NaN]);
    },
  );

  test("Quality: a pending host callback releases the disposed subscription body", async () => {
    expect.assertions(3);
    let calls = 0;
    const m = manual();
    const alive = await survivors(() => {
      const s = t.signal(0);
      const body = (): void => {
        calls++;
      };
      const handle = t.scheduledSub(s, body, m.schedule);
      t.set(s, 1);
      t.dispose(handle);
      return body;
    });
    expect(calls).toBe(20);
    expect(m.pending).toBe(20);
    expect(alive).toBeLessThan(10);
  });

  test("calls fn at once with the value", () => {
    expect.assertions(1);
    const m = manual();
    const seen: number[] = [];
    t.scheduledSub(
      t.signal(1),
      (value) => {
        seen.push(value);
      },
      m.schedule,
    );
    expect(seen).toEqual([1]);
  });

  test("changes call fn once, at the callback, with the latest value", () => {
    expect.assertions(1);
    const m = manual();
    const s = t.signal(0);
    const seen: number[] = [];
    t.scheduledSub(
      s,
      (value) => {
        seen.push(value);
      },
      m.schedule,
    );
    t.set(s, 1);
    t.set(s, 2);
    const before = [...seen];
    const { pending } = m;
    m.flush();
    expect([before, pending, seen]).toEqual([[0], 1, [0, 2]]);
  });

  test("behind another subscription on its signal, changes call fn once, and only fn, at the callback", () => {
    expect.assertions(1);
    const m = manual();
    const s = t.signal(0);
    const log: string[] = [];
    t.sub(s, (value) => {
      log.push(`sub ${value}`);
    });
    t.scheduledSub(
      s,
      (value) => {
        log.push(`scheduled ${value}`);
      },
      m.schedule,
    );
    t.set(s, 1);
    t.set(s, 2);
    log.length = 0;
    m.flush();
    expect(log).toEqual(["scheduled 2"]);
  });

  test("a change after the callback asks again", () => {
    expect.assertions(1);
    const m = manual();
    const s = t.signal(0);
    const seen: number[] = [];
    t.scheduledSub(
      s,
      (value) => {
        seen.push(value);
      },
      m.schedule,
    );
    t.set(s, 1);
    m.flush();
    t.set(s, 2);
    const before = [...seen];
    m.flush();
    expect([before, seen]).toEqual([
      [0, 1],
      [0, 1, 2],
    ]);
  });

  test("a value back to the one fn last got calls nothing", () => {
    expect.assertions(1);
    const m = manual();
    const s = t.signal(0);
    let calls = 0;
    t.scheduledSub(
      s,
      () => {
        calls++;
      },
      m.schedule,
    );
    t.set(s, 1);
    t.set(s, 0);
    m.flush();
    expect(calls).toBe(1);
  });

  test("a value changed back in a batch asks nothing", () => {
    expect.assertions(1);
    const m = manual();
    const s = t.signal(0);
    t.scheduledSub(s, () => {}, m.schedule);
    t.batch(() => {
      t.set(s, 1);
      t.set(s, 0);
    });
    expect(m.pending).toBe(0);
  });

  test("a trigger calls fn at the callback, with the same object", () => {
    expect.assertions(1);
    const m = manual();
    const s = t.signal<number[]>([]);
    const lengths: number[] = [];
    t.scheduledSub(
      s,
      (value) => {
        lengths.push(value.length);
      },
      m.schedule,
    );
    s.v.push(1);
    t.trigger(s);
    m.flush();
    expect(lengths).toEqual([0, 1]);
  });

  test.each([
    ["trigger, replacement, restoration", true],
    ["replacement, restoration, trigger", false],
  ] as const)("[SCHED-01] mixed writes %s preserve force", (_sequence, triggerFirst) => {
    expect.assertions(1);
    const m = manual();
    const original = { value: 0 };
    const replacement = { value: 2 };
    const s = t.signal(original);
    const seen: number[] = [];
    const handle = t.scheduledSub(
      s,
      (value) => {
        seen.push(value.value);
      },
      m.schedule,
    );
    try {
      if (triggerFirst) {
        t.batch(() => {
          original.value = 1;
          t.trigger(s);
          t.set(s, replacement);
        });
        t.set(s, original);
      } else {
        t.set(s, replacement);
        t.batch(() => {
          t.set(s, original);
          original.value = 1;
          t.trigger(s);
        });
      }
      const beforeFlush = [...seen];
      const { pending } = m;
      m.flush();
      expect({ beforeFlush, pending, afterFlush: seen }).toEqual({
        beforeFlush: [0],
        pending: 1,
        afterFlush: [0, 1],
      });
    } finally {
      t.dispose(handle);
    }
  });

  test("[SCHED-01] mixed writes after a callback preserve force", () => {
    expect.assertions(1);
    const m = manual();
    const original = { value: 0 };
    const s = t.signal(original);
    const seen: number[] = [];
    const handle = t.scheduledSub(
      s,
      (value) => {
        seen.push(value.value);
      },
      m.schedule,
    );
    try {
      original.value = 1;
      t.trigger(s);
      m.flush();
      t.batch(() => {
        original.value = 2;
        t.trigger(s);
        t.set(s, { value: 3 });
      });
      t.set(s, original);
      m.flush();
      expect(seen).toEqual([0, 1, 2]);
    } finally {
      t.dispose(handle);
    }
  });

  test("[SCHED-01] a mixed trigger in another subscription survives restoration", () => {
    expect.assertions(1);
    const m = manual();
    const original = { value: 0 };
    const s = t.signal(original);
    const action = t.signal(false);
    const seen: number[] = [];
    const handle = t.scheduledSub(
      s,
      (v) => {
        seen.push(v.value);
      },
      m.schedule,
    );
    const writer = t.sub(action, (v) => {
      if (v) {
        original.value = 1;
        t.trigger(s);
        t.set(s, { value: 2 });
      }
    });
    try {
      t.set(action, true);
      t.set(s, original);
      m.flush();
      expect(seen).toEqual([0, 1]);
    } finally {
      t.dispose(writer);
      t.dispose(handle);
    }
  });

  test("[VAL-01] a scheduled subscription created after a trigger does not inherit force", () => {
    expect.assertions(1);
    const m = manual();
    const s = t.signal({ value: 0 });
    const original = s.v;
    let olderCalls = 0;
    let calls = 0;
    const older = t.scheduledSub(
      s,
      () => {
        olderCalls++;
      },
      m.schedule,
    );
    let handle: unknown;
    try {
      t.batch(() => {
        t.trigger(s);
        handle = t.scheduledSub(
          s,
          () => {
            calls++;
          },
          m.schedule,
        );
      });
      t.set(s, { value: 1 });
      t.set(s, original);
      m.flush();
      expect([olderCalls, calls]).toEqual([2, 1]);
    } finally {
      if (handle !== undefined) t.dispose(handle);
      t.dispose(older);
    }
  });

  test("[SCHED-01] a live self-trigger is consumed by the follow-up live call", () => {
    expect.assertions(1);
    const m = manual();
    const original = { value: 0 };
    const s = t.signal(original);
    const seen: number[] = [];
    const h = t.scheduledSub(
      s,
      (v) => {
        seen.push(v.value);
        if (v.value === 1) {
          original.value = 2;
          t.trigger(s);
        }
      },
      m.schedule,
    );
    try {
      original.value = 1;
      t.trigger(s);
      m.flush();
      t.set(s, { value: 3 });
      t.set(s, original);
      m.flush();
      expect(seen).toEqual([0, 1, 2]);
    } finally {
      t.dispose(h);
    }
  });

  test("disposed while a callback is pending: the callback calls nothing", () => {
    expect.assertions(1);
    const m = manual();
    const s = t.signal(0);
    let calls = 0;
    const handle = t.scheduledSub(
      s,
      () => {
        calls++;
      },
      m.schedule,
    );
    t.set(s, 1);
    t.dispose(handle);
    m.flush();
    expect(calls).toBe(1);
  });

  test("a write to the signal in fn calls fn again after it returns, from the same callback", () => {
    expect.assertions(1);
    const m = manual();
    const s = t.signal(0);
    const log: string[] = [];
    let depth = 0;
    t.scheduledSub(
      s,
      (value) => {
        depth++;
        log.push(`${value} at depth ${depth}`);
        if (value === 1) t.set(s, 2);
        depth--;
      },
      m.schedule,
    );
    t.set(s, 1);
    m.flush();
    expect([log, m.pending]).toEqual([["0 at depth 1", "1 at depth 1", "2 at depth 1"], 0]);
  });

  test("[SCHED-01] creation inside a batch schedules the first call's write at batch exit", () => {
    expect.assertions(1);
    const m = manual();
    const s = t.signal(0);
    const events: number[] = [];
    const handle = t.batch(() => {
      const h = t.scheduledSub(
        s,
        (value) => {
          events.push(value);
          if (value === 0) t.set(s, 1);
        },
        m.schedule,
      );
      events.push(m.pending);
      return h;
    });
    try {
      const before = [...events];
      const { pending } = m;
      m.flush();
      expect({ before, pending, events }).toEqual({
        before: [0, 0],
        pending: 1,
        events: [0, 0, 1],
      });
    } finally {
      t.dispose(handle);
    }
  });

  test("a write to the signal in its first call calls fn again before scheduledSub returns", () => {
    expect.assertions(1);
    const m = manual();
    const s = t.signal(0);
    const seen: number[] = [];
    t.scheduledSub(
      s,
      (value) => {
        seen.push(value);
        if (value === 0) t.set(s, 5);
      },
      m.schedule,
    );
    expect([seen, m.pending]).toEqual([[0, 5], 0]);
  });

  test("writes in fn reach other subscriptions after fn returns", () => {
    expect.assertions(1);
    const m = manual();
    const s = t.signal(0);
    const other = t.signal(0);
    const log: string[] = [];
    t.sub(other, (value) => {
      log.push(`sub ${value}`);
    });
    t.scheduledSub(
      s,
      (value) => {
        if (value === 0) return;
        t.set(other, value);
        t.set(other, value * 10);
        log.push("fn returns");
      },
      m.schedule,
    );
    t.set(s, 1);
    log.length = 0;
    m.flush();
    expect(log).toEqual(["fn returns", "sub 10"]);
  });

  test("an error in fn reaches the callback's caller", () => {
    expect.assertions(1);
    const m = manual();
    const s = t.signal(0);
    t.scheduledSub(
      s,
      (value) => {
        if (value === 1) throw new Error("fn");
      },
      m.schedule,
    );
    t.set(s, 1);
    expect(() => {
      m.flush();
    }).toThrow("fn");
  });

  test.each([undefined, new RangeError("live callback")])(
    "[ERR-01] a throwing scheduled callback drains its queued writes (%p)",
    (cause) => {
      expect.assertions(3);
      const m = manual();
      const source = t.signal(0);
      const other = t.signal(0);
      const seen: number[] = [];
      const otherSeen: number[] = [];
      let inside: number[][] = [];
      t.sub(other, (value) => {
        otherSeen.push(value);
      });
      t.scheduledSub(
        source,
        (value) => {
          seen.push(value);
          if (value === 1) {
            t.set(source, 2);
            t.set(other, 1);
            inside = [[...seen], [...otherSeen]];
            // oxlint-disable-next-line typescript/only-throw-error -- ERR-01 permits undefined
            throw cause;
          }
        },
        m.schedule,
      );
      t.set(source, 1);
      try {
        m.flush();
      } catch (error) {
        expect(error).toBe(cause);
      }
      expect(inside).toEqual([[0, 1], [0]]);
      expect([seen, otherSeen, m.pending]).toEqual([[0, 1, 2], [0, 1], 0]);
    },
  );

  test("after an error in fn, the next change calls it", () => {
    expect.assertions(1);
    const m = manual();
    const s = t.signal(0);
    const seen: number[] = [];
    t.scheduledSub(
      s,
      (value) => {
        if (value === 1) throw new Error("fn");
        seen.push(value);
      },
      m.schedule,
    );
    t.set(s, 1);
    thrownBy(() => {
      m.flush();
    });
    t.set(s, 2);
    const before = [...seen];
    m.flush();
    expect([before, seen]).toEqual([[0], [0, 2]]);
  });

  test.each([new Error("scheduler"), undefined, 42])(
    "submission errors are diagnosed in development (%p)",
    (cause) => {
      expect.assertions(DEV ? 3 : 1);
      const source = t.signal(0);
      const handle = t.scheduledSub(
        source,
        () => {},
        () => {
          // oxlint-disable-next-line typescript/only-throw-error -- arbitrary submission payload
          throw cause;
        },
      );
      try {
        try {
          t.set(source, 1);
        } catch (error) {
          if (DEV) {
            const diagnostic = error as Error;
            expect(diagnostic.message).toBe(
              "stage1: a scheduler threw during submission; schedulers must not throw",
            );
            expect(Object.hasOwn(diagnostic, "cause")).toBe(true);
            expect(diagnostic.cause).toBe(cause);
          } else expect(error).toBe(cause);
        }
      } finally {
        t.dispose(handle);
      }
    },
  );

  test("by default, it calls fn in a microtask", async () => {
    expect.assertions(2);
    const s = t.signal(0);
    const seen: number[] = [];
    t.scheduledSub(s, (value) => {
      seen.push(value);
    });
    t.set(s, 1);
    expect(seen).toEqual([0]);
    // Microtasks run in order: the callback the write queued runs before this await resumes
    await Promise.resolve();
    expect(seen).toEqual([0, 1]);
  });

  test("a list reconciles once per callback, with the latest items", () => {
    expect.assertions(1);
    const m = manual();
    const items = t.signal<readonly { readonly id: number }[]>([{ id: 1 }]);
    const tbody = document.createElement("tbody");
    const rows = list(tbody, "id", (item: { readonly id: number }) => {
      const tr = document.createElement("tr");
      tr.textContent = String(item.id);
      return tr;
    });
    let reconciles = 0;
    t.scheduledSub(
      items,
      (value) => {
        reconciles++;
        rows(value);
      },
      m.schedule,
    );
    t.set(items, [items.v[0], { id: 2 }]);
    t.set(items, [items.v[0], { id: 2 }, { id: 3 }]);
    m.flush();
    expect([reconciles, [...tbody.children].map((tr) => tr.textContent)]).toEqual([
      2,
      ["1", "2", "3"],
    ]);
  });

  describe.if(DEV)("dev checks", () => {
    test("a scheduler that calls back before returning throws", () => {
      expect.assertions(1);
      const s = t.signal(0);
      t.scheduledSub(
        s,
        () => {},
        (run) => {
          run();
        },
      );
      const error = thrownBy(() => {
        t.set(s, 1);
      }) as Error;
      expect((error.cause as Error).message).toMatch(/^stage1: a scheduler called back inside/u);
    });

    test("the other tier's signal throws", () => {
      expect.assertions(1);
      expect(() => {
        t.scheduledSub(foreign.signal(0), () => {});
      }).toThrow(/^stage1: (?:get|scheduledSub) of an object, not /u);
    });

    test("a callback inside a batch throws", () => {
      expect.assertions(1);
      const m = manual();
      const s = t.signal(0);
      t.scheduledSub(s, () => {}, m.schedule);
      t.set(s, 1);
      expect(() => {
        t.batch(() => {
          m.flush();
        });
      }).toThrow(/^stage1: a scheduler called back inside/u);
    });
  });
});

describe("scheduledSub on stage1/lite only", () => {
  test("a nested scheduled subscription does not inherit an ordinary callback's force", () => {
    expect.assertions(2);
    const a = lite.signal({ n: 0 });
    const b = lite.signal(0);
    const older = manual();
    const nested = manual();
    let aCalls = 0;
    let bCalls = 0;
    let handle: lite.Effect | undefined;
    lite.scheduledSub(
      a,
      () => {
        aCalls++;
      },
      older.schedule,
    );
    lite.sub(a, (value) => {
      if (value.n !== 0 && handle === undefined) {
        handle = lite.scheduledSub(
          b,
          () => {
            bCalls++;
          },
          nested.schedule,
        );
        lite.set(b, 1);
      }
    });
    a.v.n = 1;
    lite.trigger(a);
    lite.set(b, 0);
    expect([older.pending, nested.pending]).toEqual([1, 1]);
    older.flush();
    nested.flush();
    expect([aCalls, bCalls]).toEqual([2, 1]);
    if (handle !== undefined) lite.dispose(handle);
  });

  test("a disposed first scheduled subscription's callback is collectable while the source lives", async () => {
    expect.assertions(1);
    const sources: lite.Signal<number>[] = [];
    const alive = await survivors(() => {
      const s = lite.signal(0);
      sources.push(s);
      const fn = (): void => {};
      lite.dispose(lite.scheduledSub(s, fn));
      return fn;
    });
    for (const s of sources) lite.set(s, 1);
    expect(alive).toBeLessThan(10);
  });
});

describe.each(GRAPHS)("scheduledSub with a graph on %s", (_name, api) => {
  const { computed, get, scheduledSub, set, signal } = api;
  test("a computed source whose value did not change asks nothing", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(1);
    scheduledSub(
      computed(() => get(a) % 2),
      () => {},
      m.schedule,
    );
    set(a, 3);
    expect(m.pending).toBe(0);
  });

  test("a computed source changed and changed back calls nothing", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(1);
    let calls = 0;
    scheduledSub(
      computed(() => get(a) * 2),
      () => {
        calls++;
      },
      m.schedule,
    );
    set(a, 2);
    set(a, 1);
    m.flush();
    expect(calls).toBe(1);
  });

  test("a computed source's error reaches the callback's caller", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(0);
    const c = computed(() => {
      if (get(a) === 1) throw new Error("source");
      return get(a);
    });
    scheduledSub(c, () => {}, m.schedule);
    set(a, 1);
    expect(() => {
      m.flush();
    }).toThrow("source");
  });

  test("after its computed source threw, a change that recovers it calls fn at the callback", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(0);
    const c = computed(() => {
      if (get(a) === 1) throw new Error("source");
      return get(a);
    });
    const seen: number[] = [];
    scheduledSub(
      c,
      (value) => {
        seen.push(value);
      },
      m.schedule,
    );
    set(a, 1);
    thrownBy(() => {
      m.flush();
    });
    set(a, 2);
    const before = [...seen];
    m.flush();
    expect([before, seen]).toEqual([[0], [0, 2]]);
  });

  test("fn's reads subscribe nothing", () => {
    expect.assertions(1);
    const m = manual();
    const t = signal(0);
    scheduledSub(
      signal(0),
      () => {
        get(t);
      },
      m.schedule,
    );
    set(t, 1);
    expect(m.pending).toBe(0);
  });
});

describe("scheduledSub on stage1 only", () => {
  const { defer, dispose, effect, get, scheduledSub, set, signal } = stage1;
  test("what fn creates lives on through later calls", () => {
    expect.assertions(1);
    const m = manual();
    const s = signal(0);
    const t = signal(0);
    const runs: string[] = [];
    scheduledSub(
      s,
      (value) => {
        effect(() => {
          runs.push(`${value}:${get(t)}`);
        });
      },
      m.schedule,
    );
    set(s, 1);
    m.flush();
    runs.length = 0;
    set(t, 1);
    expect(runs.toSorted()).toEqual(["0:1", "1:1"]);
  });

  test("what fn creates is disposed only with it, newest first", () => {
    expect.assertions(1);
    const m = manual();
    const s = signal(0);
    const log: string[] = [];
    const handle = scheduledSub(
      s,
      (value) => {
        defer(() => {
          log.push(`cleanup ${value}`);
        });
      },
      m.schedule,
    );
    set(s, 1);
    m.flush();
    const before = [...log];
    dispose(handle);
    expect([before, log]).toEqual([[], ["cleanup 1", "cleanup 0"]]);
  });

  test("a list's rows keep what create made across calls", () => {
    expect.assertions(1);
    const m = manual();
    const theme = signal("light");
    const items = signal<readonly { readonly id: number }[]>([{ id: 1 }]);
    const tbody = document.createElement("tbody");
    const rows = list(tbody, "id", (item: { readonly id: number }) => {
      const tr = document.createElement("tr");
      effect(() => {
        tr.className = `${item.id}-${get(theme)}`;
      });
      return tr;
    });
    scheduledSub(items, rows, m.schedule);
    set(items, [items.v[0], { id: 2 }]);
    m.flush();
    set(theme, "dark");
    expect([...tbody.children].map((tr) => tr.className)).toEqual(["1-dark", "2-dark"]);
  });

  // As in an ordinary subscription's callback: a list's reconcile cannot stop when a row's cleanup disposed what calls it
  test.if(DEV)("dev checks: fn may create after disposing it", () => {
    expect.assertions(1);
    const m = manual();
    const s = signal(0);
    const handle: stage1.Effect = scheduledSub(
      s,
      (value) => {
        if (value === 1) {
          dispose(handle);
          effect(() => {});
        }
      },
      m.schedule,
    );
    set(s, 1);
    expect(() => {
      m.flush();
    }).not.toThrow();
  });
});

describe.each(GRAPHS)("scheduledEffect dev checks on %s", (_name, api) => {
  const { batch, get, scheduledEffect, set, signal } = api;
  test.if(DEV)("a scheduler that calls back before returning throws", () => {
    expect.assertions(1);
    const a = signal(0);
    scheduledEffect(
      () => {
        get(a);
      },
      (run) => {
        run();
      },
    );
    expect(
      thrownBy(() => {
        set(a, 1);
      }),
    ).toMatchObject({
      cause: { message: "stage1: a scheduler called back inside a batch, run, or computed" },
    });
  });

  test.if(DEV)("a callback inside a batch throws", () => {
    expect.assertions(1);
    const m = manual();
    const a = signal(0);
    scheduledEffect(() => {
      get(a);
    }, m.schedule);
    set(a, 1);
    expect(() => {
      batch(() => {
        m.flush();
      });
    }).toThrow("stage1: a scheduler called back inside a batch, run, or computed");
  });
});
