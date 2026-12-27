// What task promises (src/composables/task.ts: header comment and JSDoc; README "Async data").
// Loads are settled by hand; `after` waits for the callbacks chained on a load's promise. bun test
// fails the running test on an unhandled rejection (Bun 1.4.4), so every test also checks that it
// leaves none; a subscriber's throw is one, caught by `catching`, and whether it is reported as one is
// observed in a subprocess (test/fixtures/landing-error.ts). Run in both modes: `bun test`
// (development checks on) and `NODE_ENV=production bun test`.

import { describe, expect, expectTypeOf, spyOn, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { abortable } from "../../src/composables/abortable.ts";
import { reloadable } from "../../src/composables/reloadable.ts";
import {
  type Idle,
  IDLE,
  type ReadonlyTask,
  type Task,
  task,
  type TaskState,
  TaskStatus,
} from "../../src/composables/task.ts";
import { transaction } from "../../src/composables/transaction.ts";
import {
  batch,
  computed,
  defer,
  dispose,
  effect,
  get,
  type ReadonlySignal,
  scope,
  set,
  type Signal,
  signal,
  trigger,
  untracked,
} from "../../src/signal.ts";
import { after, type Call, catching, loader, noop, report, turn } from "../fixtures/async.ts";

// oxlint-disable-next-line node/no-process-env
const DEV = process.env.NODE_ENV !== "production";

/** A state's status as a reader names it, by comparing it to TaskStatus's members. */
const named = (s: TaskState): string => {
  if (s.status === TaskStatus.Pending) return "pending";
  if (s.status === TaskStatus.Idle) return "idle";
  return s.status === TaskStatus.Ready ? "ready" : "error";
};

describe("task", () => {
  /** What `fn` makes in a scope of its own; disposed at the end of the block (`using`). */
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

  /** Each state an effect subscribed to `t` sees, as "status:value". */
  const seen = (t: ReadonlyTask): string[] => {
    const log: string[] = [];
    effect(() => {
      const s = get(t);
      log.push(`${named(s)}:${String(s.value)}`);
    });
    return log;
  };

  /** A task with the header comment's abort. */
  const abortableTask = (
    load: (id: number, abort?: AbortSignal) => PromiseLike<string>,
    id: Signal<number>,
  ): Task<string> => task(() => abortable((abort) => load(get(id), abort)));

  type Ok = (value: string | PromiseLike<string>) => void;

  /** A thenable that is no promise. */
  const thenable = (then: (ok: Ok) => void): PromiseLike<string> =>
    // oxlint-disable-next-line unicorn/no-thenable -- a thenable is the input
    ({ then }) as PromiseLike<string>;

  /** A native promise whose own `then` hands its callbacks to `call`, which calls them at once. */
  const ownThen = (): { load: Promise<string>; call: (value: string) => void } => {
    const callbacks: ((value: string) => void)[] = [];
    const load = Promise.withResolvers<string>().promise;
    // oxlint-disable-next-line unicorn/no-thenable -- a thenable is the input
    load.then = ((ok: (value: string) => void) => {
      callbacks.push(ok);
      return load;
    }) as typeof load.then;
    return {
      load,
      call: (value) => {
        for (const ok of callbacks) ok(value);
      },
    };
  };

  test("a first load is pending with no value", () => {
    expect.assertions(1);
    const l = loader<number, string>();
    using t = own(() => task(() => l.load(1)));
    expect(t.r.v).toEqual({ status: TaskStatus.Pending, value: undefined });
  });

  test("a resolved load is ready with its value", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    using t = own(() => task(() => l.load(1)));
    await l.calls[0].resolve("a");
    expect(t.r.v).toEqual({ status: TaskStatus.Ready, value: "a" });
  });

  test("a rejected load is an error with its reason and no value", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const boom = new Error("x");
    using t = own(() => task(() => l.load(1)));
    await l.calls[0].reject(boom);
    expect(t.r.v).toEqual({ status: TaskStatus.Error, value: undefined, error: boom });
  });

  test("a subscriber comparing status to TaskStatus's members tells the states apart", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const id = signal(1);
    using t = own(() => {
      const u = task(() => l.load(get(id)));
      const log: string[] = [];
      effect(() => {
        log.push(named(get(u)));
      });
      return log;
    });
    await l.calls[0].resolve("a");
    set(id, 2);
    await l.calls[1].reject(new Error("x"));
    expect(t.r).toEqual(["pending", "ready", "pending", "error"]);
  });

  test("a new load keeps the last value while pending", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const id = signal(1);
    using t = own(() => task(() => l.load(get(id))));
    await l.calls[0].resolve("a");
    set(id, 2);
    expect(t.r.v).toEqual({ status: TaskStatus.Pending, value: "a" });
  });

  test("a rejection keeps the last value", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const id = signal(1);
    using t = own(() => task(() => l.load(get(id))));
    await l.calls[0].resolve("a");
    set(id, 2);
    await l.calls[1].reject(new Error("x"));
    expect(t.r.v.value).toBe("a");
  });

  test("a synchronous throw keeps the last value", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const id = signal(1);
    using t = own(() =>
      task(() => {
        const key = get(id);
        if (key === 2) throw new Error("bad");
        return l.load(key);
      }),
    );
    await l.calls[0].resolve("a");
    set(id, 2);
    expect(t.r.v.value).toBe("a");
  });

  test("a plain value lands at once, with no pending state", () => {
    expect.assertions(1);
    using t = own(() => seen(task(() => 1)));
    expect(t.r).toEqual(["ready:1"]);
  });

  test("a plain undefined lands at once", () => {
    expect.assertions(1);
    using t = own(() => task(noop));
    expect(t.r.v).toEqual({ status: TaskStatus.Ready, value: undefined });
  });

  test("a plain value whose then is not a function lands at once", () => {
    expect.assertions(1);
    // oxlint-disable-next-line unicorn/no-thenable -- no thenable: its then is data
    const step = { then: "next" };
    using t = own(() => task(() => step));
    expect(t.r.v.value).toBe(step);
  });

  test("a plain value lands though the last one was the same", () => {
    expect.assertions(1);
    const id = signal(1);
    using t = own(() => seen(task(() => get(id) > 0)));
    set(id, 2);
    expect(t.r).toEqual(["ready:true", "ready:true"]);
  });

  test("a load that resolves with the value already there is ready", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    using t = own(() => task(() => l.load(1), "a"));
    await l.calls[0].resolve("a");
    expect(t.r.v).toEqual({ status: TaskStatus.Ready, value: "a" });
  });

  test("a thenable that calls back at once lands in a job", async () => {
    expect.assertions(1);
    const now = thenable((ok) => {
      ok("a");
    });
    using t = own(() => seen(task(() => now)));
    await turn();
    expect(t.r).toEqual(["pending:undefined", "ready:a"]);
  });

  test("a thenable with shadowed function methods receives its original receiver", async () => {
    expect.assertions(1);
    const query = {
      value: "loaded",
      // oxlint-disable-next-line unicorn/no-thenable -- the loader returns a custom thenable
      then: Object.assign(
        function fulfill(this: { value: string }, ok: Ok) {
          ok(this.value);
        },
        { bind: null, call: null },
      ),
    };
    using t = own(() => task(() => query as unknown as PromiseLike<string>));
    await turn();
    expect(get(t.r).value).toBe("loaded");
  });

  test("a thenable that calls back twice lands its first value", async () => {
    expect.assertions(1);
    const twice = thenable((ok) => {
      ok("a");
      ok("b");
    });
    using t = own(() => task(() => twice));
    await turn();
    expect(t.r.v).toEqual({ status: TaskStatus.Ready, value: "a" });
  });

  // Regression: the throw replaced the landing with the error state
  test("a thenable that calls back, then throws lands its value", async () => {
    expect.assertions(1);
    const throws = thenable((ok) => {
      ok("a");
      throw new Error("late");
    });
    using t = own(() => task(() => throws));
    await turn();
    expect(t.r.v).toEqual({ status: TaskStatus.Ready, value: "a" });
  });

  // Regression: the promise itself landed
  test("a thenable that calls back with a promise lands the promise's value", async () => {
    expect.assertions(1);
    const nested = thenable((ok) => {
      ok(Promise.resolve("a"));
    });
    using t = own(() => task(() => nested));
    await turn();
    expect(t.r.v).toEqual({ status: TaskStatus.Ready, value: "a" });
  });

  // Regression: what it read there was an input
  test("a signal that a thenable's then reads does not reload it", async () => {
    expect.assertions(1);
    const lang = signal("en");
    const started: string[] = [];
    const lazy = thenable(() => {
      started.push(get(lang));
    });
    using _ = own(() => task(() => lazy));
    await turn();
    set(lang, "fr");
    await turn();
    expect(started).toEqual(["en"]);
  });

  test("a synchronous throw becomes the error state", () => {
    expect.assertions(1);
    const boom = new Error("bad");
    using t = own(() =>
      task(() => {
        throw boom;
      }),
    );
    expect(t.r.v).toEqual({ status: TaskStatus.Error, value: undefined, error: boom });
  });

  test("a task whose load threw synchronously reloads when its input changes", () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const id = signal(0);
    using _ = own(() =>
      task(() => {
        const key = get(id);
        if (key === 0) throw new Error("bad");
        return l.load(key);
      }),
    );
    set(id, 1);
    expect(l.calls.map((c) => c.arg)).toEqual([1]);
  });

  test("a load superseded while pending never lands", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const id = signal(1);
    using t = own(() => task(() => l.load(get(id))));
    set(id, 2);
    await l.calls[0].resolve("a");
    expect(t.r.v).toEqual({ status: TaskStatus.Pending, value: undefined });
  });

  test("a load superseded by a plain value never lands", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const id = signal<number | undefined>(1);
    using t = own(() =>
      task(() => {
        const key = get(id);
        return key === undefined ? "none" : l.load(key);
      }),
    );
    set(id, undefined);
    await l.calls[0].resolve("a");
    expect(t.r.v).toEqual({ status: TaskStatus.Ready, value: "none" });
  });

  test("a superseded load resolving after the latest leaves the latest's value", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const id = signal(1);
    using t = own(() => task(() => l.load(get(id))));
    set(id, 2);
    await l.calls[1].resolve("b");
    await l.calls[0].resolve("a");
    expect(t.r.v).toEqual({ status: TaskStatus.Ready, value: "b" });
  });

  test("a superseded load's rejection never lands", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const id = signal(1);
    using t = own(() => task(() => l.load(get(id))));
    set(id, 2);
    await l.calls[0].reject(new Error("x"));
    expect(t.r.v).toEqual({ status: TaskStatus.Pending, value: undefined });
  });

  test("a load settling after its owner is disposed never lands", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const t = own(() => task(() => l.load(1)));
    t[Symbol.dispose]();
    await l.calls[0].resolve("a");
    expect(t.r.v).toEqual({ status: TaskStatus.Pending, value: undefined });
  });

  /** A task over `id` whose load for 1, no promise, resolves inside the listener of its abort. */
  const settledByAbort = (id: Signal<number>): Task<string> =>
    task(() => {
      if (get(id) !== 1) return Promise.withResolvers<never>().promise;
      const controller = new AbortController();
      defer(() => {
        controller.abort();
      });
      return thenable((ok) => {
        controller.signal.addEventListener("abort", () => {
          ok("stale");
        });
      });
    });

  // Regression: it landed, and the next load's pending state kept its value
  test("a thenable settled by its abort listener in a re-run never lands", async () => {
    expect.assertions(1);
    const id = signal(1);
    using t = own(() => settledByAbort(id));
    await turn();
    set(id, 2);
    await turn();
    expect(t.r.v).toEqual({ status: TaskStatus.Pending, value: undefined });
  });

  // Regression: it landed after the disposal
  test("a thenable settled by its abort listener in its owner's disposal never lands", async () => {
    expect.assertions(1);
    const t = own(() => settledByAbort(signal(1)));
    await turn();
    t[Symbol.dispose]();
    await turn();
    expect(t.r.v).toEqual({ status: TaskStatus.Pending, value: undefined });
  });

  test("a load in flight lands over a local set", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    using t = own(() => task(() => l.load(1)));
    set(t.r, { status: TaskStatus.Ready, value: "local" });
    await l.calls[0].resolve("a");
    expect(t.r.v).toEqual({ status: TaskStatus.Ready, value: "a" });
  });

  // As at rest (above)
  test("a load lands over a local set made in the batch that starts it", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const id = signal(1);
    using t = own(() => task(() => l.load(get(id))));
    batch(() => {
      set(id, 2);
      set(t.r, { status: TaskStatus.Ready, value: "local" });
    });
    await l.calls[1].resolve("b");
    expect(t.r.v).toEqual({ status: TaskStatus.Ready, value: "b" });
  });

  test("a rejection in flight keeps the value of a local set", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const boom = new Error("x");
    using t = own(() => task(() => l.load(1)));
    set(t.r, { status: TaskStatus.Ready, value: "local" });
    await l.calls[0].reject(boom);
    expect(t.r.v).toEqual({ status: TaskStatus.Error, value: "local", error: boom });
  });

  // Regression: the load was dropped, and the task stayed pending
  test("a load lands over an old record set back", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const id = signal(1);
    using t = own(() => task(() => l.load(get(id))));
    const old = t.r.v;
    await l.calls[0].resolve("a");
    set(id, 2);
    set(t.r, old);
    await l.calls[1].resolve("b");
    expect(t.r.v).toEqual({ status: TaskStatus.Ready, value: "b" });
  });

  // Regression: the write dropped the load, and the task stayed pending
  test("an async fn that writes its state after an await (progress) lands", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    let t!: Task<string>;
    using _ = own(() => {
      t = task(async () => {
        const part = await l.load(1);
        set(t, { status: TaskStatus.Pending, value: part });
        return part + (await l.load(2));
      });
    });
    await l.calls[0].resolve("a");
    await l.calls[1].resolve("b");
    await turn();
    expect(t.v).toEqual({ status: TaskStatus.Ready, value: "ab" });
  });

  test("a load that starts after a local set is pending with its value", () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const id = signal(1);
    using t = own(() => task(() => l.load(get(id))));
    set(t.r, { status: TaskStatus.Ready, value: "local" });
    set(id, 2);
    expect(t.r.v).toEqual({ status: TaskStatus.Pending, value: "local" });
  });

  test("a thrown error keeps its identity even if reading its message would throw", () => {
    expect.assertions(1);
    const failure = Object.defineProperty(new Error("load"), "message", {
      get() {
        throw new Error("message");
      },
    });
    using state = own(() =>
      task(() => {
        throw failure;
      }),
    );
    expect(state.r.v.status === TaskStatus.Error && state.r.v.error).toBe(failure);
  });

  test("a rejection keeps its identity even if reading its message would throw", async () => {
    expect.assertions(1);
    const failure = Object.defineProperty(new Error("load"), "message", {
      get() {
        throw new Error("message");
      },
    });
    const load = Promise.reject(failure);
    using state = own(() => task(() => load));
    await after(load);
    expect(state.r.v.status === TaskStatus.Error && state.r.v.error).toBe(failure);
  });

  test("reads in an error's message getter cannot restart a task", () => {
    expect.assertions(1);
    const detail = signal("first");
    const failure = Object.defineProperty(new Error("load"), "message", {
      get: () => get(detail),
    });
    let runs = 0;
    using _ = own(() =>
      task(() => {
        runs++;
        throw failure;
      }),
    );
    set(detail, "second");
    expect(runs).toBe(1);
  });

  // catching temporarily replaces Promise.prototype.then.
  test.serial("a subscriber's throw while a load lands is not the task's error", async () => {
    expect.assertions(1);
    const user = Promise.resolve({
      get name(): string {
        throw new Error("reader");
      },
    });
    const { r, errors } = catching(() =>
      own(() => {
        const u = task(() => user);
        const el = document.createElement("p");
        effect(() => {
          el.textContent = get(u).value?.name ?? "…";
        });
        return u;
      }),
    );
    using t = r;
    await turn();
    expect([t.r.v.status, errors]).toStrictEqual([TaskStatus.Ready, [new Error("reader")]]);
  });

  test.serial("a subscriber's throw while a rejection lands is not the task's error", async () => {
    expect.assertions(1);
    const boom = new Error("load");
    const load = Promise.reject(boom);
    const { r, errors } = catching(() =>
      own(() => {
        const u = task<string>(() => load);
        effect(() => {
          if (get(u).status === TaskStatus.Error) throw new Error("reader");
        });
        return u;
      }),
    );
    using t = r;
    await turn();
    expect([t.r.v, errors]).toStrictEqual([
      { status: TaskStatus.Error, value: undefined, error: boom },
      [new Error("reader")],
    ]);
  });

  test("a subscriber's throw while a load lands is reported as an unhandled rejection", async () => {
    expect.assertions(1);
    expect(await report("task")).toBe("Error: reader");
  });

  // Regression: nothing was reported, as this thenable drops what its callback throws
  test("a subscriber's throw as a thenable lands is reported as an unhandled rejection", async () => {
    expect.assertions(1);
    expect(await report("thenable")).toBe("Error: reader");
  });

  test("a landing does not run the load again", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    using _ = own(() => task(() => l.load(1)));
    await l.calls[0].resolve("a");
    expect(l.calls).toHaveLength(1);
  });

  test("superseding a pending load does not run its subscribers", () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const id = signal(1);
    using t = own(() => seen(task(() => l.load(get(id)))));
    set(id, 2);
    expect(t.r).toEqual(["pending:undefined"]);
  });

  test("an input read before the first await reloads it when it changes", () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const id = signal(1);
    using _ = own(() =>
      task(async () => {
        const key = get(id);
        return `${key}:${await l.load(key)}`;
      }),
    );
    set(id, 2);
    expect(l.calls.map((c) => c.arg)).toEqual([1, 2]);
  });

  test("an input read after an await does not reload it", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const id = signal(1);
    using _ = own(() => task(async () => `${await l.load(1)}:${get(id)}`));
    await l.calls[0].resolve("a");
    const loads = l.calls.length;
    set(id, 2);
    expect(l.calls).toHaveLength(loads);
  });

  test("the documented abort aborts a load superseded while pending", () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const id = signal(1);
    using _ = own(() => abortableTask(l.load, id));
    set(id, 2);
    expect(l.calls.map((c) => c.abort?.aborted)).toEqual([true, false]);
  });

  test("the documented abort leaves a settled load alone", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const id = signal(1);
    using _ = own(() => abortableTask(l.load, id));
    await l.calls[0].resolve("a");
    set(id, 2);
    expect(l.calls[0].abort?.aborted).toBe(false);
  });

  test("the documented abort leaves alone a load whose landing runs the task again", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const id = signal(1);
    using _ = own(() => {
      const t = abortableTask(l.load, id);
      effect(() => {
        if (get(t).status === TaskStatus.Ready) set(id, 2);
      });
    });
    await l.calls[0].resolve("a");
    expect(l.calls[0].abort?.aborted).toBe(false);
  });

  // Regression: an abort only while the task's status was pending did not
  test("the documented abort aborts a load in flight under a local set", () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const id = signal(1);
    using t = own(() => abortableTask(l.load, id));
    set(t.r, { status: TaskStatus.Ready, value: "local" });
    set(id, 2);
    expect(l.calls.map((c) => c.abort?.aborted)).toEqual([true, false]);
  });

  // A query builder's query runs at each call of its then
  test("the documented abort calls a thenable's then once", async () => {
    expect.assertions(1);
    let thens = 0;
    const query = thenable(() => {
      thens++;
    });
    using _ = own(() => abortableTask(() => query, signal(1)));
    await turn();
    expect(thens).toBe(1);
  });

  test("the documented abort leaves a load that rejected alone", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const id = signal(1);
    using _ = own(() => abortableTask(l.load, id));
    await l.calls[0].reject(new Error("x"));
    set(id, 2);
    expect(l.calls[0].abort?.aborted).toBe(false);
  });

  /** The header comment's waiting: the posts of the user that `name` names, once they are loaded. */
  const waiting = (): {
    name: Signal<string>;
    tick: Signal<number>;
    users: Call<string, { id: number; name: string }>[];
    posts: Call<number, string>[];
    value: () => string;
  } & Disposable => {
    const name = signal("ada");
    const tick = signal(0);
    const users = loader<string, { id: number; name: string }>();
    const posts = loader<number, string>();
    const t = own(() => {
      const user = task(() => {
        get(tick);
        return users.load(get(name));
      });
      const userId = computed(() => {
        const u = get(user).value;
        return u?.name === get(name) ? u.id : undefined;
      });
      return task(() => {
        const id = get(userId);
        return id === undefined ? "none" : posts.load(id);
      }, "none");
    });
    return {
      name,
      tick,
      users: users.calls,
      posts: posts.calls,
      value: () => t.r.v.value,
      [Symbol.dispose]: t[Symbol.dispose],
    };
  };

  test("the documented waiting loads nothing until the other task's value is there", () => {
    expect.assertions(1);
    using w = waiting();
    expect(w.posts).toHaveLength(0);
  });

  test("the documented waiting loads by the other task's value once it lands", async () => {
    expect.assertions(1);
    using w = waiting();
    await w.users[0].resolve({ id: 1, name: "ada" });
    await w.posts[0].resolve("of ada");
    expect(w.value()).toBe("of ada");
  });

  test("the documented waiting drops the last key's value while the next one's loads", async () => {
    expect.assertions(1);
    using w = waiting();
    await w.users[0].resolve({ id: 1, name: "ada" });
    await w.posts[0].resolve("of ada");
    set(w.name, "grace");
    expect(w.value()).toBe("none");
  });

  test("the documented waiting drops a load in flight of the last key's", async () => {
    expect.assertions(1);
    using w = waiting();
    await w.users[0].resolve({ id: 1, name: "ada" });
    set(w.name, "grace");
    await w.posts[0].resolve("of ada");
    expect(w.value()).toBe("none");
  });

  test("the documented waiting stays without a value when the next key's load fails", async () => {
    expect.assertions(1);
    using w = waiting();
    await w.users[0].resolve({ id: 1, name: "ada" });
    await w.posts[0].resolve("of ada");
    set(w.name, "grace");
    await w.users[1].reject(new Error("x"));
    expect(w.value()).toBe("none");
  });

  test("the documented waiting loads nothing when the next key's load fails", async () => {
    expect.assertions(1);
    using w = waiting();
    await w.users[0].resolve({ id: 1, name: "ada" });
    set(w.name, "grace");
    await w.users[1].reject(new Error("x"));
    expect(w.posts).toHaveLength(1);
  });

  test("the documented waiting loads by the value still there when the key goes back to its own", async () => {
    expect.assertions(1);
    using w = waiting();
    await w.users[0].resolve({ id: 1, name: "ada" });
    set(w.name, "grace");
    set(w.name, "ada");
    expect(w.posts.map((c) => c.arg)).toEqual([1, 1]);
  });

  test("the documented waiting loads nothing again when the other task loads the same key again", async () => {
    expect.assertions(1);
    using w = waiting();
    await w.users[0].resolve({ id: 1, name: "ada" });
    set(w.tick, 1);
    await w.users[1].resolve({ id: 1, name: "ada" });
    expect(w.posts).toHaveLength(1);
  });

  test("a tick read in fn loads the same input again", () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const tick = signal(0);
    using _ = own(() =>
      task(() => {
        get(tick);
        return l.load(1);
      }),
    );
    set(tick, tick.v + 1);
    expect(l.calls.map((c) => c.arg)).toEqual([1, 1]);
  });

  /** A task over `id` whose fn, for id 2, writes `local` to its own state and then calls `next`. */
  const selfWriting = (
    load: (id: number) => Promise<string>,
    id: Signal<number>,
    local: TaskState<string>,
    next: () => Promise<string>,
  ): Task<string> => {
    // oxlint-disable-next-line oxclippy/let-and-return -- the binding is the self-reference
    const t: Task<string> = task(() => {
      const key = get(id);
      if (key !== 2) return load(key);
      set(t, local);
      return next();
    });
    return t;
  };

  test("a load after fn writes its own state is pending with the written value", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const id = signal(1);
    using t = own(() =>
      selfWriting(l.load, id, { status: TaskStatus.Ready, value: "local" }, () => l.load(2)),
    );
    await l.calls[0].resolve("a");
    set(id, 2);
    expect(t.r.v).toEqual({ status: TaskStatus.Pending, value: "local" });
  });

  test("a rejection after fn writes its own pending state keeps the written value", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const id = signal(1);
    using t = own(() =>
      selfWriting(l.load, id, { status: TaskStatus.Pending, value: "local" }, () => l.load(2)),
    );
    await l.calls[0].resolve("a");
    set(id, 2);
    await l.calls[1].reject(new Error("x"));
    expect(t.r.v.value).toBe("local");
  });

  test("a synchronous throw after fn writes its own state keeps the written value", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const id = signal(1);
    const boom = new Error("bad");
    using t = own(() =>
      selfWriting(l.load, id, { status: TaskStatus.Ready, value: "local" }, () => {
        throw boom;
      }),
    );
    await l.calls[0].resolve("a");
    set(id, 2);
    expect(t.r.v).toEqual({ status: TaskStatus.Error, value: "local", error: boom });
  });

  test("a first load with a fallback is pending with it", () => {
    expect.assertions(1);
    const l = loader<number, string>();
    using t = own(() => task(() => l.load(1), "none"));
    expect(t.r.v).toEqual({ status: TaskStatus.Pending, value: "none" });
  });

  test("a null fallback is the value until the first landing", () => {
    expect.assertions(1);
    const l = loader<number, string>();
    using t = own(() => task(() => l.load(1), null));
    expect(t.r.v).toEqual({ status: TaskStatus.Pending, value: null });
  });

  test("a resolved load replaces the fallback", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    using t = own(() => task(() => l.load(1), "none"));
    await l.calls[0].resolve("a");
    expect(t.r.v).toEqual({ status: TaskStatus.Ready, value: "a" });
  });

  test("a rejection before any value landed keeps the fallback", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const boom = new Error("x");
    using t = own(() => task(() => l.load(1), "none"));
    await l.calls[0].reject(boom);
    expect(t.r.v).toEqual({ status: TaskStatus.Error, value: "none", error: boom });
  });

  test("a plain value with a fallback lands at once, with no pending state", () => {
    expect.assertions(1);
    using t = own(() => seen(task(() => 1, 0)));
    expect(t.r).toEqual(["ready:1"]);
  });

  const idle = { status: TaskStatus.Idle, value: undefined } as const;

  test("a task that returns IDLE is idle, with no value", () => {
    expect.assertions(1);
    using t = own(() => task<string>(() => IDLE));
    expect(t.r.v).toEqual(idle);
  });

  test("a task that returns IDLE has the fallback as its value", () => {
    expect.assertions(1);
    using t = own(() => task<string, string>(() => IDLE, "none"));
    expect(t.r.v).toEqual({ status: TaskStatus.Idle, value: "none" });
  });

  test("IDLE drops the last value", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const id = signal(1);
    using t = own(() => task(() => (get(id) === 2 ? IDLE : l.load(get(id)))));
    await l.calls[0].resolve("a");
    set(id, 2);
    expect(t.r.v).toEqual(idle);
  });

  test("IDLE drops the last error", () => {
    expect.assertions(1);
    const id = signal(1);
    using t = own(() =>
      task<string>(() => {
        if (get(id) === 1) throw new Error("x");
        return IDLE;
      }),
    );
    set(id, 2);
    expect(t.r.v).toEqual(idle);
  });

  test("IDLE drops the load in flight", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const id = signal(1);
    using t = own(() => task(() => (get(id) === 2 ? IDLE : l.load(get(id)))));
    set(id, 2);
    await l.calls[0].resolve("late");
    expect(t.r.v).toEqual(idle);
  });

  // Regression guard: another key's value must not come back with the next load
  test("a load after IDLE is pending with no value, in one turn too", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const id = signal(1);
    using t = own(() => task(() => (get(id) === 2 ? IDLE : l.load(get(id)))));
    await l.calls[0].resolve("a");
    set(id, 2);
    set(id, 3);
    expect(t.r.v).toEqual({ status: TaskStatus.Pending, value: undefined });
  });

  test("a load after IDLE lands", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const id = signal(0);
    using t = own(() => task(() => (get(id) === 0 ? IDLE : l.load(get(id)))));
    set(id, 1);
    await l.calls[0].resolve("a");
    expect(t.r.v).toEqual({ status: TaskStatus.Ready, value: "a" });
  });

  test("a promise of IDLE is idle once it settles", async () => {
    expect.assertions(1);
    using t = own(() => task<string>(() => Promise.resolve(IDLE)));
    await turn();
    expect(t.r.v).toEqual(idle);
  });

  test("an abortable that gives IDLE is idle", () => {
    expect.assertions(1);
    using t = own(() => task(() => abortable((): Idle | Promise<string> => IDLE)));
    expect(t.r.v).toEqual(idle);
  });

  test("a promise of IDLE that is superseded lands nothing", async () => {
    expect.assertions(1);
    const id = signal(1);
    const late = Promise.withResolvers<Idle>();
    using t = own(() => task(() => (get(id) === 1 ? late.promise : "b")));
    set(id, 2);
    late.resolve(IDLE);
    await turn();
    expect(t.r.v).toEqual({ status: TaskStatus.Ready, value: "b" });
  });

  test("a promise of IDLE that settles after disposal lands nothing", async () => {
    expect.assertions(1);
    const late = Promise.withResolvers<Idle>();
    const t = own(() => task<string>(() => late.promise));
    t[Symbol.dispose]();
    late.resolve(IDLE);
    await turn();
    expect(t.r.v).toEqual({ status: TaskStatus.Pending, value: undefined });
  });

  test("an abortable's promise of IDLE is idle", async () => {
    expect.assertions(1);
    using t = own(() => task(() => abortable((): Promise<Idle | string> => Promise.resolve(IDLE))));
    await turn();
    expect(t.r.v).toEqual(idle);
  });

  test("a promise of IDLE drops the last value", async () => {
    expect.assertions(1);
    const id = signal(1);
    using t = own(() =>
      task((): string | Promise<Idle> => (get(id) === 1 ? "a" : Promise.resolve(IDLE)), "none"),
    );
    set(id, 2);
    await turn();
    expect(t.r.v).toEqual({ status: TaskStatus.Idle, value: "none" });
  });

  test("IDLE drops a local set", () => {
    expect.assertions(1);
    const id = signal(1);
    using t = own(() =>
      task<string>(() => {
        get(id);
        return IDLE;
      }),
    );
    set(t.r, { status: TaskStatus.Ready, value: "local" });
    set(id, 2);
    expect(t.r.v).toEqual(idle);
  });

  test("an error after IDLE has the fallback as its value", () => {
    expect.assertions(1);
    const id = signal(1);
    const boom = new Error("x");
    using t = own(() =>
      task<string, string>(() => {
        const key = get(id);
        if (key === 1) return "a";
        if (key === 2) return IDLE;
        throw boom;
      }, "none"),
    );
    set(id, 2);
    set(id, 3);
    expect(t.r.v).toEqual({ status: TaskStatus.Error, value: "none", error: boom });
  });

  test("a gate that closes and opens in a batch keeps the value", () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const id = signal(0);
    using t = own(() =>
      task(() => {
        const key = get(id);
        if (key === 9) return IDLE;
        return key === 0 ? "a" : l.load(key);
      }, "none"),
    );
    batch(() => {
      set(id, 9);
      set(id, 1);
    });
    expect(t.r.v).toEqual({ status: TaskStatus.Pending, value: "a" });
  });

  test("a subscriber of the value alone does not run when an idle task stays idle", () => {
    expect.assertions(1);
    const id = signal(1);
    let runs = 0;
    using _ = own(() => {
      const t = task<string, string>(() => {
        get(id);
        return IDLE;
      }, "none");
      const value = computed(() => get(t).value);
      effect(() => {
        get(value);
        runs++;
      });
    });
    set(id, 2);
    expect(runs).toBe(1);
  });

  test("a task that waits for an idle task is idle", () => {
    expect.assertions(1);
    const id = signal<number | undefined>(1);
    using t = own(() => {
      const user = task(() => get(id) ?? IDLE);
      const key = computed(() => get(user).value);
      return task(() => get(key) ?? IDLE);
    });
    set(id, undefined);
    expect(t.r.v).toEqual({ status: TaskStatus.Idle, value: undefined });
  });

  test("fn finds its last state in .v, not a pending one", () => {
    expect.assertions(1);
    const id = signal(1);
    const found: TaskStatus[] = [];
    using _ = own(() => {
      const t: Task<number> = task(() => {
        if (get(id) === 2) found.push(t.v.status);
        return id.v === 1 ? 1 : Promise.resolve(2);
      });
    });
    set(id, 2);
    expect(found).toEqual([TaskStatus.Ready]);
  });

  test("an empty object is a value, not IDLE", () => {
    expect.assertions(1);
    using t = own(() => task(() => ({})));
    expect(t.r.v).toEqual({ status: TaskStatus.Ready, value: {} });
  });

  test("types", () => {
    expect.assertions(0);
    expectTypeOf(task).not.toBeAny();
    expectTypeOf(task).toBeFunction();
    expectTypeOf(task<number>).parameters.toEqualTypeOf<
      [fn: () => number | Idle | PromiseLike<number | Idle>]
    >();
    expectTypeOf(task<number, string>).parameters.toEqualTypeOf<
      [fn: () => number | Idle | PromiseLike<number | Idle>, fallback: string]
    >();
    // Regression: a Fallback named in the type needs a fallback (else the value is undefined)
    expectTypeOf((load: () => Promise<number>) => {
      // @ts-expect-error - no fallback for a Fallback of number
      const t: Task<number, number> = task(load);
      // @ts-expect-error - no fallback for a Fallback of number
      task<number, number>(load);
      return t;
    }).toBeFunction();
    expectTypeOf(task<number>).returns.toEqualTypeOf<Signal<TaskState<number>>>();
    expectTypeOf(task<number, string>).returns.toEqualTypeOf<Signal<TaskState<number, string>>>();
    // A promise's or a thenable's value, or a plain value, is the state's value
    expectTypeOf(() => task(() => Promise.resolve(1))).returns.toEqualTypeOf<
      Signal<TaskState<number>>
    >();
    expectTypeOf(() => task(() => "a")).returns.toEqualTypeOf<Signal<TaskState<string>>>();
    // IDLE adds nothing to the value: the loader's is the state's
    expectTypeOf((cond: boolean) =>
      task(() => (cond ? IDLE : Promise.resolve(1))),
    ).returns.toEqualTypeOf<Signal<TaskState<number>>>();
    expectTypeOf((cond: boolean) =>
      task(() => (cond ? IDLE : Number(cond)), 0),
    ).returns.toEqualTypeOf<Signal<TaskState<number, number>>>();
    expectTypeOf((cond: boolean) =>
      task(() => Promise.resolve(cond ? IDLE : 1)),
    ).returns.toEqualTypeOf<Signal<TaskState<number>>>();
    expectTypeOf((cond: boolean) =>
      task(() => abortable(() => (cond ? IDLE : Promise.resolve(1)))),
    ).returns.toEqualTypeOf<Signal<TaskState<number>>>();
    expectTypeOf((cond: boolean) => {
      const load = reloadable(() => (cond ? IDLE : Promise.resolve(1)));
      return task(load);
    }).returns.toEqualTypeOf<Signal<TaskState<number>>>();
    expectTypeOf(IDLE).toEqualTypeOf<Idle>();
    // A fallback of the loader's type makes the value exactly that type in every state
    expectTypeOf(() => task(() => Promise.resolve(1), 0)).returns.toEqualTypeOf<
      Signal<TaskState<number, number>>
    >();
    expectTypeOf<TaskState<number, number>["value"]>().toEqualTypeOf<number>();
    expectTypeOf<TaskState<number>["value"]>().toEqualTypeOf<number | undefined>();
    expectTypeOf<TaskState<number>>().toEqualTypeOf<
      | { readonly status: TaskStatus.Pending; readonly value: number | undefined }
      | { readonly status: TaskStatus.Ready; readonly value: number }
      | {
          readonly status: TaskStatus.Error;
          readonly value: number | undefined;
          readonly error: unknown;
        }
      | { readonly status: TaskStatus.Idle; readonly value: number | undefined }
    >();
    expectTypeOf<TaskState<number, string>>().toEqualTypeOf<
      | { readonly status: TaskStatus.Pending; readonly value: number | string }
      | { readonly status: TaskStatus.Ready; readonly value: number }
      | {
          readonly status: TaskStatus.Error;
          readonly value: number | string;
          readonly error: unknown;
        }
      | { readonly status: TaskStatus.Idle; readonly value: number | string }
    >();
    // What task returns, by name
    expectTypeOf<Task<number>>().toEqualTypeOf<Signal<TaskState<number>>>();
    expectTypeOf<Task<number, string>>().toEqualTypeOf<Signal<TaskState<number, string>>>();
    expectTypeOf<Task<"a">>().toExtend<ReadonlySignal<TaskState<string>>>();
    expectTypeOf<Task<"a">>().not.toExtend<Task<string>>();
    expectTypeOf<TaskState["value"]>().toBeUnknown();
    expectTypeOf<ReadonlyTask>().toEqualTypeOf<ReadonlySignal<TaskState>>();
    expectTypeOf<ReadonlyTask<number, string>>().toEqualTypeOf<
      ReadonlySignal<TaskState<number, string>>
    >();
    expectTypeOf<Task<"a", number>>().toExtend<ReadonlyTask>();
    expectTypeOf<Task<"a", number>>().toExtend<ReadonlyTask<string, number>>();
    expectTypeOf<Task<"a", number>>().not.toExtend<ReadonlyTask<string>>();
    expectTypeOf((view: ReadonlyTask<number, string>) => {
      expectTypeOf(get(view).value).toEqualTypeOf<number | string>();
      // @ts-expect-error - a reader cannot replace the task's state
      set(view, view.v);
      // @ts-expect-error - a reader cannot trigger a task
      trigger(view);
      transaction((tx) => {
        expectTypeOf(tx.get(view)).toEqualTypeOf<TaskState<number, string>>();
        // @ts-expect-error - a reader cannot stage a write either
        tx.set(view, view.v);
      });
    }).toBeFunction();
    // The four members are a status's only values
    expectTypeOf<TaskStatus>().toEqualTypeOf<
      TaskStatus.Pending | TaskStatus.Ready | TaskStatus.Error | TaskStatus.Idle
    >();
    expectTypeOf((s: TaskState<number>) => {
      // @ts-expect-error - only the error state has an error
      expectTypeOf(s.error).toBeUnknown();
      // @ts-expect-error - a status is a TaskStatus member, not a string
      expectTypeOf(s.status === "ready").toBeBoolean();
      if (s.status === TaskStatus.Ready) expectTypeOf(s.value).toEqualTypeOf<number>();
      else if (s.status === TaskStatus.Error) expectTypeOf(s.error).toBeUnknown();
      else expectTypeOf(s.value).toEqualTypeOf<number | undefined>();
    }).toBeFunction();
  });

  // oxlint-disable unicorn/no-thenable -- such a then is the input
  describe("a then set on a native promise", () => {
    // Regression: it was asked, and landed in the teardown; the next load then kept the old value
    test("that its abort calls back in a re-run lands nothing", () => {
      expect.assertions(1);
      const id = signal(1);
      const { load, call } = ownThen();
      using t = own(() =>
        task(() => {
          const key = get(id);
          defer(() => {
            if (key === 1) call("old");
          });
          return key === 1 ? load : Promise.withResolvers<string>().promise;
        }),
      );
      set(id, 2);
      expect(t.r.v).toStrictEqual({ status: TaskStatus.Pending, value: undefined });
    });

    // Regression: a disposed task was ready
    test("that its abort calls back in the disposal lands nothing", () => {
      expect.assertions(1);
      const { load, call } = ownThen();
      const t = own(() =>
        task(() => {
          defer(() => {
            call("old");
          });
          return load;
        }),
      );
      t[Symbol.dispose]();
      expect(t.r.v).toStrictEqual({ status: TaskStatus.Pending, value: undefined });
    });

    // As `await` does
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
      ["never calls back", noop],
    ])(
      "that %s is not asked: the promise's own outcome lands, once and in a job",
      async (_what, then) => {
        expect.assertions(1);
        const load = Object.assign(Promise.resolve("value"), { then });
        using t = own(() => seen(task(() => load as unknown as Promise<string>)));
        await turn();
        expect(t.r).toStrictEqual(["pending:undefined", "ready:value"]);
      },
    );

    test("whose promise rejects is not asked: the error state", async () => {
      expect.assertions(1);
      const load = Object.assign(Promise.reject(new Error("x")), { then: noop });
      using t = own(() => task(() => load as unknown as Promise<string>));
      await turn();
      expect(t.r.v).toMatchObject({ status: TaskStatus.Error, error: new Error("x") });
    });

    // Its class's, not its own: a lazy promise starts its work there
    test("a Promise subclass's then is asked, in a job", async () => {
      expect.assertions(1);
      const log: string[] = [];
      class Lazy extends Promise<string> {
        public override then(ok: never, err: never): never {
          log.push("then");
          // oxlint-disable-next-line promise/prefer-await-to-then promise/prefer-catch
          return super.then(ok, err) as never;
        }
      }
      const load = Lazy.resolve("value");
      using t = own(() => task(() => load));
      log.push("made");
      await turn();
      expect([...log, named(t.r.v)]).toStrictEqual(["made", "then", "ready"]);
    });

    // Accepted: what has no `then` to call is a value, here the promise
    test("that is no function makes it a value", () => {
      expect.assertions(1);
      const load = Object.assign(Promise.resolve("value"), { then: "data" });
      using t = own(() => task<unknown>(() => load));
      expect(t.r.v.value).toBe(load);
    });
  });
  // oxlint-enable unicorn/no-thenable

  // A promise resolved with it asks it, in a job
  test("an async fn takes a then set on a native promise as a thenable's: its abort lands nothing", async () => {
    expect.assertions(1);
    const id = signal(1);
    const { load, call } = ownThen();
    using t = own(() =>
      // oxlint-disable-next-line require-await, typescript/require-await -- it returns the promise
      task(async () => {
        const key = get(id);
        defer(() => {
          if (key === 1) call("old");
        });
        return key === 1 ? load : Promise.withResolvers<string>().promise;
      }),
    );
    await turn();
    set(id, 2);
    await turn();
    expect(t.r.v).toEqual({ status: TaskStatus.Pending, value: undefined });
  });
});

