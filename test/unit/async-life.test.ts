// The life of a load in task and abortable: teardowns, re-entrancy, ownership, rows, and what is
// kept in memory. Headers: src/composables/task.ts and abortable.ts.
//
// A test named "trap: …" pins documented behaviour that an app must avoid, and "Accepted" marks a
// tradeoff: a change that makes one fail may be an improvement, and then the documentation changes
// with it. Run in both modes: `bun test` and `NODE_ENV=production bun test`.

// Loads are settled by hand, and handlers push:
// oxlint-disable promise/prefer-await-to-callbacks no-use-before-define
// oxlint-disable typescript/strict-void-return unicorn/no-useless-undefined no-unused-vars
// oxlint-disable unicorn/no-array-callback-reference prefer-const

import { describe, expect, spyOn, test } from "bun:test";
import { abortable } from "../../src/composables/abortable.ts";
import { leaseScope } from "../../src/composables/lease-scope.ts";
import { reloadable } from "../../src/composables/reloadable.ts";
import { IDLE, type Task, task, TaskStatus } from "../../src/composables/task.ts";
import { list } from "../../src/reconcile.ts";
import {
  batch,
  computed,
  context,
  defer,
  dispose,
  effect,
  get,
  inject,
  owner,
  provide,
  type Scope,
  scope,
  set,
  signal,
  sub,
  untracked,
  within,
} from "../../src/signal.ts";
import { loader, never, noop, own, shown, turn } from "../fixtures/async.ts";
import { captureReports } from "../fixtures/reports.ts";

// oxlint-disable-next-line node/no-process-env
const DEV = process.env.NODE_ENV !== "production";

describe("what fn makes", () => {
  /** A task whose runs each make an effect of `tick`; how many of those effects a tick runs. */
  const making = (load: (id: number) => unknown) => {
    const [id, tick] = [signal(1), signal(0)];
    let count = 0;
    const t = own(() =>
      task(() => {
        const key = get(id);
        effect(() => {
          get(tick);
          count++;
        });
        return load(key);
      }),
    );
    const alive = (): number => {
      count = 0;
      set(tick, tick.v + 1);
      return count;
    };
    return { id, t, alive };
  };

  test("lives on after the landing, while the value is shown", async () => {
    expect.assertions(1);
    const m = making(() => Promise.resolve(1));
    await turn();
    const n = m.alive();
    m.t.end();
    expect(n).toBe(1);
  });

  test.each([
    ["a load", () => never()],
    ["a plain value", () => 1],
    ["IDLE", () => IDLE],
    [
      "a throw",
      () => {
        throw new Error("x");
      },
    ],
  ] as [string, () => unknown][])("after %s, lives until the next run", (_what, load) => {
    expect.assertions(1);
    const m = making(load);
    const first = m.alive();
    set(m.id, 2);
    const second = m.alive();
    m.t.end();
    expect([first, second]).toStrictEqual([1, 1]);
  });

  test("ends with the owner", () => {
    expect.assertions(1);
    const m = making(() => 1);
    m.t.end();
    expect(m.alive()).toBe(0);
  });

  test("a task made in fn ends with the run that made it", async () => {
    expect.assertions(1);
    const id = signal(1);
    const inner: Task<string>[] = [];
    const loads = [Promise.withResolvers<string>(), Promise.withResolvers<string>()];
    using _ = own(() =>
      task(() => {
        const at = get(id) - 1;
        inner.push(task(() => loads[at].promise));
      }),
    );
    set(id, 2);
    loads[0].resolve("old");
    loads[1].resolve("new");
    await turn();
    expect(inner.map(shown)).toStrictEqual(["pending:undefined", "ready:new"]);
  });

  test("a context provided above is there in fn", () => {
    expect.assertions(1);
    const key = context<string>();
    using t = own(() => {
      provide(key, "there");
      return task(() => inject(key));
    });
    expect(shown(t.r)).toBe("ready:there");
  });

  // Inject before the first await, and keep what it gave
  test("trap: after an await in fn there is no context", async () => {
    expect.assertions(1);
    const key = context<string>();
    using t = own(() => {
      provide(key, "there");
      return task(async () => {
        await Promise.resolve();
        return inject(key);
      });
    });
    await turn();
    expect(shown(t.r)).toBe("ready:undefined");
  });

  // An effect's owner is the same node in every run: give what is made late a scope of the run's
  // own
  test("trap: made late within fn's kept owner, after the next run, it belongs to that run", async () => {
    expect.assertions(1);
    const [id, tick] = [signal(1), signal(0)];
    const step = Promise.withResolvers<undefined>();
    let runs = 0;
    const t = own(() =>
      task(async () => {
        const at = owner();
        if (get(id) === 2) return;
        await step.promise;
        if (at) {
          within(at, () => {
            effect(() => {
              get(tick);
              runs++;
            });
          });
        }
      }),
    );
    set(id, 2);
    step.resolve(undefined);
    await turn();
    const late = runs;
    set(id, 3);
    runs = 0;
    set(tick, 1);
    t.end();
    expect([late, runs]).toStrictEqual([1, 0]);
  });

  test("within a scope that fn made, nothing is made after the next run", async () => {
    expect.assertions(1);
    const id = signal(1);
    const step = Promise.withResolvers<undefined>();
    let runs = 0;
    let late = 0;
    using _ = own(() =>
      task(async () => {
        const at = scope(noop);
        if (get(id) === 2) return;
        await step.promise;
        late++;
        within(at, () => {
          effect(() => {
            runs++;
          });
        });
      }),
    );
    set(id, 2);
    step.resolve(undefined);
    await turn();
    expect([late, runs]).toStrictEqual([1, 0]);
  });
});

