// What task, abortable, and reloadable promise together (their headers, and README "Async data"):
// the rules that one module's own tests do not pin, the development checks, and an app's build.
//
// A test named "trap: …" pins documented behaviour that an app must avoid, and "Accepted" marks a
// tradeoff: a change that makes one fail may be an improvement, and then the documentation changes
// with it. Run in both modes: `bun test` and `NODE_ENV=production bun test`.

// Loads are settled by hand, and what is made in a scope is read after it:
// oxlint-disable promise/prefer-await-to-then promise/prefer-catch no-await-in-loop
// Handlers push; a const is kept for its type; loads are told apart by number:
// oxlint-disable typescript/strict-void-return oxclippy/let-and-return no-unused-vars
// oxlint-disable unicorn/no-useless-undefined

import { describe, expect, spyOn, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { abortable } from "../../src/composables/abortable.ts";
import { reloadable } from "../../src/composables/reloadable.ts";
import { type Idle, IDLE, type Task, task, TaskStatus } from "../../src/composables/task.ts";
import { list } from "../../src/reconcile.ts";
import {
  batch,
  computed,
  defer,
  dispose,
  effect,
  get,
  owner,
  scheduledEffect,
  type Scope,
  scope,
  set,
  type Signal,
  signal,
  sub,
  within,
} from "../../src/signal.ts";
import { loader, never, noop, own, turn } from "../fixtures/async.ts";

// oxlint-disable-next-line node/no-process-env
const DEV = process.env.NODE_ENV !== "production";

/** What `console.warn` was told while `fn` ran. */
const warned = (fn: () => void): unknown[] => {
  using warn = spyOn(console, "warn").mockImplementation(noop);
  fn();
  return warn.mock.calls.flat() as unknown[];
};

/** How many of 200 objects that `make` gave are reachable after a collection. */
const kept = async (make: () => object): Promise<number> => {
  const refs: WeakRef<object>[] = [];
  for (let i = 0; i < 200; i++) refs.push(new WeakRef(make()));
  // A WeakRef keeps its object until the job that made it ends
  await turn();
  Bun.gc(true);
  await turn();
  Bun.gc(true);
  return refs.filter((ref) => ref.deref() !== undefined).length;
};

describe("task", () => {
  describe("supersession in one turn", () => {
    // The end comes between the promise's settling and its landing
    test.each(["resolve", "reject"] as const)(
      "a load that settled (%s), and has not landed, is superseded",
      async (how) => {
        expect.assertions(1);
        const loads = [Promise.withResolvers<string>(), Promise.withResolvers<string>()] as const;
        const id = signal<0 | 1>(0);
        using t = own(() => task(() => loads[get(id)].promise));
        loads[0][how]("old");
        set(id, 1);
        await turn();
        expect(t.r.v).toStrictEqual({ status: TaskStatus.Pending, value: undefined });
      },
    );

    test.each(["resolve", "reject"] as const)(
      "a load that settled (%s), and has not landed, is dropped by the disposal",
      async (how) => {
        expect.assertions(1);
        const load = Promise.withResolvers<string>();
        const t = own(() => task(() => load.promise));
        load[how]("late");
        t.end();
        await turn();
        expect(t.r.v).toStrictEqual({ status: TaskStatus.Pending, value: undefined });
      },
    );

    test("two runs that share one promise land it once", async () => {
      expect.assertions(1);
      const load = Promise.resolve("shared");
      const tick = signal(0);
      const seen: TaskStatus[] = [];
      using _ = own(() => {
        const t = task(() => {
          get(tick);
          return load;
        });
        effect(() => {
          seen.push(get(t).status);
        });
      });
      set(tick, 1);
      await turn();
      expect(seen).toStrictEqual([TaskStatus.Pending, TaskStatus.Ready]);
    });

    test("a subscriber to the first task ends the second task's run when their shared promise lands", async () => {
      expect.assertions(1);
      const load = Promise.resolve("shared");
      const on = signal(true);
      using t = own(() => {
        const first = task(() => load);
        effect(() => {
          if (get(first).status === TaskStatus.Ready) set(on, false);
        });
        return task(() => (get(on) ? load : never()));
      });
      await turn();
      expect([on.v, t.r.v]).toStrictEqual([
        false,
        { status: TaskStatus.Pending, value: undefined },
      ]);
    });
  });

  describe("errors", () => {
    test("a rejection with undefined is the error state", async () => {
      expect.assertions(1);
      using t = own(() => {
        const { promise, reject } = Promise.withResolvers<string>();
        reject();
        return task(() => promise);
      });
      await turn();
      expect(t.r.v.status).toBe(TaskStatus.Error);
    });

    test("the next load's pending state has no error", () => {
      expect.assertions(1);
      const id = signal(1);
      using t = own(() =>
        task<string>(() => {
          if (get(id) === 1) throw new Error("x");
          return never();
        }),
      );
      set(id, 2);
      expect(t.r.v).toStrictEqual({ status: TaskStatus.Pending, value: undefined });
    });

    // Not the task's: the write that ran it again gets it
    test("a subscriber's throw while a plain value lands reaches the write", () => {
      expect.assertions(2);
      const id = signal(1);
      using t = own(() => {
        const r = task(() => get(id));
        effect(() => {
          if (get(r).value === 2) throw new Error("reader");
        });
        return r;
      });
      expect(() => {
        set(id, 2);
      }).toThrow("reader");
      expect(t.r.v).toStrictEqual({ status: TaskStatus.Ready, value: 2 });
    });
  });

  describe("subscribers", () => {
    test("a subscriber of the value through a computed does not run while a refresh is pending", async () => {
      expect.assertions(1);
      const told: unknown[] = [];
      const load = reloadable(() => Promise.resolve("same"));
      using _ = own(() => {
        const t = task(load);
        const value = computed(() => get(t).value);
        effect(() => {
          told.push(get(value));
        });
      });
      await turn();
      load.reload();
      await turn();
      expect(told).toStrictEqual([undefined, "same"]);
    });

    test("the records of one task are none of another's", async () => {
      expect.assertions(1);
      using t = own(() => [task(() => Promise.resolve(1)), task(never)] as const);
      await turn();
      expect(t.r.map(({ v }) => v)).toStrictEqual([
        { status: TaskStatus.Ready, value: 1 },
        { status: TaskStatus.Pending, value: undefined },
      ]);
    });

    test("a burst of plain values runs a subscriber each time, and in a batch once", () => {
      expect.assertions(1);
      const id = signal(0);
      let runs = 0;
      using _ = own(() => {
        const t = task(() => get(id));
        effect(() => {
          get(t);
          runs++;
        });
      });
      set(id, 1);
      set(id, 2);
      const apart = runs;
      batch(() => {
        set(id, 3);
        set(id, 4);
      });
      expect([apart, runs]).toStrictEqual([3, 4]);
    });

    // Trap: an effect that makes a task and reads it runs again on every landing
    test("trap: an effect that reads the task it makes makes a new one when it lands", async () => {
      expect.assertions(1);
      let made = 0;
      using _ = own(() => {
        effect(() => {
          made++;
          const t = task(() => (made < 4 ? Promise.resolve(made) : never()));
          get(t);
        });
      });
      for (let i = 0; i < 6; i++) await turn();
      expect(made).toBe(4);
    });

    // Development builds warn; the first run cannot read it, so a second one does
    test.serial(
      "trap: an fn that reads its task with get loads again on every landing",
      async () => {
        expect.assertions(1);
        using warn = spyOn(console, "warn").mockImplementation(noop);
        const tick = signal(0);
        let loads = 0;
        using _ = own(() => {
          const r: Task<number> = task(() => {
            loads++;
            if (get(tick) === 1) get(r);
            return loads < 5 ? Promise.resolve(loads) : never();
          });
        });
        await turn();
        set(tick, 1);
        await turn();
        expect(loads).toBe(5);
      },
    );

    test("an fn that reads its task with .v is not run again by a landing", async () => {
      expect.assertions(1);
      let loads = 0;
      const tick = signal(0);
      using t = own((): Task<number> => {
        const r: Task<number> = task(() => {
          loads++;
          return Promise.resolve(get(tick) === 0 ? 0 : (r.v.value ?? 0) + 1);
        });
        return r;
      });
      await turn();
      set(tick, 1);
      await turn();
      expect([loads, t.r.v.value]).toStrictEqual([2, 1]);
    });

    test("trap: an fn that reads its task on its first run is in the error state", () => {
      expect.assertions(1);
      using t = own((): Task<number> => {
        const r: Task<number> = task(() => r.v.value ?? 1);
        return r;
      });
      expect(t.r.v.status).toBe(TaskStatus.Error);
    });
  });

  describe("keys", () => {
    // Trap: the header says to compare a key that the value carries
    test("trap: a subscriber made before the task sees the next key with the last record", async () => {
      expect.assertions(1);
      const id = signal(1);
      const seen: string[] = [];
      using _ = own(() => {
        const at = signal<Task<string> | undefined>(undefined);
        effect(() => {
          const t = get(at);
          const key = get(id);
          if (t) seen.push(`${key}:${get(t).status === TaskStatus.Ready ? "ready" : "other"}`);
        });
        set(
          at,
          task(() => Promise.resolve(`v${get(id)}`)),
        );
      });
      await turn();
      seen.length = 0;
      set(id, 2);
      expect(seen[0]).toBe("2:ready");
    });

    // The README's scope per key
    const panes = (
      id: ReturnType<typeof signal<number>>,
      make: (key: number) => void,
    ): Disposable =>
      own(() => {
        let pane: Scope | undefined;
        sub(id, (key) => {
          if (pane) dispose(pane);
          pane = scope(() => {
            make(key);
          });
        });
        defer(() => {
          if (pane) dispose(pane);
        });
      });

    test("a scope per key: the next key's task never has the last one's value", async () => {
      expect.assertions(1);
      const id = signal(1);
      const seen: unknown[] = [];
      using _ = panes(id, (key) => {
        const t = task(() => (key === 1 ? Promise.resolve("one") : never()));
        effect(() => {
          seen.push(`${key}:${String(get(t).value)}`);
        });
      });
      await turn();
      set(id, 2);
      expect(seen).toStrictEqual(["1:undefined", "1:one", "2:undefined"]);
    });

    test("a scope per key: the last key's load is aborted", () => {
      expect.assertions(1);
      const id = signal(1);
      const { calls, load } = loader<number, string>();
      using _ = panes(id, (key) => {
        task(() => abortable((abort) => load(key, abort)));
      });
      set(id, 2);
      expect(calls.map((call) => call.abort?.aborted)).toStrictEqual([true, false]);
    });

    test("a scope per key: a key that the pane writes as it is made is followed", () => {
      expect.assertions(1);
      const id = signal(0);
      const made: number[] = [];
      using _ = panes(id, (key) => {
        made.push(key);
        if (key === 1) set(id, 2);
      });
      set(id, 1);
      expect(made).toStrictEqual([0, 1, 2]);
    });

    // Why it is a subscription
    test("trap: with an effect in the subscription's place, that key is missed", () => {
      expect.assertions(1);
      const id = signal(0);
      const made: number[] = [];
      using _ = own(() => {
        effect(() => {
          const key = get(id);
          made.push(key);
          if (key === 1) set(id, 2);
        });
      });
      set(id, 1);
      expect(made).toStrictEqual([0, 1]);
    });
  });

  describe("chains", () => {
    /** The posts of the user `name`: `gate` gives the user's id, or undefined to wait. */
    const chain = (
      gate: (
        u: { status: TaskStatus; value: { id: number; name: string } | undefined },
        name: string,
      ) => number | undefined,
    ) => {
      const name = signal("ada");
      const users = loader<string, { id: number; name: string }>();
      const posts = loader<number, string>();
      const made = own(() => {
        const user = task(() => users.load(get(name)));
        const userId = computed(() => gate(get(user), get(name)));
        return task(() => {
          const id = get(userId);
          return id === undefined ? IDLE : posts.load(id);
        });
      });
      return { name, users, posts, made, t: made.r };
    };
    /** Loads ada and her posts, then switches to grace, whose load stays pending. */
    const switched = async (c: ReturnType<typeof chain>): Promise<void> => {
      await c.users.calls[0].resolve({ id: 1, name: "ada" });
      await c.posts.calls[0].resolve("ada's");
      set(c.name, "grace");
    };

    test("with IDLE until the value carries the key, the last key's posts go at once", async () => {
      expect.assertions(1);
      const c = chain((u, name) => (u.value?.name === name ? u.value.id : undefined));
      await switched(c);
      const { v } = c.t;
      c.made.end();
      expect(v).toStrictEqual({ status: TaskStatus.Idle, value: undefined });
    });

    test("trap: with a gate on the value alone, the last user's posts stay, ready", async () => {
      expect.assertions(1);
      const c = chain((u) => u.value?.id);
      await switched(c);
      const { v } = c.t;
      c.made.end();
      expect(v).toStrictEqual({ status: TaskStatus.Ready, value: "ada's" });
    });

    test("trap: with a gate on the status, a refresh of the user loads the posts again", async () => {
      expect.assertions(1);
      const c = chain((u) => (u.status === TaskStatus.Ready ? u.value?.id : undefined));
      await c.users.calls[0].resolve({ id: 1, name: "ada" });
      set(c.name, "ada ");
      await c.users.calls[1].resolve({ id: 1, name: "ada " });
      const loads = c.posts.calls.length;
      c.made.end();
      expect(loads).toBe(2);
    });
  });

  describe("its owner", () => {
    // A leak and a stale view: a subscription keeps what its calls make
    test("trap: made in a subscription's callback, it outlives the call that made it", () => {
      expect.assertions(1);
      const id = signal(1);
      const tick = signal(0);
      let loads = 0;
      using _ = own(() => {
        sub(id, () => {
          task(() => {
            get(tick);
            loads++;
          });
        });
      });
      set(id, 2);
      loads = 0;
      set(tick, 1);
      expect(loads).toBe(2);
    });

    test("made in an effect, it ends when the effect runs again", () => {
      expect.assertions(1);
      const id = signal(0);
      const tick = signal(0);
      let loads = 0;
      using _ = own(() => {
        effect(() => {
          get(id);
          task(() => {
            get(tick);
            loads++;
          });
        });
      });
      set(id, 1);
      loads = 0;
      set(tick, 1);
      expect(loads).toBe(1);
    });

    test("made within a scope, from an event, it ends with the scope", () => {
      expect.assertions(1);
      const tick = signal(0);
      let loads = 0;
      const parent = own(noop);
      within(parent.sc, () => {
        task(() => {
          get(tick);
          loads++;
        });
      });
      parent.end();
      set(tick, 1);
      expect(loads).toBe(1);
    });

    test.if(DEV)("a dispose of the returned signal throws", () => {
      expect.assertions(1);
      using t = own(() => task(never));
      expect(() => {
        dispose(t.r as never);
      }).toThrow("stage1: ");
    });

    test.if(DEV)("a task made in a computed throws", () => {
      expect.assertions(1);
      const c = computed(() => task(never));
      expect(() => {
        get(c);
      }).toThrow("stage1: ");
    });

    test.serial.if(DEV)("a defer after an await in fn warns", async () => {
      expect.assertions(1);
      using warn = spyOn(console, "warn").mockImplementation(noop);
      using _ = own(() => {
        task(async () => {
          await Promise.resolve();
          defer(noop);
        });
      });
      await turn();
      expect(warn).toHaveBeenCalledTimes(1);
    });

    test("a thenable's then is called with no owner", async () => {
      expect.assertions(1);
      let at: unknown = "not called";
      using _ = own(() => {
        task(() => ({
          // oxlint-disable-next-line unicorn/no-thenable -- a thenable is the input
          then: (): never => {
            at = owner();
            return undefined as never;
          },
        }));
      });
      await turn();
      expect(at).toBeUndefined();
    });
  });

  describe("writes", () => {
    test("an fn's write of what it read does not run it again, and a write back does nothing", () => {
      expect.assertions(1);
      const id = signal(1);
      let runs = 0;
      using warn = spyOn(console, "warn").mockImplementation(noop);
      using _ = own(() => {
        task(() => {
          runs++;
          if (get(id) === 1) set(id, 2);
          return never();
        });
      });
      set(id, 1);
      expect(runs).toBe(1);
    });

    test("a local set with nothing in flight stays until the next run", () => {
      expect.assertions(1);
      const id = signal(1);
      using t = own(() => task(() => get(id)));
      set(t.r, { status: TaskStatus.Ready, value: 10 });
      const local = t.r.v.value;
      set(id, 2);
      expect([local, t.r.v.value]).toStrictEqual([10, 2]);
    });

    // Ask the abort's signal before such a write
    test("trap: a progress write of a run that is over is a write over the newer run's state", async () => {
      expect.assertions(1);
      const id = signal(1);
      const step = Promise.withResolvers<undefined>();
      using t = own((): Task<string> => {
        const r: Task<string> = task<string>(async () => {
          const key = get(id);
          if (key === 2) return "two";
          await step.promise;
          set(r, { status: TaskStatus.Pending, value: "one, halfway" });
          return "one";
        });
        return r;
      });
      set(id, 2);
      await turn();
      step.resolve(undefined);
      await turn();
      expect(t.r.v.value).toBe("one, halfway");
    });
  });

  describe("what is kept", () => {
    // A bound, not 0: a conservative stack scan can keep a few
    test("tasks disposed while idle can be collected", async () => {
      expect.assertions(1);
      const n = await kept(() => {
        const t = own(() => task(() => IDLE));
        t.end();
        return t.r;
      });
      expect(n).toBeLessThan(20);
    });

    // The header's way to wait with the last value
    test("tasks disposed while they wait on a promise of their run's can be collected", async () => {
      expect.assertions(1);
      const n = await kept(() => {
        const t = own(() => task(never));
        t.end();
        return t.r;
      });
      expect(n).toBeLessThan(20);
    });

    test("tasks disposed while they wait on one shared promise can be collected", async () => {
      expect.assertions(1);
      const shared = never();
      const n = await kept(() => {
        const t = own(() => task(() => shared));
        t.end();
        return t.r;
      });
      shared.then(noop, noop);
      expect(n).toBeLessThan(20);
    });

    test("a disposed task's fallback can be collected while its promise stays held", async () => {
      expect.assertions(1);
      const shared = never();
      const n = await kept(() => {
        const value = {};
        const t = own(() => task(() => shared, value));
        t.end();
        return value;
      });
      shared.then(noop, noop);
      expect(n).toBeLessThan(20);
    });

    test("a disposed task's loader captures can be collected while its promise stays held", async () => {
      expect.assertions(1);
      const shared = never();
      const n = await kept(() => {
        const value = {};
        const source = signal(value);
        const t = own(() =>
          task(() => {
            get(source);
            return shared;
          }),
        );
        t.end();
        return value;
      });
      shared.then(noop, noop);
      expect(n).toBeLessThan(20);
    });

    // Guards the collection independently of task's retention strategy.
    test("objects still held directly stay reachable", async () => {
      expect.assertions(1);
      const held: object[] = [];
      const n = await kept(() => {
        const value = {};
        held.push(value);
        return value;
      });
      expect(n).toBe(held.length);
    });
  });

  // A const enum: consumers' builds have the numbers inlined, so a change breaks what they built;
  // and task tells Pending by its being zero
  test("TaskStatus's numbers", () => {
    expect.assertions(1);
    expect(
      [TaskStatus.Pending, TaskStatus.Ready, TaskStatus.Idle, TaskStatus.Error].map(Number),
    ).toStrictEqual([0, 1, 2, 3]);
  });

  describe("development checks", () => {
    // Accepted: the check knows the run's own owner alone
    test.serial.if(DEV)("an abortable without handlers in a scope of a task's run warns", () => {
      expect.assertions(1);
      const said = warned(() => {
        using _ = own(() =>
          task(() => {
            scope(() => {
              noop.call(abortable(never));
            });
          }),
        );
      });
      expect(said).toHaveLength(1);
    });

    test.serial.if(DEV)(
      "a plain value after a local set over a load in flight does not warn",
      () => {
        expect.assertions(1);
        const id = signal(1);
        expect(
          warned(() => {
            using t = own(() =>
              task((): number | Promise<number> => (get(id) === 1 ? never() : 2)),
            );
            set(t.r, { status: TaskStatus.Ready, value: 10 });
            set(id, 2);
          }),
        ).toStrictEqual([]);
      },
    );

    /**
     * How often a ring warns: `count` tasks, with each task's subscriber running the next one on
     * landing.
     */
    const ring = async (count: number): Promise<number> => {
      using warn = spyOn(console, "warn").mockImplementation(noop);
      const ticks = Array.from({ length: count }, () => signal(0));
      let left = count + 1;
      const join = (tick: Signal<number>, next: Signal<number>): void => {
        const t = task(() => (get(tick) === 0 ? never() : Promise.resolve(get(tick))));
        effect(() => {
          if (get(t).status === TaskStatus.Ready && left-- > 0) set(next, next.v + 1);
        });
      };
      using _ = own(() => {
        for (const [at, tick] of ticks.entries()) join(tick, ticks[(at + 1) % count]);
      });
      set(ticks[0], 1);
      for (let k = 0; k < count * 2; k++) await turn();
      return warn.mock.calls.length;
    };

    test.serial.if(DEV).each([2, 11])(
      "a ring of %i tasks, each run by the last's landing, warns",
      async (n) => {
        expect.assertions(1);
        expect(await ring(n)).toBeGreaterThan(0);
      },
    );

    // Accepted: the walk is bounded
    test.serial.if(DEV)("a ring of 12 does not", async () => {
      expect.assertions(1);
      expect(await ring(12)).toBe(0);
    });

    test.serial.if(DEV)("a fn that writes what it read through a computed does not warn", () => {
      expect.assertions(1);
      const id = signal(" a");
      const said = warned(() => {
        using _ = own(() => {
          const trimmed = computed(() => get(id).length);
          task(() => {
            if (get(trimmed) === 2) set(id, "a");
            return 1;
          });
        });
      });
      expect(said).toStrictEqual([]);
    });

    test.serial.if(DEV)("a load that lands over progress it wrote does not warn", async () => {
      expect.assertions(1);
      using warn = spyOn(console, "warn").mockImplementation(noop);
      using t = own((): Task<string> => {
        const r: Task<string> = task<string>(async () => {
          await Promise.resolve();
          set(r, { status: TaskStatus.Pending, value: "half" });
          return "all";
        });
        return r;
      });
      await turn();
      expect([t.r.v.value, warn.mock.calls.length]).toStrictEqual(["all", 0]);
    });

    test.serial.if(DEV)("a call in a list's create warns", () => {
      expect.assertions(1);
      const said = warned(() => {
        using _ = own(() => {
          sub(
            signal<readonly { id: number }[]>([{ id: 1 }]),
            list(
              document.createElement("ul"),
              "id",
              (_item: { id: number }) => {
                abortable(never, noop, noop);
                return document.createElement("li");
              },
              undefined,
              noop,
            ),
          );
        });
      });
      expect(said).toStrictEqual([
        "stage1: abortable under an owner from sub; its next callback does not end this load (dispose a scope per call, or use effect)",
      ]);
    });

    // Not seen by the landing check; about a million runs
    test.serial.if(DEV)("an endless loop of plain values throws at the core's bound", () => {
      expect.assertions(1);
      using warn = spyOn(console, "warn").mockImplementation(noop);
      const id = signal(0);
      using _ = own(() => {
        const t = task(() => get(id));
        effect(() => {
          const { value } = get(t);
          if (value !== undefined && value > 0) set(id, value + 1);
        });
      });
      expect(() => {
        set(id, 1);
      }).toThrow("stage1: cycle");
    });

    /** How often an effect that makes a task and reads it is warned of, over `count` tasks. */
    const generations = async (count: number): Promise<number> => {
      using warn = spyOn(console, "warn").mockImplementation(noop);
      let made = 0;
      using _ = own(() => {
        effect(() => {
          made++;
          get(task(() => (made < count ? Promise.resolve(made) : never())));
        });
      });
      for (let i = 0; i < count; i++) await turn();
      return warn.mock.calls.length;
    };

    test.serial.if(DEV)("10 tasks made in landings in a row warn", async () => {
      expect.assertions(1);
      expect(await generations(11)).toBe(1);
    });

    test.serial.if(DEV)("9 tasks made in landings in a row do not warn", async () => {
      expect.assertions(1);
      expect(await generations(10)).toBe(0);
    });

    // A bound on the walk: two tasks that reload each other are a ring that a third is not part of
    test.serial.if(DEV)(
      "a task run by a landing of two that reload each other is run",
      async () => {
        expect.assertions(1);
        using warn = spyOn(console, "warn").mockImplementation(noop);
        const ticks = [signal(0), signal(0), signal(0)] as const;
        let runs = 0;
        using _ = own(() => {
          for (const at of [0, 1] as const) {
            const t = task(() => (get(ticks[at]) < 4 ? Promise.resolve(get(ticks[at])) : never()));
            const other = ticks[at === 0 ? 1 : 0];
            effect(() => {
              if (get(t).status === TaskStatus.Ready) set(other, other.v + 1);
            });
          }
          const outside = task(() => {
            get(ticks[2]);
            runs++;
          });
          effect(() => {
            get(outside);
          });
          effect(() => {
            set(ticks[2], get(ticks[0]));
          });
        });
        for (let i = 0; i < 8; i++) await turn();
        expect(runs).toBeGreaterThan(2);
      },
    );
  });

  // As the core: what is loaded by promises alone needs one
  test.serial.each(["a plain value", "IDLE", "a throw"] as const)(
    "%s needs no global Promise",
    (what) => {
      expect.assertions(1);
      const { Promise: native } = globalThis;
      let t!: ReturnType<typeof own<Task<string>>>;
      Reflect.deleteProperty(globalThis, "Promise");
      try {
        t = own(() =>
          task((): string | Idle => {
            if (what === "a throw") throw new Error("x");
            return what === "IDLE" ? IDLE : "value";
          }),
        );
      } finally {
        globalThis.Promise = native;
      }
      t.end();
      const expected = {
        "a plain value": TaskStatus.Ready,
        IDLE: TaskStatus.Idle,
        "a throw": TaskStatus.Error,
      };
      expect(t.r.v.status).toBe(expected[what]);
    },
  );

  // `task` runs where AbortController does not exist
  test.serial("needs no AbortController", async () => {
    expect.assertions(1);
    const { AbortController: native } = globalThis;
    Reflect.deleteProperty(globalThis, "AbortController");
    try {
      using t = own(() => task(() => Promise.resolve("loaded")));
      await turn();
      expect(t.r.v.value).toBe("loaded");
    } finally {
      globalThis.AbortController = native;
    }
  });
});

describe("abortable", () => {
  test("the last load is aborted before the next one is called", () => {
    expect.assertions(1);
    const id = signal(1);
    const log: string[] = [];
    using _ = own(() => {
      effect(() => {
        const key = get(id);
        abortable(
          (abort) => {
            log.push(`load ${key}`);
            abort.addEventListener("abort", () => log.push(`abort ${key}`));
            return never();
          },
          noop,
          noop,
        );
      });
    });
    set(id, 2);
    expect(log).toStrictEqual(["load 1", "abort 1", "load 2"]);
  });

  test("two calls in one run are both aborted at its end", () => {
    expect.assertions(1);
    const abortSignals: AbortSignal[] = [];
    const run = own(() => {
      for (let i = 0; i < 2; i++) {
        abortable(
          (abort) => {
            abortSignals.push(abort);
            return never();
          },
          noop,
          noop,
        );
      }
    });
    run.end();
    expect(abortSignals.map((s) => s.aborted)).toStrictEqual([true, true]);
  });

  test("its handlers are called with no owner", async () => {
    expect.assertions(1);
    const owners: unknown[] = [];
    using _ = own(() => {
      const told = (): void => {
        owners.push(owner());
      };
      abortable(() => Promise.resolve(1), told, noop);
      abortable(() => Promise.reject(new Error("x")), noop, told);
    });
    await turn();
    expect(owners).toStrictEqual([undefined, undefined]);
  });

  test("in a scheduledEffect, a load is aborted when the next run starts, not at the write", () => {
    expect.assertions(1);
    const id = signal(1);
    const waiting: (() => void)[] = [];
    const abortSignals: AbortSignal[] = [];
    using _ = own(() => {
      scheduledEffect(
        () => {
          get(id);
          abortable(
            (abort) => {
              abortSignals.push(abort);
              return never();
            },
            noop,
            noop,
          );
        },
        (run) => waiting.push(run),
      );
    });
    set(id, 2);
    const atWrite = abortSignals[0].aborted;
    waiting[0]();
    expect([atWrite, abortSignals[0].aborted]).toStrictEqual([false, true]);
  });

  // Regression: its run carries the flags that a subscription has, between runs
  test.serial.if(DEV)("a call in a scheduledEffect does not warn", () => {
    expect.assertions(1);
    expect(
      warned(() => {
        using _ = own(() => {
          scheduledEffect(() => {
            abortable(never, noop, noop);
          });
        });
      }),
    ).toStrictEqual([]);
  });

  test("from an event, within a scope, the scope's end aborts it", () => {
    expect.assertions(1);
    let captured!: AbortSignal;
    const parent = own(noop);
    within(parent.sc, () => {
      abortable(
        (abort) => {
          captured = abort;
          return never();
        },
        noop,
        noop,
      );
    });
    parent.end();
    expect(captured.aborted).toBe(true);
  });

  // examples/sign-up/latest.ts is for that
  test("trap: from events, within one scope, calls do not end each other", async () => {
    expect.assertions(1);
    const told: number[] = [];
    const loads = [Promise.withResolvers<number>(), Promise.withResolvers<number>()];
    using parent = own(noop);
    for (const { promise } of loads) {
      within(parent.sc, () => {
        abortable(
          () => promise,
          (value) => told.push(value),
          noop,
        );
      });
    }
    loads[1].resolve(2);
    await turn();
    loads[0].resolve(1);
    await turn();
    expect(told).toStrictEqual([2, 1]);
  });

  test("within a scope that has ended, load is not called", () => {
    expect.assertions(1);
    let called = false;
    const parent = own(noop);
    parent.end();
    within(parent.sc, () => {
      abortable(
        () => {
          called = true;
        },
        noop,
        noop,
      );
    });
    expect(called).toBe(false);
  });

  test("called after its run has disposed the owner, no handler is told", async () => {
    expect.assertions(1);
    const go = signal(false);
    const told: unknown[] = [];
    let loads = 0;
    const run = own(() => {
      effect(() => {
        if (get(go)) {
          run.end();
          abortable(
            () => {
              loads++;
              return Promise.resolve("late");
            },
            (value) => told.push(value),
            noop,
          );
        }
      });
    });
    set(go, true);
    await turn();
    expect([loads, told]).toStrictEqual([1, []]);
  });

  test.serial(
    "trap: after an await nothing owns a call: the run's end does not abort it",
    async () => {
      expect.assertions(1);
      using _ = spyOn(console, "warn").mockImplementation(noop);
      const abortSignals: AbortSignal[] = [];
      const run = own(() => {
        task(async () => {
          await Promise.resolve();
          return abortable((abort) => {
            abortSignals.push(abort);
            return never();
          });
        });
      });
      await turn();
      run.end();
      expect(abortSignals.map((s) => s.aborted)).toStrictEqual([false]);
    },
  );

  test("in a subscription's callback, a scope per call, the last one's disposed, aborts the last load", () => {
    expect.assertions(1);
    const id = signal(0);
    const abortSignals: AbortSignal[] = [];
    using _ = own(() => {
      let last: Scope | undefined;
      sub(id, () => {
        if (last) dispose(last);
        last = scope(() => {
          abortable(
            (abort) => {
              abortSignals.push(abort);
              return never();
            },
            noop,
            noop,
          );
        });
      });
    });
    set(id, 2);
    expect(abortSignals.map((s) => s.aborted)).toStrictEqual([true, false]);
  });

  // The scope hides the mistake from the development check
  test("trap: in a subscription's callback, a scope that is not disposed leaves the last load", () => {
    expect.assertions(1);
    const id = signal(0);
    const abortSignals: AbortSignal[] = [];
    using _ = own(() => {
      sub(id, () => {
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
      });
    });
    set(id, 2);
    expect(abortSignals.map((s) => s.aborted)).toStrictEqual([false, false]);
  });

  // Give the inner loads the outer signal instead
  test("trap: a load that awaits an inner abortable stops for good when the run ends", async () => {
    expect.assertions(1);
    let cleaned = false;
    const load = loader<number, string>();
    const run = own(() => {
      effect(() => {
        abortable(
          async () => {
            try {
              // A task's form, so that the promise can be awaited
              return await abortable((abort) => load.load(1, abort));
            } finally {
              cleaned = true;
            }
          },
          noop,
          noop,
        );
      });
    });
    run.end();
    await turn();
    expect([load.calls.length, cleaned]).toStrictEqual([1, false]);
  });

  // Why the form without handlers is for a task only, and typed so that `.then` does not compile
  test.serial(
    "trap: a handler chained on the promise can be told after the run's end",
    async () => {
      expect.assertions(1);
      using _ = spyOn(console, "warn").mockImplementation(noop);
      const shared = Promise.resolve("late");
      const told: unknown[] = [];
      const run = own(() => {
        const out = abortable(() => shared) as Promise<unknown>;
        out.then((value) => told.push(value), noop);
      });
      // In the microtask between the load's landing and the chained handler
      shared.then(() => {
        run.end();
      }, noop);
      await turn();
      expect(told).toStrictEqual(["late"]);
    },
  );

  test("a task superseded in that same microtask is not told", async () => {
    expect.assertions(1);
    const shared = Promise.resolve("late");
    const id = signal(1);
    using t = own(() => task(() => (get(id) === 1 ? abortable(() => shared) : never())));
    shared.then(() => {
      set(id, 2);
    }, noop);
    await turn();
    expect([id.v, t.r.v]).toStrictEqual([2, { status: TaskStatus.Pending, value: undefined }]);
  });
});

describe("in an app's build", () => {
  const ROOT = `${import.meta.dir}/../..`;
  const bundle = async (names: string, nodeEnv: string): Promise<string> => {
    const dir = await mkdtemp(`${tmpdir()}/async-contract-`);
    try {
      await Bun.write(`${dir}/entry.ts`, `export ${names} from "${ROOT}/src/index.ts";`);
      const out = await Bun.build({
        entrypoints: [`${dir}/entry.ts`],
        target: "browser",
        define: { "process.env.NODE_ENV": JSON.stringify(nodeEnv) },
      });
      return await out.outputs[0].text();
    } finally {
      await rm(dir, { recursive: true });
    }
  };
  const CHECKS = [
    "a task's fn wrote a signal",
    "abortable that nothing owns",
    "abortable under an owner from sub",
    "taskRunners",
    "reload of what was only called untracked",
  ];

  test.each(CHECKS)("a production build of stage1 keeps no %s", async (text) => {
    expect.assertions(1);
    expect(await bundle("*", "production")).not.toContain(text);
  });

  // Guards the tests above
  test.each(CHECKS)("a development build of stage1 keeps %s", async (text) => {
    expect.assertions(1);
    expect(await bundle("*", "development")).toContain(text);
  });

  test.each([
    ["{ effect, signal }", "(abortable|reloadable|task)", false],
    ["{ task }", "(abortable|reloadable)", true],
    ["{ reloadable }", "(abortable|task)", false],
    ["{ abortable }", "(reloadable|task)", true],
  ])(
    "a production app that uses %s bundles nothing of %s",
    async (names, modules, loadsPromise) => {
      expect.assertions(2);
      // Unminified, Bun heads each bundled module's code with a comment naming its path
      const head = new RegExp(`^// (?:.*/)?src/composables/${modules}\\.ts$`, "mu");
      const code = await bundle(names, "production");
      expect(head.exec(code)).toBeNull();
      // _internal.ts also supplies reportLater to the core.
      expect(code.includes("loadPromise")).toBe(loadsPromise);
    },
  );

  // Guards the test above
  test.each(["abortable", "reloadable", "task"])(
    "a production app that uses %s bundles its module",
    async (name) => {
      expect.assertions(1);
      const head = new RegExp(`^// (?:.*/)?src/composables/${name}\\.ts$`, "mu");
      expect(head.test(await bundle(`{ ${name} }`, "production"))).toBe(true);
    },
  );

  // Ceilings, minified, over an app that has the core (with some room for another bundler version):
  // one that grows past its own is to be looked at, and then the ceiling raised
  test.each([
    ["task", 600],
    ["abortable", 540],
    ["reloadable", 110],
    // Reviewed +10 B composed budget for releasing ended task, controller, and reload captures.
    // The combined increment is 1068 B; the individual ceilings are unchanged.
    ["task, IDLE, abortable, reloadable", 1070],
  ] as const)("%s: at most %i B", async (names, limit) => {
    expect.assertions(1);
    const size = async (more: string): Promise<number> => {
      const dir = await mkdtemp(`${tmpdir()}/async-contract-`);
      try {
        const core = "batch, computed, defer, dispose, effect, get, owner, scope, set, signal";
        await Bun.write(
          `${dir}/entry.ts`,
          `export { ${core}${more} } from "${ROOT}/src/index.ts";`,
        );
        const out = await Bun.build({
          entrypoints: [`${dir}/entry.ts`],
          target: "browser",
          minify: true,
          define: { "process.env.NODE_ENV": '"production"' },
        });
        return out.outputs[0].size;
      } finally {
        await rm(dir, { recursive: true });
      }
    };
    expect((await size(`, ${names}`)) - (await size(""))).toBeLessThanOrEqual(limit);
  });

  // Its first state is made by a call, which has to be marked as pure
  test("IDLE alone keeps nothing of task", async () => {
    expect.assertions(2);
    const code = await bundle("{ IDLE }", "production");
    expect(code).not.toContain("START");
    expect(code).not.toContain("status");
  });

  test("task needs no AbortController in the bundle", async () => {
    expect.assertions(1);
    expect(await bundle("{ task, IDLE, reloadable }", "production")).not.toContain(
      "AbortController",
    );
  });
});