describe("task: development checks", () => {
  const SELF =
    "stage1: task run inside its own landing, or one it led to; its fn reads the task with get (use .v), or a subscriber writes what fn reads";
  const CHURN =
    "stage1: 10 tasks in a row, each made inside the landing of the one before; an effect that makes a task reads it (read it in an effect of its own)";

  test.serial.if(DEV)(
    "a task whose fn reads it with get warns once, at its first reload",
    async () => {
      expect.assertions(2);
      using warn = spyOn(console, "warn").mockImplementation(noop);
      const id = signal(0);
      const loads: Promise<number>[] = [];
      let t: Signal<TaskState<number>> | undefined;
      const sc = scope(() => {
        t = task(() => {
          get(id);
          if (t !== undefined) get(t);
          // Five landings, then a load that never settles ends the reload loop
          const p =
            loads.length < 5
              ? Promise.resolve(loads.length)
              : Promise.withResolvers<number>().promise;
          loads.push(p);
          return p;
        });
      });
      await after(loads[0]);
      // The first run ran before t was assigned: only a later run reads it
      set(id, 1);
      // oxlint-disable-next-line no-await-in-loop -- each load exists once the one before it lands
      for (let i = 1; i < 5; i++) await after(loads[i]);
      dispose(sc);
      expect(warn.mock.calls).toEqual([[SELF]]);
      expect(loads).toHaveLength(6);
    },
  );

  test.serial.if(DEV)("a subscriber that writes what fn reads during a landing warns", async () => {
    expect.assertions(1);
    using warn = spyOn(console, "warn").mockImplementation(noop);
    const page = signal(0);
    const loads: Promise<number>[] = [];
    const sc = scope(() => {
      const t = task(() => {
        const p = Promise.resolve(get(page));
        loads.push(p);
        return p;
      });
      // Loads the next page as each lands, up to page 1
      effect(() => {
        const s = get(t);
        if (s.status === TaskStatus.Ready && s.value < 1) set(page, s.value + 1);
      });
    });
    await after(loads[0]);
    await after(loads[1]);
    dispose(sc);
    expect(warn.mock.calls).toEqual([[SELF]]);
  });

  test.serial.if(DEV)(
    "a task whose fn reads it with get warns when a rejection lands",
    async () => {
      expect.assertions(1);
      using warn = spyOn(console, "warn").mockImplementation(noop);
      const id = signal(0);
      const loads: Promise<number>[] = [];
      let t: Signal<TaskState<number>> | undefined;
      const sc = scope(() => {
        t = task(() => {
          get(id);
          if (t !== undefined) get(t);
          const p =
            loads.length < 2
              ? Promise.reject(new Error("x"))
              : Promise.withResolvers<number>().promise;
          loads.push(p);
          return p;
        });
      });
      // The first run ran before t was assigned: only a later run reads it
      set(id, 1);
      await after(loads[1]);
      dispose(sc);
      expect(warn.mock.calls).toEqual([[SELF]]);
    },
  );

  test.serial.if(DEV)(
    "a task that reads another re-runs at its landing without warning",
    async () => {
      expect.assertions(1);
      using warn = spyOn(console, "warn").mockImplementation(noop);
      const user = Promise.resolve(1);
      const sc = scope(() => {
        const u = task(() => user);
        task(() => {
          const v = get(u).value;
          return v === undefined ? Promise.withResolvers<number>().promise : Promise.resolve(v);
        });
      });
      await after(user);
      dispose(sc);
      expect(warn.mock.calls).toEqual([]);
    },
  );

  test.serial.if(DEV)(
    "two tasks whose subscribers write each other's input warn once each",
    async () => {
      expect.assertions(2);
      using warn = spyOn(console, "warn").mockImplementation(noop);
      const a = signal(0);
      const b = signal(0);
      const loads: Promise<number>[] = [];
      const load = (v: number): Promise<number> => {
        // Eight landings, then loads that never settle end the ping-pong
        const p = loads.length < 8 ? Promise.resolve(v) : Promise.withResolvers<number>().promise;
        loads.push(p);
        return p;
      };
      const sc = scope(() => {
        const ta = task(() => load(get(a)));
        const tb = task(() => load(get(b)));
        effect(() => {
          const s = get(ta);
          if (s.status === TaskStatus.Ready) set(b, s.value + 1);
        });
        effect(() => {
          const s = get(tb);
          if (s.status === TaskStatus.Ready) set(a, s.value + 1);
        });
      });
      // oxlint-disable-next-line no-await-in-loop -- each load exists once the one before it lands
      for (let i = 0; i < 8; i++) await after(loads[i]);
      dispose(sc);
      expect(warn.mock.calls).toEqual([[SELF], [SELF]]);
      expect(loads.length).toBeGreaterThan(8);
    },
  );

  test.serial.if(DEV)(
    "a landing that runs another task, whose landing runs nothing back, does not warn",
    async () => {
      expect.assertions(1);
      using warn = spyOn(console, "warn").mockImplementation(noop);
      const a = signal(0);
      const b = signal(0);
      const loads: Promise<number>[] = [];
      const load = (v: number): Promise<number> => {
        const p = Promise.resolve(v);
        loads.push(p);
        return p;
      };
      const sc = scope(() => {
        const ta = task(() => load(get(a)));
        task(() => load(get(b)));
        effect(() => {
          const s = get(ta);
          if (s.status === TaskStatus.Ready) set(b, s.value + 1);
        });
      });
      set(a, 1);
      // oxlint-disable-next-line no-await-in-loop -- each load exists once the one before it lands
      for (const p of loads) await after(p);
      dispose(sc);
      expect(warn.mock.calls).toEqual([]);
    },
  );

  test.serial.if(DEV)("landings and input changes between them do not warn", async () => {
    expect.assertions(1);
    using warn = spyOn(console, "warn").mockImplementation(noop);
    const id = signal(0);
    const loads: Promise<number>[] = [];
    const sc = scope(() => {
      const t = task(() => {
        const p = Promise.resolve(get(id));
        loads.push(p);
        return p;
      });
      effect(() => {
        get(t);
      });
    });
    await after(loads[0]);
    set(id, 1);
    await after(loads[1]);
    dispose(sc);
    expect(warn.mock.calls).toEqual([]);
  });

  test.serial.if(DEV)("a reload after a landing whose subscriber threw does not warn", async () => {
    expect.assertions(1);
    using warn = spyOn(console, "warn").mockImplementation(noop);
    const id = signal(0);
    const first = Promise.resolve(0);
    const { r: sc, errors } = catching(() =>
      scope(() => {
        const t = task(() => (get(id) === 0 ? first : Promise.withResolvers<number>().promise));
        effect(() => {
          if (get(t).status === TaskStatus.Ready) throw new Error("reader");
        });
      }),
    );
    await turn();
    set(id, 1);
    dispose(sc);
    expect([errors, warn.mock.calls]).toStrictEqual([[new Error("reader")], []]);
  });

  test.serial.if(DEV)(
    "an effect that makes a task and reads it warns after 10 landings",
    async () => {
      expect.assertions(2);
      using warn = spyOn(console, "warn").mockImplementation(noop);
      const loads: Promise<number>[] = [];
      const sc = scope(() => {
        effect(() => {
          get(
            task(() => {
              // Twelve landings, then a load that never settles ends the loop
              const p =
                loads.length < 12
                  ? Promise.resolve(loads.length)
                  : Promise.withResolvers<number>().promise;
              loads.push(p);
              return p;
            }),
          );
        });
      });
      // oxlint-disable-next-line no-await-in-loop -- each load exists once the one before it lands
      for (let i = 0; i < 12; i++) await after(loads[i]);
      dispose(sc);
      expect(warn.mock.calls).toEqual([[CHURN]]);
      expect(loads).toHaveLength(13);
    },
  );

  test.serial.if(DEV)(
    "a landing that makes one task (a page shown on landing) does not warn",
    async () => {
      expect.assertions(1);
      using warn = spyOn(console, "warn").mockImplementation(noop);
      const loads: Promise<number>[] = [];
      const load = (): Promise<number> => {
        const p = Promise.resolve(loads.length);
        loads.push(p);
        return p;
      };
      const sc = scope(() => {
        const t = task(load);
        // The details page appears when the list lands and loads its own data
        effect(() => {
          if (get(t).status === TaskStatus.Ready) task(load);
        });
      });
      await after(loads[0]);
      await after(loads[1]);
      dispose(sc);
      expect(warn.mock.calls).toEqual([]);
    },
  );

  // Regression: one count for all landings warned here, at the 10th row
  test.serial.if(DEV)(
    "landings of 10 rows that each make a task (details shown on landing) do not warn",
    async () => {
      expect.assertions(1);
      using warn = spyOn(console, "warn").mockImplementation(noop);
      const rows = Array.from({ length: 10 }, (_, i) => Promise.resolve(i));
      const sc = scope(() => {
        for (const row of rows) {
          const t = task(() => row);
          effect(() => {
            if (get(t).status === TaskStatus.Ready) {
              task(() => Promise.withResolvers<number>().promise);
            }
          });
        }
      });
      await after(rows[9]);
      dispose(sc);
      expect(warn.mock.calls).toEqual([]);
    },
  );

  // Regression: one count for all landings missed it, reset by every landing that made no task
  test.serial.if(DEV)(
    "an effect that makes a task and reads it warns though other landings come between",
    async () => {
      expect.assertions(2);
      using warn = spyOn(console, "warn").mockImplementation(noop);
      const loads: Promise<number>[] = [];
      const sc = scope(() => {
        effect(() => {
          // Lands before the task the effect reads, each time; its subscriber makes no task
          const side = task(() => Promise.resolve(0));
          effect(() => {
            get(side);
          });
          get(
            task(() => {
              const p =
                loads.length < 12
                  ? Promise.resolve(loads.length)
                  : Promise.withResolvers<number>().promise;
              loads.push(p);
              return p;
            }),
          );
        });
      });
      // oxlint-disable-next-line no-await-in-loop -- each load exists once the one before it lands
      for (let i = 0; i < 12; i++) await after(loads[i]);
      dispose(sc);
      expect(warn.mock.calls).toEqual([[CHURN]]);
      expect(loads).toHaveLength(13);
    },
  );

  test.serial.if(DEV)(
    "an effect that makes a task and reads it warns though it first makes one that lands at once",
    async () => {
      expect.assertions(1);
      using warn = spyOn(console, "warn").mockImplementation(noop);
      // A plain value: it lands inside the landing that made its task
      const loads: Promise<number>[] = [];
      const sc = scope(() => {
        effect(() => {
          task(() => 0);
          get(
            task(() => {
              const p =
                loads.length < 12
                  ? Promise.resolve(loads.length)
                  : Promise.withResolvers<number>().promise;
              loads.push(p);
              return p;
            }),
          );
        });
      });
      // oxlint-disable-next-line no-await-in-loop -- each load exists once the one before it lands
      for (let i = 0; i < 12; i++) await after(loads[i]);
      dispose(sc);
      expect(warn.mock.calls).toEqual([[CHURN]]);
    },
  );

  const LOST =
    "stage1: a task's load landed over a local set; keep a local value in a signal of its own (progress: set a pending record)";
  const SELF_WRITE =
    "stage1: a task's fn wrote a signal it had read; that write does not run it again (write to it in a sub callback for that signal)";
  const STARVED =
    "stage1: 100 runs of a task in a row, each before the last one's load landed; none lands until they stop (pause in fn, or wait for the landing)";

  const never = (): Promise<never> => Promise.withResolvers<never>().promise;

  /** What `during` led a task of `fn` to warn of. */
  const warnings = async <T>(
    fn: () => T | PromiseLike<T>,
    during?: (t: Task<T>) => void | Promise<void>,
  ): Promise<unknown[]> => {
    using warn = spyOn(console, "warn").mockImplementation(noop);
    let t!: Task<T>;
    const sc = scope(() => {
      t = task(fn);
    });
    await during?.(t);
    await turn();
    dispose(sc);
    return warn.mock.calls.flat() as unknown[];
  };

  /** `times` writes of `tick`. */
  const ticks = (tick: Signal<number>, times: number): void => {
    for (let i = 0; i < times; i++) set(tick, tick.v + 1);
  };

  test.serial.if(DEV)("a value that lands over a local value warns", async () => {
    expect.assertions(1);
    const load = Promise.withResolvers<string>();
    const said = await warnings(
      () => load.promise,
      (t) => {
        set(t, { status: TaskStatus.Ready, value: "mine" });
        load.resolve("theirs");
      },
    );
    expect(said).toEqual([LOST]);
  });

  test.serial.if(DEV)("a value that lands over a local error warns", async () => {
    expect.assertions(1);
    const load = Promise.withResolvers<string>();
    const said = await warnings(
      () => load.promise,
      (t) => {
        set(t, { status: TaskStatus.Error, value: undefined, error: "timeout" });
        load.resolve("late");
      },
    );
    expect(said).toEqual([LOST]);
  });

  test.serial.if(DEV)("a promised IDLE that lands over a local value warns", async () => {
    expect.assertions(1);
    const load = Promise.withResolvers<Idle>();
    const said = await warnings<unknown>(
      () => load.promise,
      (t) => {
        set(t, { status: TaskStatus.Ready, value: 1 });
        load.resolve(IDLE);
      },
    );
    expect(said).toEqual([LOST]);
  });

  test.serial.if(DEV)("values that land over local values warn once per task", async () => {
    expect.assertions(1);
    const id = signal(0);
    const said = await warnings(
      () => Promise.resolve(get(id)),
      async (t) => {
        for (let i = 1; i < 4; i++) {
          set(id, i);
          set(t, { status: TaskStatus.Ready, value: -i });
          // oxlint-disable-next-line no-await-in-loop -- each lands before the next
          await turn();
        }
      },
    );
    expect(said).toEqual([LOST]);
  });

  test.serial.if(DEV)(
    "a value that lands over a pending record (progress) does not warn",
    async () => {
      expect.assertions(1);
      const load = Promise.withResolvers<string>();
      const said = await warnings(
        () => load.promise,
        (t) => {
          set(t, { status: TaskStatus.Pending, value: "half" });
          load.resolve("whole");
        },
      );
      expect(said).toEqual([]);
    },
  );

  test.serial.if(DEV)("a rejection that lands over a local value does not warn", async () => {
    expect.assertions(1);
    const load = Promise.withResolvers<string>();
    const said = await warnings(
      () => load.promise,
      (t) => {
        set(t, { status: TaskStatus.Ready, value: "mine" });
        load.reject(new Error("no"));
      },
    );
    expect(said).toEqual([]);
  });

  test.serial.if(DEV)("a load after a local value does not warn", async () => {
    expect.assertions(1);
    const id = signal(0);
    const said = await warnings(
      () => Promise.resolve(get(id)),
      async (t) => {
        await turn();
        set(t, { status: TaskStatus.Ready, value: 5 });
        set(id, 1);
      },
    );
    expect(said).toEqual([]);
  });

  test.serial.if(DEV)("a load after a throw does not warn", async () => {
    expect.assertions(1);
    const id = signal(0);
    const said = await warnings(
      () => {
        if (get(id) === 0) throw new Error("no");
        return Promise.resolve(1);
      },
      () => {
        set(id, 1);
      },
    );
    expect(said).toEqual([]);
  });

  test.serial.if(DEV)("a fn that writes a signal it read warns", async () => {
    expect.assertions(1);
    const id = signal(" a");
    const said = await warnings(() => {
      const key = get(id);
      set(id, key.trim());
      return Promise.resolve(key);
    });
    expect(said).toEqual([SELF_WRITE]);
  });

  test.serial.if(DEV)("an async fn that writes one before its first await warns", async () => {
    expect.assertions(1);
    const id = signal(1);
    const said = await warnings(async () => {
      if (get(id) === 1) set(id, 2);
      await turn();
    });
    expect(said).toEqual([SELF_WRITE]);
  });

  test.serial.if(DEV)("an untracked loader that writes one fn read warns", async () => {
    expect.assertions(1);
    const id = signal(1);
    const said = await warnings(() => {
      const key = get(id);
      return untracked(() => {
        set(id, 2);
        return Promise.resolve(key);
      });
    });
    expect(said).toEqual([SELF_WRITE]);
  });

  test.serial.if(DEV)("a fn that writes one in a later run warns", async () => {
    expect.assertions(1);
    const id = signal(1);
    const said = await warnings(
      () => {
        if (get(id) === 2) set(id, 3);
        return Promise.resolve(id.v);
      },
      () => {
        set(id, 2);
      },
    );
    expect(said).toEqual([SELF_WRITE]);
  });

  test.serial.if(DEV)("a fn that writes one in each run warns once", async () => {
    expect.assertions(1);
    const id = signal(1);
    const said = await warnings(
      () => {
        set(id, get(id) + 1);
        return Promise.resolve(id.v);
      },
      () => {
        set(id, 10);
        set(id, 20);
      },
    );
    expect(said).toEqual([SELF_WRITE]);
  });

  test.serial.if(DEV)("a fn that writes a signal it did not read does not warn", async () => {
    expect.assertions(1);
    const other = signal(0);
    const said = await warnings(() => {
      set(other, 1);
      return Promise.resolve(1);
    });
    expect(said).toEqual([]);
  });

  test.serial.if(DEV)("a fn that reads one after it wrote it does not warn", async () => {
    expect.assertions(1);
    const id = signal(1);
    const said = await warnings(() => {
      set(id, 2);
      return Promise.resolve(get(id));
    });
    expect(said).toEqual([]);
  });

  test.serial.if(DEV)(
    "a fn that reads one, writes it, and reads it again does not warn",
    async () => {
      expect.assertions(1);
      const id = signal(" a");
      const said = await warnings(() => {
        set(id, get(id).trim());
        return Promise.resolve(get(id));
      });
      expect(said).toEqual([]);
    },
  );

  test.serial.if(DEV)("a fn that writes one after an await does not warn", async () => {
    expect.assertions(1);
    const id = signal(1);
    const said = await warnings(async () => {
      const key = get(id);
      await Promise.resolve();
      if (key === 1) set(id, 2);
    });
    expect(said).toEqual([]);
  });

  test.serial.if(DEV)("a fn that reads a NaN does not warn", async () => {
    expect.assertions(1);
    const id = signal(Number.NaN);
    const said = await warnings(() => Promise.resolve(get(id)));
    expect(said).toEqual([]);
  });

  // Regression: what a run has not read (again) yet is the last run's, with its values
  test.serial.if(DEV)(
    "a signal that the last run read, and this one does not, does not warn",
    async () => {
      expect.assertions(1);
      const on = signal(true);
      const id = signal(1);
      const said = await warnings(
        () => Promise.resolve(get(on) ? get(id) : 0),
        () => {
          batch(() => {
            set(on, false);
            set(id, 2);
          });
        },
      );
      expect(said).toEqual([]);
    },
  );

  // Regression: without a cursor, every link is the last run's
  test.serial.if(DEV)(
    "a run that reads nothing, after one that read a signal, does not warn",
    async () => {
      expect.assertions(1);
      const id = signal(1);
      let first = true;
      const said = await warnings(
        () => {
          if (first) get(id);
          first = false;
          return Promise.resolve();
        },
        () => {
          set(id, 2);
        },
      );
      expect(said).toEqual([]);
    },
  );

  test.serial.if(DEV)("100 runs that each supersede a load in flight warn", async () => {
    expect.assertions(1);
    const tick = signal(0);
    const said = await warnings(
      () => {
        get(tick);
        return never();
      },
      () => {
        ticks(tick, 100);
      },
    );
    expect(said).toEqual([STARVED]);
  });

  test.serial.if(DEV)("99 runs that each supersede a load in flight do not warn", async () => {
    expect.assertions(1);
    const tick = signal(0);
    const said = await warnings(
      () => {
        get(tick);
        return never();
      },
      () => {
        ticks(tick, 99);
      },
    );
    expect(said).toEqual([]);
  });

  test.serial.if(DEV)("a landing between such runs starts their count again", async () => {
    expect.assertions(1);
    const tick = signal(0);
    const said = await warnings(
      () => (get(tick) === 60 ? Promise.resolve() : never()),
      async () => {
        ticks(tick, 60);
        await turn();
        ticks(tick, 60);
      },
    );
    expect(said).toEqual([]);
  });

  test.serial.if(DEV)("a plain value between such runs starts their count again", async () => {
    expect.assertions(1);
    const tick = signal(0);
    const said = await warnings(
      () => (get(tick) === 60 ? undefined : never()),
      () => {
        ticks(tick, 120);
      },
    );
    expect(said).toEqual([]);
  });

  test.serial.if(DEV)("200 such runs with a landing after each 100 warn once", async () => {
    expect.assertions(1);
    const tick = signal(0);
    const said = await warnings(
      () => (get(tick) === 100 ? Promise.resolve() : never()),
      async () => {
        ticks(tick, 100);
        await turn();
        ticks(tick, 101);
      },
    );
    expect(said).toEqual([STARVED]);
  });

  test.serial.if(DEV)("idle runs do not warn", async () => {
    expect.assertions(1);
    const tick = signal(0);
    const said = await warnings(
      () => {
        get(tick);
        return IDLE;
      },
      () => {
        ticks(tick, 200);
      },
    );
    expect(said).toEqual([]);
  });

  const MISUSE = "stage1: a development check's error became a task's error state";

  /** A development check's error, thrown in both builds. */
  const misuse = new Error("stage1: get of a disposed computed");

  test.serial("a stage1 development error thrown in fn becomes the error state", () => {
    expect.assertions(1);
    using _ = spyOn(console, "error").mockImplementation(noop);
    let t!: Task<number>;
    const sc = scope(() => {
      t = task<number>(() => {
        throw misuse;
      });
    });
    dispose(sc);
    expect(t.v).toEqual({ status: TaskStatus.Error, value: undefined, error: misuse });
  });

  test.serial(
    "a stage1 development error a load rejects with becomes the error state",
    async () => {
      expect.assertions(1);
      using _ = spyOn(console, "error").mockImplementation(noop);
      const load = Promise.reject(misuse);
      let t!: Task<number>;
      const sc = scope(() => {
        t = task<number>(() => load);
      });
      await after(load);
      dispose(sc);
      expect(t.v).toEqual({ status: TaskStatus.Error, value: undefined, error: misuse });
    },
  );

  // Regression: the check for a development error threw, in development builds alone
  test("an error whose message is not a string becomes the error state", () => {
    expect.assertions(1);
    // No method of its own, and String() of it throws
    const odd = Object.assign(new Error("x"), { message: Object.create(null) as string });
    let t!: Task<number>;
    const sc = scope(() => {
      t = task<number>(() => {
        throw odd;
      });
    });
    dispose(sc);
    expect(t.v.status).toBe(TaskStatus.Error);
  });

  test("a thrown undefined becomes the error state", () => {
    expect.assertions(1);
    let t!: Task<number>;
    const sc = scope(() => {
      t = task<number>(() => {
        // oxlint-disable-next-line no-throw-literal, typescript/only-throw-error -- the input
        throw undefined;
      });
    });
    dispose(sc);
    expect(t.v).toEqual({ status: TaskStatus.Error, value: undefined, error: undefined });
  });

  test.serial.if(DEV)("a stage1 development error thrown in fn is logged", () => {
    expect.assertions(1);
    using log = spyOn(console, "error").mockImplementation(noop);
    const c = computed(() => 1);
    dispose(c);
    let t!: Task<number>;
    const sc = scope(() => {
      t = task(() => get(c));
    });
    dispose(sc);
    expect(log.mock.calls).toEqual([[MISUSE, (t.v as { error?: unknown }).error]]);
  });

  test.serial.if(DEV)("a stage1 development error a load rejects with is logged", async () => {
    expect.assertions(1);
    using log = spyOn(console, "error").mockImplementation(noop);
    const load = Promise.reject(misuse);
    const sc = scope(() => {
      task(() => load);
    });
    await after(load);
    dispose(sc);
    expect(log.mock.calls).toEqual([[MISUSE, misuse]]);
  });

  // A get, after an await, of a computed the disposed owner owned
  test.serial.if(DEV)(
    "a stage1 development error a load rejects with after disposal is not logged",
    async () => {
      expect.assertions(1);
      using log = spyOn(console, "error").mockImplementation(noop);
      const load = Promise.reject(misuse);
      const sc = scope(() => {
        task(() => load);
      });
      dispose(sc);
      await after(load);
      expect(log.mock.calls).toEqual([]);
    },
  );

  test.serial.if(DEV)("a load's own error is not logged", () => {
    expect.assertions(1);
    using log = spyOn(console, "error").mockImplementation(noop);
    const sc = scope(() => {
      task(() => {
        throw new Error("x");
      });
    });
    dispose(sc);
    expect(log.mock.calls).toEqual([]);
  });
});