describe("a teardown", () => {
  /** A task whose run of key 1 defers `act`; its key, its loads' keys, and its state. */
  const tearing = (
    act: (m: {
      id: ReturnType<typeof signal<number>>;
      end: () => void;
      t: () => Task<string>;
    }) => void,
  ) => {
    const id = signal(1);
    const l = loader<number, string>();
    let r!: Task<string>;
    const sc: Scope = scope(() => {
      r = task(() => {
        const key = get(id);
        if (key === 1) {
          defer(() => {
            act({ id, end, t: () => r });
          });
        }
        return l.load(key);
      });
    });
    const end = (): void => {
      dispose(sc);
    };
    return { id, calls: l.calls, keys: () => l.calls.map((c) => c.arg), t: r, end };
  };

  test("that writes the key: one more load, the newest key's", () => {
    expect.assertions(1);
    const m = tearing(({ id }) => {
      set(id, 3);
    });
    set(m.id, 2);
    m.end();
    expect(m.keys()).toStrictEqual([1, 3]);
  });

  test("that writes the key in the disposal starts no load", () => {
    expect.assertions(1);
    const m = tearing(({ id }) => {
      set(id, 3);
    });
    m.end();
    expect(m.keys()).toStrictEqual([1]);
  });

  test("that disposes the owner starts no load of the new key", () => {
    expect.assertions(1);
    const m = tearing(({ end }) => {
      end();
    });
    set(m.id, 2);
    expect(m.keys()).toStrictEqual([1]);
  });

  test("that sets the task: the next pending state keeps that value", () => {
    expect.assertions(1);
    const m = tearing(({ t }) => {
      set(t(), { status: TaskStatus.Ready, value: "local" });
    });
    set(m.id, 2);
    m.end();
    expect(shown(m.t)).toBe("pending:local");
  });

  test.serial("that throws keeps the new key's load from nothing", async () => {
    captureReports();
    expect.assertions(1);
    using _ = spyOn(console, "error").mockImplementation(noop);
    const m = tearing(() => {
      throw new Error("cleanup");
    });
    set(m.id, 2);
    await m.calls[1].resolve("two");
    m.end();
    expect(shown(m.t)).toBe("ready:two");
  });

  test.each(["resolve", "reject"] as const)(
    "that settles the load (%s) lands nothing, in a re-run and in the disposal",
    async (how) => {
      expect.assertions(1);
      const id = signal(1);
      let settled = 0;
      const loads = [Promise.withResolvers<string>(), Promise.withResolvers<string>()];
      const t = own(() =>
        task(() => {
          const load = loads[get(id) - 1];
          defer(() => {
            load[how](how);
            settled++;
          });
          return load.promise;
        }),
      );
      set(id, 2);
      await turn();
      const afterRun = shown(t.r);
      t.end();
      await turn();
      expect([settled, afterRun, shown(t.r)]).toStrictEqual([
        2,
        "pending:undefined",
        "pending:undefined",
      ]);
    },
  );

  test("what a cleanup of fn reads is no input", () => {
    expect.assertions(1);
    const [id, other] = [signal(1), signal(1)];
    let runs = 0;
    using _ = own(() =>
      task(() => {
        runs++;
        get(id);
        defer(() => {
          get(other);
        });
      }),
    );
    set(id, 2);
    set(other, 2);
    expect(runs).toBe(2);
  });

  test("a sibling's cleanup that settles the load's promise lands nothing", async () => {
    expect.assertions(1);
    const { promise, resolve } = Promise.withResolvers<string>();
    const t = own(() => {
      const r = task(() => promise);
      defer(() => {
        resolve("late");
      });
      return r;
    });
    t.end();
    await turn();
    expect(shown(t.r)).toBe("pending:undefined");
  });

  test("a load whose owner's owner is disposed never lands", async () => {
    expect.assertions(1);
    const { promise, resolve } = Promise.withResolvers<string>();
    const outer = own(() => own(() => task(() => promise)));
    outer.end();
    resolve("late");
    await turn();
    expect(shown(outer.r.r)).toBe("pending:undefined");
  });

  test("a load that is settled and disposed in one batch never lands", async () => {
    expect.assertions(1);
    const { promise, resolve } = Promise.withResolvers<string>();
    const t = own(() => task(() => promise));
    batch(() => {
      resolve("late");
      t.end();
    });
    await turn();
    expect(shown(t.r)).toBe("pending:undefined");
  });

  test("an effect that makes a task and runs again makes a new one: no value, and the old never lands", async () => {
    expect.assertions(1);
    const id = signal(1);
    const tasks: Task<string>[] = [];
    const loads = [Promise.withResolvers<string>(), Promise.withResolvers<string>()];
    using _ = own(() => {
      effect(() => {
        const at = get(id) - 1;
        tasks.push(task(() => loads[at].promise));
      });
    });
    set(id, 2);
    loads[0].resolve("old");
    await turn();
    expect(tasks.map(shown)).toStrictEqual(["pending:undefined", "pending:undefined"]);
  });
});

describe("after the disposal", () => {
  // Accepted tradeoff: a subscriber outside is told nothing
  test("a task disposed in flight stays pending, and a subscriber outside is not run", async () => {
    expect.assertions(1);
    const { promise, resolve } = Promise.withResolvers<string>();
    const t = own(() => task(() => promise));
    let runs = 0;
    using _ = own(() => {
      effect(() => {
        get(t.r);
        runs++;
      });
    });
    t.end();
    resolve("late");
    await turn();
    expect([runs, shown(t.r)]).toStrictEqual([1, "pending:undefined"]);
  });

  test("a task's last state can be read, and set", () => {
    expect.assertions(1);
    const t = own(() => task((): number => 1));
    t.end();
    const last = shown(t.r);
    set(t.r, { status: TaskStatus.Ready, value: 2 });
    expect([last, shown(t.r)]).toStrictEqual(["ready:1", "ready:2"]);
  });

  test("a key written starts nothing", () => {
    expect.assertions(1);
    const id = signal(1);
    let runs = 0;
    const t = own(() =>
      task(() => {
        get(id);
        runs++;
      }),
    );
    t.end();
    set(id, 2);
    expect(runs).toBe(1);
  });

  test("a rejection of the load in flight is silent", async () => {
    expect.assertions(1);
    const { promise, reject } = Promise.withResolvers<string>();
    const t = own(() => task(() => promise));
    t.end();
    reject(new Error("late"));
    await turn();
    // An unhandled one would fail the test
    expect(shown(t.r)).toBe("pending:undefined");
  });

  test.each(["first", "later"])(
    "an fn that disposes its owner in its %s run: its promise never lands",
    async (which) => {
      expect.assertions(1);
      const id = signal(1);
      let sc!: Scope;
      let t!: Task<string>;
      sc = scope(() => {
        const at = owner() as Scope;
        t = task(() => {
          if (get(id) === (which === "first" ? 1 : 2)) dispose(at);
          return Promise.resolve("late");
        });
      });
      set(id, 2);
      const before = shown(t);
      await turn();
      dispose(sc);
      expect(shown(t)).toBe(before);
    },
  );

  // Accepted tradeoff: the run is synchronous, and nobody reads it after
  test("an fn that disposes its owner: its plain value is written", () => {
    expect.assertions(1);
    let t!: Task<string>;
    scope(() => {
      const at = owner() as Scope;
      t = task(() => {
        dispose(at);
        return "plain";
      });
    });
    expect(shown(t)).toBe("ready:plain");
  });

  // Accepted tradeoff, as above: a throw there would otherwise be nowhere
  test("an fn that disposes its owner, then throws: the error is written", () => {
    expect.assertions(1);
    let t!: Task<string>;
    scope(() => {
      const at = owner() as Scope;
      t = task<string>(() => {
        dispose(at);
        throw new Error("x");
      });
    });
    expect(shown(t)).toBe("error:undefined!Error: x");
  });
});