describe("task in an app's build", () => {
  /**
   * Bundles an app whose entry is `export <names> from "stage1"`, unminified, as its build would in
   * `nodeEnv`.
   */
  const bundle = async (names: string, nodeEnv: string): Promise<string> => {
    const dir = await mkdtemp(`${tmpdir()}/task-test-`);
    try {
      await Bun.write(
        `${dir}/entry.ts`,
        `export ${names} from "${import.meta.dir}/../../src/index.ts";`,
      );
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

  // Unminified, Bun heads each bundled module's code with a comment naming its path
  const TASK_MODULE = /^\/\/ (?:.*\/)?src\/composables\/task\.ts$/mu;

  test("a production build of stage1 keeps none of task's check messages", async () => {
    expect.assertions(3);
    const code = await bundle("*", "production");
    expect(code).not.toContain("task run inside its own landing");
    expect(code).not.toContain("tasks in a row");
    expect(code).not.toContain("became a task's error state");
  });

  // Guards the test above: the strings find the checks when they are bundled
  test("a development build of stage1 keeps task's check messages", async () => {
    expect.assertions(3);
    const code = await bundle("*", "development");
    expect(code).toContain("task run inside its own landing");
    expect(code).toContain("tasks in a row");
    expect(code).toContain("became a task's error state");
  });

  test("a production app that uses no task bundles nothing of src/composables/task.ts", async () => {
    expect.assertions(1);
    expect(TASK_MODULE.exec(await bundle("{ effect, get, set, signal }", "production"))).toBeNull();
  });

  // Guards the test above: the pattern finds the module when it is bundled
  test("a production app that uses task bundles src/composables/task.ts", async () => {
    expect.assertions(1);
    expect(TASK_MODULE.test(await bundle("{ task }", "production"))).toBe(true);
  });
});