describe("re-entrancy: a subscriber of", () => {
  /** A task over `id` whose loads resolve at once, and a subscriber that answers one of its states. */
  const answering = (
    when: TaskStatus,
    act: (m: { id: ReturnType<typeof signal<number>>; end: () => void; t: Task<string> }) => void,
  ) => {
    const id = signal(1);
    const keys: number[] = [];
    const late: string[] = [];
    let answered = false;
    const t = own((): Task<string> => {
      const r: Task<string> = task(() => {
        const key = get(id);
        keys.push(key);
        return Promise.resolve(`v${key}`);
      });
      effect(() => {
        if (get(r).status === when && !answered) {
          answered = true;
          act({
            id,
            end: () => {
              t.end();
            },
            t: r,
          });
        }
      });
      return r;
    });
    const subscriber = own(() => {
      effect(() => {
        get(t.r);
        late.push(shown(t.r));
      });
    });
    return {
      id,
      keys,
      late,
      t,
      end: () => {
        subscriber.end();
        t.end();
      },
    };
  };

  test("the landing that writes the key: the new key's load lands, and is started once", async () => {
    expect.assertions(1);
    const m = answering(TaskStatus.Ready, ({ id }) => {
      set(id, 2);
    });
    await turn();
    m.end();
    expect([m.keys, shown(m.t.r)]).toStrictEqual([[1, 2], "ready:v2"]);
  });

  test("the landing that writes the key: every other subscriber ends with the same state", async () => {
    expect.assertions(1);
    const m = answering(TaskStatus.Ready, ({ id }) => {
      set(id, 2);
    });
    await turn();
    m.end();
    expect(m.late.at(-1)).toBe("ready:v2");
  });

  // A subscriber that has not run yet when one before it writes the key
  test("trap: not every subscriber sees every landing: the next pending state may cover it", async () => {
    expect.assertions(1);
    const id = signal(1);
    const seen: string[] = [];
    using _ = own(() => {
      const t = task(() => Promise.resolve(`v${get(id)}`));
      effect(() => {
        if (get(t).value === "v1") set(id, 2);
      });
      effect(() => {
        get(t);
        seen.push(shown(t));
      });
    });
    await turn();
    expect(seen).toStrictEqual(["pending:undefined", "pending:v1", "ready:v2"]);
  });

  // These cases characterize current sibling order. Applications cannot rely on it.
  describe("a subscription that must be told of every landing, beside a subscriber that writes the key", () => {
    const told = async (first: "sub" | "reader"): Promise<string[]> => {
      const id = signal(1);
      const pages: string[] = [];
      using _ = own(() => {
        const t = task(() => Promise.resolve(`v${get(id)}`));
        const apply = (): void => {
          sub(t, (s) => {
            if (s.status === TaskStatus.Ready) pages.push(s.value);
          });
        };
        if (first === "sub") apply();
        effect(() => {
          if (get(t).value === "v1") set(id, 2);
        });
        if (first === "reader") apply();
      });
      await turn();
      return pages;
    };

    test("made before it, it is", async () => {
      expect.assertions(1);
      using warn = spyOn(console, "warn").mockImplementation(noop);
      expect(await told("sub")).toStrictEqual(["v1", "v2"]);
    });

    test("trap: made after it, it misses the first", async () => {
      expect.assertions(1);
      using warn = spyOn(console, "warn").mockImplementation(noop);
      expect(await told("reader")).toStrictEqual(["v2"]);
    });

    test("abortable's handlers are, whichever is made first", async () => {
      expect.assertions(1);
      const id = signal(1);
      const pages: string[] = [];
      using _ = own(() => {
        const state = signal("");
        effect(() => {
          if (get(state) === "v1") set(id, 2);
        });
        effect(() => {
          const key = get(id);
          abortable(
            () => Promise.resolve(`v${key}`),
            (value) => {
              pages.push(value);
              set(state, value);
            },
            noop,
          );
        });
      });
      await turn();
      expect(pages).toStrictEqual(["v1", "v2"]);
    });
  });

  test("the landing that disposes the owner: the state stays, and other subscribers are told", async () => {
    expect.assertions(1);
    const m = answering(TaskStatus.Ready, ({ end }) => {
      end();
    });
    await turn();
    m.end();
    expect(m.late.at(-1)).toBe("ready:v1");
  });

  test("the landing that sets the task: what it set stays", async () => {
    expect.assertions(1);
    const m = answering(TaskStatus.Ready, ({ t }) => {
      set(t, { status: TaskStatus.Ready, value: "mine" });
    });
    await turn();
    m.end();
    expect(shown(m.t.r)).toBe("ready:mine");
  });

  test("the pending state that sets the task: the load lands over it", async () => {
    expect.assertions(1);
    const m = answering(TaskStatus.Pending, ({ t }) => {
      set(t, { status: TaskStatus.Pending, value: "mine" });
    });
    await turn();
    m.end();
    expect(shown(m.t.r)).toBe("ready:v1");
  });

  test("the pending state that writes the key: the newest key's load lands", async () => {
    expect.assertions(1);
    const id = signal(1);
    using t = own(() => {
      const r = task((): string | Promise<string> =>
        get(id) === 1 ? "v1" : Promise.resolve(`v${get(id)}`),
      );
      effect(() => {
        if (get(r).status === TaskStatus.Pending && id.v === 2) set(id, 3);
      });
      return r;
    });
    set(id, 2);
    await turn();
    expect(shown(t.r)).toBe("ready:v3");
  });

  test("the pending state that disposes the owner drops that load", async () => {
    expect.assertions(1);
    const id = signal(1);
    const t = own(() =>
      task((): string | Promise<string> => (get(id) === 1 ? "v1" : Promise.resolve("v2"))),
    );
    using _ = own(() => {
      effect(() => {
        if (get(t.r).status === TaskStatus.Pending) t.end();
      });
    });
    set(id, 2);
    await turn();
    expect(shown(t.r)).toBe("pending:v1");
  });

  test("the value alone that writes the key on the landing ends with the new key's", async () => {
    expect.assertions(1);
    const id = signal(1);
    const seen: unknown[] = [];
    using _ = own(() => {
      const t = task(() => Promise.resolve(get(id)));
      effect(() => {
        const { value } = get(t);
        seen.push(value);
        if (value === 1) set(id, 2);
      });
    });
    await turn();
    expect(seen.at(-1)).toBe(2);
  });

  test("an error that reloads: the reload lands", async () => {
    expect.assertions(1);
    let tries = 0;
    const load = reloadable(() =>
      ++tries === 1 ? Promise.reject(new Error("x")) : Promise.resolve("ok"),
    );
    using warn = spyOn(console, "warn").mockImplementation(noop);
    using t = own(() => {
      const r = task(load);
      effect(() => {
        if (get(r).status === TaskStatus.Error) load.reload();
      });
      return r;
    });
    await turn();
    expect(shown(t.r)).toBe("ready:ok");
  });
});

describe("abortable's signal", () => {
  /** An effect over `id` of an abortable load; its abortSignals, and what its abort listeners do. */
  const effectOf = (onAbort: (key: number) => void = noop, settle: () => unknown = never) => {
    const id = signal(1);
    const abortSignals: AbortSignal[] = [];
    const told: string[] = [];
    let runs = 0;
    const e = own(() => {
      effect(() => {
        const key = get(id);
        runs++;
        abortable(
          (abort) => {
            abortSignals.push(abort);
            abort.addEventListener("abort", () => {
              onAbort(key);
            });
            return settle();
          },
          (value) => told.push(`ok ${key} ${String(value)}`),
          (error) => told.push(`err ${key} ${String(error)}`),
        );
      });
    });
    return { id, abortSignals, told, runs: () => runs, e };
  };

  test("is a new one in each run, not aborted", () => {
    expect.assertions(1);
    const m = effectOf();
    set(m.id, 2);
    const is = [m.abortSignals[0] !== m.abortSignals[1], m.abortSignals[1].aborted];
    m.e.end();
    expect(is).toStrictEqual([true, false]);
  });

  test("is aborted once", () => {
    expect.assertions(1);
    let aborts = 0;
    const m = effectOf(() => {
      aborts++;
    });
    set(m.id, 2);
    m.e.end();
    expect(aborts).toBe(2);
  });

  test("a listener that writes the key: one more run, the newest key's", () => {
    expect.assertions(1);
    const m = effectOf((key) => {
      if (key === 1) set(m.id, 3);
    });
    set(m.id, 2);
    const runs = [m.runs(), m.id.v];
    m.e.end();
    expect(runs).toStrictEqual([2, 3]);
  });

  test("a listener that disposes the owner: nothing is started", () => {
    expect.assertions(1);
    const m = effectOf(() => {
      m.e.end();
    });
    set(m.id, 2);
    expect(m.runs()).toBe(1);
  });

  test("a listener that settles the load's promise: neither handler is told", async () => {
    expect.assertions(1);
    const { promise, resolve } = Promise.withResolvers<string>();
    const m = effectOf(
      () => {
        resolve("late");
      },
      () => promise,
    );
    m.e.end();
    await turn();
    expect([m.abortSignals[0].aborted, m.told]).toStrictEqual([true, []]);
  });

  test("a listener that starts another abortable: that one ends too", () => {
    expect.assertions(1);
    const inner: AbortSignal[] = [];
    const m = effectOf((key) => {
      if (key === 1) {
        abortable(
          (abort) => {
            inner.push(abort);
            return never();
          },
          noop,
          noop,
        );
      }
    });
    set(m.id, 2);
    m.e.end();
    expect(inner.map((s) => s.aborted)).toStrictEqual([true]);
  });

  // Accepted tradeoff: who holds the promise alone knows that it has settled
  test("a load that has settled, and has not landed, is aborted", () => {
    expect.assertions(1);
    const m = effectOf(noop, () => Promise.resolve("settled"));
    m.e.end();
    expect(m.abortSignals[0].aborted).toBe(true);
  });

  test("a load's own AbortError, in a run that goes on, is its error", async () => {
    expect.assertions(1);
    const m = effectOf(noop, () => Promise.reject(new DOMException("timeout", "TimeoutError")));
    await turn();
    m.e.end();
    expect(m.told).toStrictEqual(["err 1 TimeoutError: timeout"]);
  });

  test("a load that writes what it read is not superseded by its own write", async () => {
    expect.assertions(1);
    const id = signal(1);
    const told: unknown[] = [];
    using _ = own(() => {
      effect(() => {
        abortable(
          () => {
            const key = get(id);
            set(id, 2);
            return Promise.resolve(key);
          },
          (value) => told.push(value),
          noop,
        );
      });
    });
    await turn();
    expect(told).toStrictEqual([1]);
  });

  test("two loads in one call: the run's end aborts both", () => {
    expect.assertions(1);
    const seen: AbortSignal[] = [];
    const run = own(() => {
      abortable(
        (abort) => {
          const part = (): Promise<never> => {
            seen.push(abort);
            return never();
          };
          return Promise.all([part(), part()]);
        },
        noop,
        noop,
      );
    });
    run.end();
    expect(seen.map((s) => s.aborted)).toStrictEqual([true, true]);
  });

  test("of two in one call that fail together, one failure is told and none is unhandled", async () => {
    expect.assertions(1);
    const told: string[] = [];
    using _ = own(() => {
      abortable(
        () => Promise.all([Promise.reject(new Error("a")), Promise.reject(new Error("b"))]),
        noop,
        (error) => told.push(String(error)),
      );
    });
    await turn();
    expect(told).toStrictEqual(["Error: a"]);
  });

  // Regression: the outcome of a throw was told past the run's end, and the signal never aborted
  test("a load that throws, in a run that has ended when it would be told, tells nobody and is aborted", async () => {
    expect.assertions(1);
    const told: unknown[] = [];
    let captured!: AbortSignal;
    const run = own(() => {
      abortable(
        (abort) => {
          captured = abort;
          throw new Error("x");
        },
        noop,
        (error) => told.push(error),
      );
    });
    run.end();
    await turn();
    expect([told, captured.aborted]).toStrictEqual([[], true]);
  });

  test("several calls in one run are each told", async () => {
    expect.assertions(1);
    const id = signal(1);
    const told: number[] = [];
    using _ = own(() => {
      effect(() => {
        get(id);
        abortable(
          () => Promise.resolve(1),
          (value) => told.push(value),
          noop,
        );
        abortable(
          () => Promise.resolve(2),
          (value) => told.push(value),
          noop,
        );
      });
    });
    await turn();
    expect(told).toStrictEqual([1, 2]);
  });

  test("a handler that writes the key supersedes the other calls of its run", async () => {
    expect.assertions(1);
    const id = signal(1);
    const told: string[] = [];
    using _ = own(() => {
      effect(() => {
        const key = get(id);
        const load = (): Promise<number> => Promise.resolve(key);
        abortable(
          load,
          () => {
            told.push(`a${key}`);
            if (key === 1) set(id, 2);
          },
          noop,
        );
        abortable(load, () => told.push(`b${key}`), noop);
      });
    });
    await turn();
    expect(told).toStrictEqual(["a1", "a2", "b2"]);
  });

  test("a step after an await sees, in its signal, that the run is over", async () => {
    expect.assertions(1);
    const sent: string[] = [];
    let resumed = false;
    const step = Promise.withResolvers<undefined>();
    const run = own(() => {
      abortable(
        async (abort) => {
          await step.promise;
          resumed = true;
          if (!abort.aborted) sent.push("second request");
        },
        noop,
        noop,
      );
    });
    run.end();
    step.resolve(undefined);
    await turn();
    expect([resumed, sent]).toStrictEqual([true, []]);
  });
});

describe("list rows", () => {
  interface Item {
    readonly id: number;
    readonly text: string;
  }
  /** A list whose rows each have a scope with a task of their own, disposed when they are dropped. */
  const rows = () => {
    const parent = document.createElement("ul");
    const items = signal<readonly Item[]>([]);
    const scopes = new Map<ChildNode, Scope>();
    const loads: { id: number; abort: AbortSignal; resolve: (value: string) => void }[] = [];
    const made = own(() => {
      sub(
        items,
        list(
          parent,
          "id",
          (item: Item) => {
            const li = document.createElement("li");
            scopes.set(
              li,
              scope(() => {
                const t = task(() =>
                  abortable((abort) => {
                    const { promise, resolve } = Promise.withResolvers<string>();
                    loads.push({ id: item.id, abort, resolve });
                    return promise;
                  }),
                );
                effect(() => {
                  li.textContent = get(t).value ?? "…";
                });
              }),
            );
            return li;
          },
          undefined,
          (li) => {
            const sc = scopes.get(li);
            if (sc) dispose(sc);
          },
        ),
      );
    });
    return { parent, items, loads, made };
  };
  const item = (id: number): Item => ({ id, text: `item ${id}` });
  const texts = (parent: Element): (string | null)[] =>
    [...parent.children].map((li) => li.textContent);

  test("each row's load lands in its row", async () => {
    expect.assertions(1);
    const m = rows();
    set(m.items, [item(1), item(2)]);
    for (const load of m.loads) load.resolve(`v${load.id}`);
    await turn();
    m.made.end();
    expect(texts(m.parent)).toStrictEqual(["v1", "v2"]);
  });

  test("a moved row loads nothing again, and its load in flight lands", async () => {
    expect.assertions(1);
    const m = rows();
    const [a, b] = [item(1), item(2)];
    set(m.items, [a, b]);
    set(m.items, [b, a]);
    for (const load of m.loads) load.resolve(`v${load.id}`);
    await turn();
    m.made.end();
    expect([m.loads.length, texts(m.parent)]).toStrictEqual([2, ["v2", "v1"]]);
  });

  test("a dropped row's load is aborted, the others' are not", () => {
    expect.assertions(1);
    const m = rows();
    const [a, b] = [item(1), item(2)];
    set(m.items, [a, b]);
    set(m.items, [b]);
    const aborted = m.loads.map((load) => load.abort.aborted);
    m.made.end();
    expect(aborted).toStrictEqual([true, false]);
  });

  test("a row removed and put back loads again", () => {
    expect.assertions(1);
    const m = rows();
    set(m.items, [item(1)]);
    set(m.items, []);
    set(m.items, [item(1)]);
    m.made.end();
    expect(m.loads.map((load) => load.id)).toStrictEqual([1, 1]);
  });

  // Its fn read the item that create was given
  test("trap: a row that is updated with a new item loads nothing", () => {
    expect.assertions(1);
    const m = rows();
    set(m.items, [item(1)]);
    set(m.items, [{ id: 1, text: "changed" }]);
    m.made.end();
    expect(m.loads.length).toBe(1);
  });

  test("a row whose update writes a signal that fn reads loads again, and aborts the last load", () => {
    expect.assertions(1);
    const items = signal<readonly Item[]>([item(1)]);
    const inputs = new Map<ChildNode, ReturnType<typeof signal<string>>>();
    const loads: [string, AbortSignal][] = [];
    const made = own(() => {
      sub(
        items,
        list(
          document.createElement("ul"),
          "id",
          (it: Item) => {
            const li = document.createElement("li");
            const text = signal(it.text);
            inputs.set(li, text);
            scope(() => {
              task(() => {
                const key = get(text);
                return abortable((abort) => {
                  loads.push([key, abort]);
                  return never();
                });
              });
            });
            return li;
          },
          (li, it) => {
            const text = inputs.get(li);
            if (text) set(text, it.text);
          },
          noop,
        ),
      );
    });
    set(items, [{ id: 1, text: "changed" }]);
    const seen = loads.map(([key, abort]) => [key, abort.aborted]);
    made.end();
    expect(seen).toStrictEqual([
      ["item 1", true],
      ["changed", false],
    ]);
  });

  // Wire a list with `sub`: an effect's every run ends what its last one made, kept rows' scopes
  // too
  test("trap: wired with an effect, a write of the items ends every kept row's load", () => {
    expect.assertions(1);
    const items = signal<readonly Item[]>([item(1)]);
    const abortSignals: AbortSignal[] = [];
    using warn = spyOn(console, "warn").mockImplementation(noop);
    using _ = own(() => {
      const update = list(
        document.createElement("ul"),
        "id",
        (_item: Item) => {
          const li = document.createElement("li");
          scope(() => {
            abortable(
              (abort) => {
                abortSignals.push(abort);
                return never();
              },
              noop,
              noop,
            );
          });
          return li;
        },
        undefined,
        noop,
      );
      effect(() => {
        update(get(items));
      });
    });
    set(items, [...items.v, item(2)]);
    expect(abortSignals.map((s) => s.aborted)).toStrictEqual([true, false]);
  });

  // It belongs to the list's subscription: nothing ends it with its row
  test.serial.if(DEV)("a task made in create, in a list without drop, warns", () => {
    expect.assertions(1);
    using warn = spyOn(console, "warn").mockImplementation(noop);
    using _ = own(() => {
      sub(
        signal<readonly Item[]>([item(1)]),
        list(document.createElement("ul"), "id", (_item: Item) => {
          task(never);
          return document.createElement("li");
        }),
      );
    });
    expect(warn.mock.calls.length).toBeGreaterThan(0);
  });
});

describe("misuse that a production build does not see", () => {
  // Development builds throw for each
  test.if(!DEV)(
    "trap: a task made in a computed is one more at each evaluation, and none ends",
    () => {
      expect.assertions(1);
      const [id, tick] = [signal(1), signal(0)];
      let runs = 0;
      const c = computed(() => {
        get(id);
        untracked(() =>
          task(() => {
            get(tick);
            runs++;
          }),
        );
      });
      get(c);
      set(id, 2);
      get(c);
      runs = 0;
      set(tick, 1);
      dispose(c);
      expect(runs).toBe(2);
    },
  );

  // In a process of its own, which is killed
  test("trap: a dispose of the returned signal, with a subscriber, never returns", () => {
    expect.assertions(1);
    const { stdout } = Bun.spawnSync(
      [
        process.execPath,
        "-e",
        `import { task } from "./src/composables/task.ts";
import { dispose, effect, get, scope } from "./src/signal.ts";
scope(() => { const t = task(() => 1); effect(() => { get(t); }); process.stdout.write("disposing "); dispose(t); process.stdout.write("returned"); });`,
      ],
      {
        cwd: `${import.meta.dir}/../..`,
        // oxlint-disable-next-line node/no-process-env
        env: { ...process.env, NODE_ENV: "production" },
        timeout: 1000,
        killSignal: "SIGKILL",
      },
    );
    expect(stdout.toString()).toBe("disposing ");
  });
});

describe("a lease's generation", () => {
  test("a task made in it ends with the last release", async () => {
    expect.assertions(1);
    const abortSignals: AbortSignal[] = [];
    using app = own(noop);
    const acquire = leaseScope(app.sc, () => {
      task(() =>
        abortable((abort) => {
          abortSignals.push(abort);
          return never();
        }),
      );
    });
    const [a, b] = [acquire(), acquire()];
    a();
    const held = abortSignals[0].aborted;
    b();
    await turn();
    expect([held, abortSignals[0].aborted]).toStrictEqual([false, true]);
  });
});

describe("what is kept", () => {
  /** How many of 200 things that `make` gives are reachable after a collection. */
  const kept = async (make: () => object): Promise<number> => {
    const refs: WeakRef<object>[] = [];
    for (let i = 0; i < 200; i++) refs.push(new WeakRef(make()));
    await turn();
    Bun.gc(true);
    await turn();
    Bun.gc(true);
    return refs.filter((ref) => ref.deref() !== undefined).length;
  };
  // 200 and a bound: a single object's collection is not certain. Loads are held, as a network does
  const held: unknown[] = [];
  const hang = (): Promise<never> => {
    const p = never();
    held.push(p);
    return p;
  };

  test("a landed abortable, in an owner that lives on, keeps nothing it loaded", async () => {
    expect.assertions(1);
    using parent = own(noop);
    let loads = 0;
    const n = await kept(() => {
      const value = {};
      within(parent.sc, () => {
        abortable(
          () => {
            loads++;
            return Promise.resolve(value);
          },
          noop,
          noop,
        );
      });
      return value;
    });
    expect([loads, n < 20]).toStrictEqual([200, true]);
  });

  test("a landed abortable keeps its handlers no longer", async () => {
    expect.assertions(1);
    using parent = own(noop);
    let told = 0;
    const n = await kept(() => {
      const captured = {};
      within(parent.sc, () => {
        abortable(
          () => Promise.resolve(1),
          () => {
            told++;
            noop.call(captured);
          },
          noop,
        );
      });
      return captured;
    });
    expect([told, n < 20]).toStrictEqual([200, true]);
  });

  test("an ended abortable whose aborted signal is held keeps no handler", async () => {
    expect.assertions(1);
    const abortSignals: AbortSignal[] = [];
    const n = await kept(() => {
      const captured = {};
      const run = own(() => {
        abortable(
          (abort) => {
            abortSignals.push(abort);
            return hang();
          },
          () => {
            noop.call(captured);
          },
          noop,
        );
      });
      run.end();
      return captured;
    });
    expect([abortSignals.length, n < 20]).toStrictEqual([200, true]);
  });

  // The reason that nothing in abortable's closures may name load, ok, err, or the promise
  test("an ended abortable whose load hangs keeps nothing its load captured", async () => {
    expect.assertions(1);
    let loads = 0;
    const n = await kept(() => {
      const captured = {};
      const run = own(() => {
        abortable(
          () => {
            loads++;
            noop.call(captured);
            return hang();
          },
          noop,
          noop,
        );
      });
      run.end();
      return captured;
    });
    expect([loads, n < 20]).toStrictEqual([200, true]);
  });

  // The weak references are made in fn: an array of the values, dropped later, may still be found
  // by the collector's scan of the stack, and would keep them all
  test("a task keeps nothing that its superseded loads gave", async () => {
    expect.assertions(1);
    const id = signal(0);
    const refs: WeakRef<object>[] = [];
    const t = own(() =>
      task(() => {
        get(id);
        const value = {};
        refs.push(new WeakRef(value));
        return Promise.resolve(value);
      }),
    );
    for (let i = 1; i < 200; i++) set(id, i);
    await turn();
    Bun.gc(true);
    await turn();
    Bun.gc(true);
    const n = refs.filter((ref) => ref.deref() !== undefined).length;
    t.end();
    expect([refs.length, n < 20]).toStrictEqual([200, true]);
  });
});
