// task, abortable, and reloadable with the rest of the library: the README "Async data" recipe and
// its bullets, and the traps of combining them with caches, resources, transactions, schedulers,
// listeners, and data changed in place.
//
// A test named "trap: …" pins documented behaviour that an app must avoid, and "Accepted" marks a
// tradeoff: a change that makes one fail may be an improvement, and then the documentation changes
// with it. Run in both modes: `bun test` and `NODE_ENV=production bun test`.

// The recipes' own forms:
// oxlint-disable no-await-in-loop no-unused-vars promise/prefer-await-to-callbacks
// oxlint-disable promise/prefer-await-to-then promise/prefer-catch require-await
// oxlint-disable typescript/no-confusing-void-expression typescript/strict-void-return
// oxlint-disable unicorn/no-useless-promise-resolve-reject unicorn/no-useless-undefined

import { describe, expect, spyOn, test } from "bun:test";
import { abortable } from "../../src/composables/abortable.ts";
import { leaseScope } from "../../src/composables/lease-scope.ts";
import { reloadable } from "../../src/composables/reloadable.ts";
import { IDLE, type Task, task, TaskStatus } from "../../src/composables/task.ts";
import { transaction } from "../../src/composables/transaction.ts";
import { when } from "../../src/composables/when.ts";
import { listen } from "../../src/events.ts";
import {
  batch,
  computed,
  defer,
  dispose,
  effect,
  get,
  owner,
  scheduledEffect,
  scheduledSub,
  type Scope,
  scope,
  set,
  type Signal,
  signal,
  sub,
  trigger,
  untracked,
  within,
} from "../../src/signal.ts";
import { loader, never, noop, own, report, shown, turn } from "../fixtures/async.ts";

describe("the README's recipe", () => {
  /** The recipe, its loader, and what it showed. */
  const recipe = (load: (key: number, abort: AbortSignal) => Promise<string>, id = signal(1)) => {
    const out: string[] = [];
    const made = own(() => {
      effect(() => {
        const key = get(id);
        const controller = new AbortController();
        let live = true;
        const show = (text: string): void => {
          if (live) {
            live = false;
            out.push(text);
          }
        };
        try {
          untracked(() => load(key, controller.signal)).then(show, (error: unknown) => {
            show(`error: ${String(error)}`);
          });
        } catch (error) {
          show(`error: ${String(error)}`);
        }
        return () => {
          if (live) {
            live = false;
            controller.abort();
          }
        };
      });
    });
    return { id, out, made };
  };

  // What abortable's handlers do in one call
  test.each(["recipe", "abortable"] as const)(
    "%s: the latest load alone is shown, and the last is aborted",
    async (form) => {
      expect.assertions(1);
      const l = loader<number, string>();
      const id = signal(1);
      const m =
        form === "recipe"
          ? recipe(l.load, id)
          : (() => {
              const out: string[] = [];
              const made = own(() => {
                effect(() => {
                  const key = get(id);
                  abortable(
                    (abort) => untracked(() => l.load(key, abort)),
                    (text) => out.push(text),
                    noop,
                  );
                });
              });
              return { id, out, made };
            })();
      set(id, 2);
      await l.calls[1].resolve("two");
      const aborted = l.calls.map((c) => c.abort?.aborted);
      m.made.end();
      expect([m.out, aborted]).toStrictEqual([["two"], [true, false]]);
    },
  );

  test("a synchronous throw of the loader is shown as its error", () => {
    expect.assertions(1);
    const m = recipe(() => {
      throw new Error("x");
    });
    m.made.end();
    expect(m.out).toStrictEqual(["error: Error: x"]);
  });

  test("what the loader reads is no input", () => {
    expect.assertions(1);
    const locale = signal("en");
    let loads = 0;
    const m = recipe(() => {
      get(locale);
      loads++;
      return never();
    });
    set(locale, "fr");
    m.made.end();
    expect(loads).toBe(1);
  });

  test("a loader that may give a plain value: an async function around it gives a promise either way", async () => {
    expect.assertions(1);
    const plain = (() => "cached") as unknown as () => Promise<string>;
    const m = recipe(async () => plain());
    await turn();
    m.made.end();
    expect(m.out).toStrictEqual(["cached"]);
  });

  // For a load that runs once, when a component is made: the scope's cleanup is the effect's
  test("in a scope, its end aborts the load in flight and drops its outcome", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const out: string[] = [];
    const made = scope(() => {
      const controller = new AbortController();
      let live = true;
      const show = (text: string): void => {
        if (live) {
          live = false;
          out.push(text);
        }
      };
      l.load(1, controller.signal).then(show, noop);
      return () => {
        if (live) {
          live = false;
          controller.abort();
        }
      };
    });
    dispose(made);
    await l.calls[0].resolve("one");
    expect([out, l.calls[0].abort?.aborted]).toStrictEqual([[], true]);
  });

  test("a load that has landed is not aborted by the next run", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const m = recipe(l.load);
    await l.calls[0].resolve("one");
    set(m.id, 2);
    m.made.end();
    expect(l.calls[0].abort?.aborted).toBe(false);
  });

  // In a process of its own: bun test fails the test that an unhandled rejection reaches
  test("what a subscriber throws as the outcome is shown is reported as an unhandled rejection", async () => {
    expect.assertions(1);
    expect(await report("recipe")).toBe("Error: reader");
  });

  // Why it is then(ok, err): a subscriber's throw must not be shown as the load's
  test("trap: with .catch, what a subscriber throws as the outcome is shown reaches the load's error handler", async () => {
    expect.assertions(1);
    const errors: string[] = [];
    Promise.resolve("ok")
      .then(() => {
        throw new Error("reader");
      })
      .catch((error: unknown) => errors.push(String(error)));
    await turn();
    expect(errors).toStrictEqual(["Error: reader"]);
  });

  describe("a loader that writes its own key before its first await", () => {
    test("trap: in an effect, nothing loads the new key", () => {
      expect.assertions(1);
      const id = signal(" a");
      const keys: string[] = [];
      using _ = own(() => {
        effect(() => {
          const key = get(id);
          keys.push(key);
          set(id, key.trim());
        });
      });
      expect(keys).toStrictEqual([" a"]);
    });

    test("in a subscription, with the last load's end in a variable, the new key is loaded and the old one aborted", () => {
      expect.assertions(1);
      const id = signal("a");
      const abortSignals: [string, AbortSignal][] = [];
      using _ = own(() => {
        let last: Scope | undefined;
        sub(id, (key) => {
          if (last) dispose(last);
          last = scope(() => {
            abortable(
              (abort) => {
                abortSignals.push([key, abort]);
                return never();
              },
              noop,
              noop,
            );
          });
          if (key !== key.trim()) set(id, key.trim());
        });
      });
      set(id, " b");
      expect(abortSignals.map(([key, s]) => [key, s.aborted])).toStrictEqual([
        ["a", true],
        [" b", true],
        ["b", false],
      ]);
    });
  });

  describe("what a continuation creates within its owner", () => {
    /**
     * Makes an effect in a continuation, before or after a write whose subscriber disposes the
     * owner.
     */
    const late = async (how: "create first" | "publish first" | "batch") => {
      const tick = signal(0);
      const ready = signal(false);
      let runs = 0;
      const parent = own(noop);
      using _ = own(() => {
        effect(() => {
          if (get(ready)) parent.end();
        });
      });
      const create = (): void => {
        effect(() => {
          get(tick);
          runs++;
        });
      };
      await Promise.resolve();
      try {
        within(parent.sc, () => {
          if (how === "create first") {
            create();
            set(ready, true);
          } else if (how === "publish first") {
            set(ready, true);
            create();
          } else {
            batch(() => {
              set(ready, true);
              create();
            });
          }
        });
      } catch {
        // Development builds throw for "publish first"
      }
      runs = 0;
      set(tick, 1);
      return runs;
    };

    test.each(["create first", "batch"] as const)("%s: it ends with the owner", async (how) => {
      expect.assertions(1);
      expect(await late(how)).toBe(0);
    });

    // oxlint-disable-next-line node/no-process-env
    test.if(process.env.NODE_ENV === "production")("trap: publish first: it lives on", async () => {
      expect.assertions(1);
      expect(await late("publish first")).toBe(1);
    });
  });
});

describe("steps of a load", () => {
  test("a pause as the first step, cut by the abort: only the last key is asked for", async () => {
    expect.assertions(1);
    const id = signal(1);
    const asked: number[] = [];
    const pauses: (() => void)[] = [];
    using _ = own(() =>
      task(() => {
        const key = get(id);
        return abortable(async (abort) => {
          const { promise, resolve } = Promise.withResolvers<undefined>();
          pauses.push(() => {
            resolve(undefined);
          });
          await promise;
          if (!abort.aborted) asked.push(key);
          return key;
        });
      }),
    );
    set(id, 2);
    set(id, 3);
    for (const go of pauses) go();
    await turn();
    expect(asked).toStrictEqual([3]);
  });

  test("a load that retries in its own chain stops when it is superseded", async () => {
    expect.assertions(1);
    const id = signal(1);
    const asked: string[] = [];
    let fail = Promise.withResolvers<never>();
    using _ = own(() =>
      task(() => {
        const key = get(id);
        return abortable(async (abort) => {
          for (let i = 0; i < 3 && !abort.aborted; i++) {
            asked.push(`${key}.${i}`);
            const step = fail;
            try {
              return await step.promise;
            } catch {
              // Again
            }
          }
          return undefined;
        });
      }),
    );
    const first = fail;
    fail = Promise.withResolvers();
    set(id, 2);
    first.reject(new Error("x"));
    await turn();
    expect(asked).toStrictEqual(["1.0", "2.0"]);
  });

  // The task drops the outcome, not the code: ask the signal between steps
  test("trap: a step that does not ask its signal goes on after the run's end", async () => {
    expect.assertions(1);
    const id = signal(1);
    const sent: number[] = [];
    const step = Promise.withResolvers<undefined>();
    using _ = own(() =>
      task(async () => {
        const key = get(id);
        await step.promise;
        sent.push(key);
      }),
    );
    set(id, 2);
    step.resolve(undefined);
    await turn();
    expect(sent).toStrictEqual([1, 2]);
  });

  test("progress: pending records that a load writes as it goes, and its landing after them", async () => {
    expect.assertions(1);
    const steps = [Promise.withResolvers<undefined>(), Promise.withResolvers<undefined>()];
    const seen: string[] = [];
    using t = own((): Task<string> => {
      const r: Task<string> = task(() =>
        abortable(async (abort) => {
          for (const [i, { promise }] of steps.entries()) {
            await promise;
            if (!abort.aborted) set(r, { status: TaskStatus.Pending, value: `part ${i}` });
          }
          return "all";
        }),
      );
      effect(() => {
        seen.push(shown(r));
        get(r);
      });
      return r;
    });
    for (const { resolve } of steps) {
      resolve(undefined);
      await turn();
    }
    expect(seen).toStrictEqual([
      "pending:undefined",
      "pending:part 0",
      "pending:part 1",
      "ready:all",
    ]);
  });

  test("a reload by a timer keeps the value between polls, and stops with its owner", async () => {
    expect.assertions(1);
    let n = 0;
    const seen: string[] = [];
    const load = reloadable(() => Promise.resolve(++n));
    const t = own(() => {
      const r = task(load);
      effect(() => {
        get(r);
        seen.push(shown(r));
      });
      return r;
    });
    await turn();
    load.reload();
    await turn();
    t.end();
    load.reload();
    await turn();
    expect(seen).toStrictEqual(["pending:undefined", "ready:1", "pending:1", "ready:2"]);
  });

  // "The latest run wins" has a price
  test("trap: reloads that come faster than the load land nothing until they stop", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const load = reloadable(() => l.load(1));
    using t = own(() => task(load));
    for (let i = 0; i < 5; i++) {
      load.reload();
      await l.calls.at(-2)?.resolve(`load ${i}`);
    }
    const during = shown(t.r);
    await l.calls.at(-1)?.resolve("the last");
    expect([during, shown(t.r)]).toStrictEqual(["pending:undefined", "ready:the last"]);
  });
});

describe("local changes", () => {
  // A set of the task is taken away by the load in flight (examples/inbox)
  test("an optimistic value in a signal of its own, combined in a computed, outlives a landing", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const mine = signal<string | undefined>(undefined);
    using both = own(() => {
      const t = task(() => l.load(1));
      return computed(() => get(mine) ?? get(t).value);
    });
    set(mine, "draft");
    await l.calls[0].resolve("server");
    const during = get(both.r);
    set(mine, undefined);
    expect([during, get(both.r)]).toStrictEqual(["draft", "server"]);
  });

  test("a local value that fn reads drops the load in flight", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const mine = signal<string | undefined>(undefined);
    using t = own(() => task(() => get(mine) ?? l.load(1)));
    set(mine, "logged out");
    await l.calls[0].resolve("server");
    expect(shown(t.r)).toBe("ready:logged out");
  });

  test("trap: a set of the task to cancel its load does not: the load lands over it", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    using t = own(() => task(() => l.load(1)));
    set(t.r, { status: TaskStatus.Ready, value: "logged out" });
    await l.calls[0].resolve("the session");
    expect(shown(t.r)).toBe("ready:the session");
  });

  test("a cancel is an input: IDLE for it aborts and drops the load", async () => {
    expect.assertions(1);
    const l = loader<number, string>(false);
    const on = signal(true);
    using t = own(() => task(() => (get(on) ? abortable((abort) => l.load(1, abort)) : IDLE)));
    set(on, false);
    await l.calls[0].resolve("late");
    expect([l.calls[0].abort?.aborted, shown(t.r)]).toStrictEqual([true, "idle:undefined"]);
  });

  // A pending record put back late: nothing is in flight to land over it
  test("trap: a pending record put back after the landing stays pending", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    using t = own(() => task(() => l.load(1)));
    const before = t.r.v;
    await l.calls[0].resolve("a");
    set(t.r, before);
    await turn();
    expect(shown(t.r)).toBe("pending:undefined");
  });
});

describe("a load whose outcome has to be closed", () => {
  interface Res {
    readonly id: number;
    open: boolean;
  }
  /** Opens by hand; `closed` are those closed. */
  const opener = () => {
    const opens: ((r: Res) => void)[] = [];
    const all: Res[] = [];
    const open = async (id: number): Promise<Res> => {
      const { promise, resolve } = Promise.withResolvers<Res>();
      opens.push(resolve);
      const r = await promise;
      all.push(r);
      return r;
    };
    const arrive = async (at: number): Promise<void> => {
      opens[at]({ id: at, open: true });
      await turn();
    };
    return { open, arrive, openOnes: () => all.filter((r) => r.open).map((r) => r.id) };
  };
  const close = (r: Res): void => {
    r.open = false;
  };
  /** What `opening` gives, closed at the owner's end, or when it comes, if that is later. */
  const opened = (opening: Promise<Res>): Promise<Res> => {
    let over = false;
    let here: Res | undefined;
    defer(() => {
      over = true;
      if (here) close(here);
    });
    return opening.then((r) => {
      if (over) close(r);
      here = r;
      return r;
    });
  };

  // Nobody is told of a dropped outcome, so nobody closes it
  test("trap: what a superseded load opens stays open", async () => {
    expect.assertions(1);
    const o = opener();
    const id = signal(1);
    using _ = own(() => task(() => o.open(get(id))));
    set(id, 2);
    await o.arrive(0);
    expect(o.openOnes()).toStrictEqual([0]);
  });

  test("given to the run's owner where it arrives, it is closed", async () => {
    expect.assertions(1);
    const o = opener();
    const id = signal(1);
    const t = own(() => task(() => opened(o.open(get(id)))));
    set(id, 2);
    await o.arrive(0);
    await o.arrive(1);
    const during = o.openOnes();
    t.end();
    expect([during, o.openOnes()]).toStrictEqual([[1], []]);
  });

  // It is right for data: read a resource while the task is Ready, and only then
  test("trap: while the next one loads, the kept value is the last one, closed", async () => {
    expect.assertions(1);
    const o = opener();
    const id = signal(1);
    using t = own(() => task(() => opened(o.open(get(id)))));
    await o.arrive(0);
    set(id, 2);
    expect([t.r.v.status, t.r.v.value?.open]).toStrictEqual([TaskStatus.Pending, false]);
  });
});

describe("one request for several callers", () => {
  // Put the load in the shared generation instead, which ends on the last release
  test("trap: a shared promise under the first caller's signal fails for the second when the first ends", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    let shared: Promise<string> | undefined;
    const caller = (): ReturnType<typeof own<Task<string>>> =>
      own(() =>
        task(() =>
          abortable((abort) => {
            shared ??= l.load(1, abort);
            return shared;
          }),
        ),
      );
    const [a, b] = [caller(), caller()];
    a.end();
    await turn();
    const { status } = b.r.v;
    b.end();
    expect(status).toBe(TaskStatus.Error);
  });

  test("a task in a leaseScope generation is loaded once, and lands for every holder", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    using app = own(noop);
    const state = signal<string | undefined>(undefined);
    const acquire = leaseScope(app.sc, () => {
      const t = task(() => abortable((abort) => l.load(1, abort)));
      effect(() => {
        set(state, get(t).value);
      });
    });
    const [a, b] = [
      own(() => {
        defer(acquire());
      }),
      own(() => {
        defer(acquire());
      }),
    ];
    a.end();
    await l.calls[0].resolve("loaded");
    b.end();
    expect([l.calls.length, state.v]).toStrictEqual([1, "loaded"]);
  });

  test("one promise in two tasks lands in both, though one is superseded or ends first", async () => {
    expect.assertions(1);
    const { promise, resolve } = Promise.withResolvers<string>();
    const a = own(() => task(() => promise));
    using b = own(() => task(() => promise));
    a.end();
    resolve("shared");
    await turn();
    expect([shown(a.r), shown(b.r)]).toStrictEqual(["pending:undefined", "ready:shared"]);
  });

  // A plain value lands at once: a cache hit shows no pending state, and nothing of the last key
  test("a cache of values: a hit lands at once, a cache of promises shows the last key's value first", async () => {
    expect.assertions(1);
    const seen: Record<string, string[]> = { values: [], promises: [] };
    for (const kind of ["values", "promises"] as const) {
      const id = signal("a");
      using _ = own(() => {
        const t = task((): string | Promise<string> =>
          kind === "values" ? get(id) : Promise.resolve(get(id)),
        );
        effect(() => {
          get(t);
          seen[kind].push(shown(t));
        });
      });
      await turn();
      seen[kind].length = 0;
      set(id, "b");
      await turn();
    }
    expect(seen).toStrictEqual({ values: ["ready:b"], promises: ["pending:a", "ready:b"] });
  });
});

describe("commands and subscriptions", () => {
  // It is no load: start it where the user asks for it
  test("trap: a save under abortable is aborted by its owner's end", () => {
    expect.assertions(1);
    const l = loader<string, string>(false);
    const dialog = own(() => {
      abortable((abort) => l.load("draft", abort), noop, noop);
    });
    dialog.end();
    expect(l.calls[0].abort?.aborted).toBe(true);
  });

  test("a subscription that fn makes before its first await ends with the run", async () => {
    expect.assertions(1);
    const source = new EventTarget();
    const id = signal(1);
    let heard = 0;
    using _ = own(() =>
      task(async () => {
        if (get(id) === 1) defer(listen(source, "delta", () => heard++));
        return Promise.resolve("snapshot");
      }),
    );
    await turn();
    source.dispatchEvent(new Event("delta"));
    set(id, 2);
    source.dispatchEvent(new Event("delta"));
    expect(heard).toBe(1);
  });

  // The defer is never called (development builds warn)
  test.serial(
    "trap: one that fn makes after an await outlives the task, and misses what came before",
    async () => {
      expect.assertions(1);
      using warn = spyOn(console, "warn").mockImplementation(noop);
      const source = new EventTarget();
      const heard: string[] = [];
      const snapshot = Promise.withResolvers<undefined>();
      const t = own(() =>
        task(async () => {
          await snapshot.promise;
          defer(listen(source, "delta", () => heard.push("delta")));
        }),
      );
      source.dispatchEvent(new Event("delta"));
      snapshot.resolve(undefined);
      await turn();
      t.end();
      source.dispatchEvent(new Event("delta"));
      expect(heard).toStrictEqual(["delta"]);
    },
  );

  test("a poll that reloads only a task that is not pending is not overtaken by its timer", async () => {
    expect.assertions(1);
    const l = loader<number, string>();
    const load = reloadable(() => l.load(1));
    using t = own(() => task(load));
    const tick = (): void => {
      if (t.r.v.status !== TaskStatus.Pending) load.reload();
    };
    tick();
    tick();
    await l.calls[0].resolve("slow");
    tick();
    expect([l.calls.length, shown(t.r)]).toStrictEqual([2, "pending:slow"]);
  });
});

describe("chained loads", () => {
  /** The posts of a user whose load can be reloaded; `read`: how the posts' fn reads its user. */
  const chain = (
    read: (user: Task<{ id: number }>, id: () => number | undefined) => number | undefined,
  ) => {
    const users = loader<number, { id: number }>();
    const posts = loader<number, string>();
    const user = reloadable(() => users.load(1));
    let at = 0;
    const post = reloadable(() => posts.load(at));
    const made = own(() => {
      const u = task(user);
      const id = computed(() => get(u).value?.id);
      return task(() => {
        const key = read(u, () => get(id));
        if (key === undefined) return IDLE;
        at = key;
        return post();
      });
    });
    return { users: users.calls, posts: posts.calls, user, post, made };
  };

  test("a failed user is not the posts' error: they are idle", async () => {
    expect.assertions(1);
    const c = chain((_user, id) => id());
    await c.users[0].reject(new Error("user"));
    c.made.end();
    expect(shown(c.made.r)).toBe("idle:undefined");
  });

  test("a refresh of the user to the same id loads no posts", async () => {
    expect.assertions(1);
    const c = chain((_user, id) => id());
    await c.users[0].resolve({ id: 7 });
    c.user.reload();
    await c.users[1].resolve({ id: 7 });
    c.made.end();
    expect(c.posts.length).toBe(1);
  });

  test("trap: nor does it try failed posts again: each level has a reload of its own", async () => {
    expect.assertions(1);
    const c = chain((_user, id) => id());
    await c.users[0].resolve({ id: 7 });
    await c.posts[0].reject(new Error("posts"));
    c.user.reload();
    await c.users[1].resolve({ id: 7 });
    const after = c.posts.length;
    c.post.reload();
    const retried = c.posts.length;
    c.made.end();
    expect([after, retried]).toStrictEqual([1, 2]);
  });

  test("trap: read in fn itself, the user loads the posts again with each of its records", async () => {
    expect.assertions(1);
    const c = chain((user) => get(user).value?.id);
    await c.users[0].resolve({ id: 7 });
    c.user.reload();
    await c.users[1].resolve({ id: 7 });
    c.made.end();
    expect(c.posts.length).toBe(3);
  });
});

describe("a scope per user", () => {
  // The counterpart of the gates' batch, below
  test("a logout and a login in one batch show nothing of the last user", async () => {
    expect.assertions(1);
    const user = signal<string | undefined>("ada");
    const seen: string[] = [];
    using _ = own(() => {
      let pane: Scope | undefined;
      sub(user, (u) => {
        if (pane) dispose(pane);
        pane = scope(() => {
          if (u === undefined) return;
          const t = task(() => (u === "ada" ? Promise.resolve("ada's data") : never()), "none");
          effect(() => {
            get(t);
            seen.push(`${u} ${shown(t)}`);
          });
        });
      });
    });
    await turn();
    const before = seen.splice(0).at(-1);
    batch(() => {
      set(user, undefined);
      set(user, "grace");
    });
    expect([before, ...seen]).toStrictEqual(["ada ready:ada's data", "grace pending:none"]);
  });
});

describe("data changed in place", () => {
  // Authority covers the record alone: change the data where the outcome lands, in a `sub` callback or a
  // handler
  test("trap: an fn that applies its data after an await does so for a superseded run", async () => {
    expect.assertions(1);
    const id = signal(1);
    const book: number[] = [];
    const steps = [Promise.withResolvers<undefined>(), Promise.withResolvers<undefined>()];
    using _ = own(() =>
      task(async () => {
        const key = get(id);
        await steps[key - 1].promise;
        book.push(key);
      }),
    );
    set(id, 2);
    steps[1].resolve(undefined);
    await turn();
    steps[0].resolve(undefined);
    await turn();
    expect(book).toStrictEqual([2, 1]);
  });

  test("abortable's handlers apply the current load's alone", async () => {
    expect.assertions(1);
    const id = signal(1);
    const book: number[] = [];
    using _ = own(() => {
      effect(() => {
        const key = get(id);
        abortable(
          () => Promise.resolve(key),
          (page) => book.push(page),
          noop,
        );
      });
    });
    set(id, 2);
    await turn();
    expect(book).toStrictEqual([2]);
  });

  test("trap: a computed of a value that is the same object tells its subscribers of the first landing only", async () => {
    expect.assertions(1);
    const book: number[] = [];
    let n = 0;
    let runs = 0;
    const load = reloadable(async () => {
      book.push(++n);
      return Promise.resolve(book);
    });
    using _ = own(() => {
      const t = task(load);
      const value = computed(() => get(t).value);
      effect(() => {
        get(value);
        runs++;
      });
    });
    await turn();
    load.reload();
    await turn();
    expect([runs, book.length]).toStrictEqual([2, 2]);
  });

  test("trap: a second subscription to one task applies each landing again", async () => {
    expect.assertions(1);
    const applied: string[] = [];
    using _ = own(() => {
      const t = task(() => Promise.resolve("page"));
      for (let i = 0; i < 2; i++) {
        sub(t, (s) => {
          if (s.status === TaskStatus.Ready) applied.push(s.value);
        });
      }
    });
    await turn();
    expect(applied).toStrictEqual(["page", "page"]);
  });

  test("a subscription to the task applies and tells in one step, a trigger included", async () => {
    expect.assertions(1);
    const book = signal<number[]>([]);
    const seen: number[] = [];
    using _ = own(() => {
      const t = task(() => Promise.resolve(1));
      sub(t, (s) => {
        if (s.status === TaskStatus.Ready) {
          book.v.push(s.value);
          trigger(book);
        }
      });
      effect(() => {
        seen.push(get(book).length);
      });
    });
    await turn();
    expect(seen).toStrictEqual([0, 1]);
  });
});

describe("transactions", () => {
  test("keys staged in one start one load, at its commit", () => {
    expect.assertions(1);
    const [a, b] = [signal(1), signal(1)];
    const keys: string[] = [];
    using _ = own(() =>
      task(() => {
        keys.push(`${get(a)}/${get(b)}`);
      }),
    );
    transaction((tx) => {
      tx.set(a, 2);
      tx.set(b, 2);
    });
    expect(keys).toStrictEqual(["1/1", "2/2"]);
  });

  test("keys staged in one that throws start none", () => {
    expect.assertions(2);
    const a = signal(1);
    let runs = 0;
    using _ = own(() =>
      task(() => {
        get(a);
        runs++;
      }),
    );
    expect(() =>
      transaction((tx): undefined => {
        tx.set(a, 2);
        throw new Error("refused");
      }),
    ).toThrow("refused");
    expect(runs).toBe(1);
  });

  test("in fn, what a load's check refuses is the task's error, and writes nothing", () => {
    expect.assertions(1);
    const total = signal(0);
    using t = own(() =>
      task(() =>
        transaction((tx) => {
          tx.set(total, 1);
          if (tx.get(total) === 1) throw new Error("refused");
          return 1;
        }),
      ),
    );
    expect([shown(t.r), total.v]).toStrictEqual(["error:undefined!Error: refused", 0]);
  });

  // Commit where the outcome lands
  test("trap: after an await in fn, a superseded run commits too", async () => {
    expect.assertions(1);
    const id = signal(1);
    const total = signal(0);
    const steps = [Promise.withResolvers<undefined>(), Promise.withResolvers<undefined>()];
    using _ = own(() =>
      task(async () => {
        const key = get(id);
        await steps[key - 1].promise;
        transaction((tx) => {
          tx.set(total, key);
        });
      }),
    );
    set(id, 2);
    steps[1].resolve(undefined);
    await turn();
    steps[0].resolve(undefined);
    await turn();
    expect(total.v).toBe(1);
  });

  // Reload after it
  test("trap: a reload in one is not staged: it loads at once, by the values there were", () => {
    expect.assertions(1);
    const id = signal(1);
    const keys: number[] = [];
    const load = reloadable(() => {
      keys.push(get(id));
    });
    using _ = own(() => task(load));
    transaction((tx) => {
      tx.set(id, 2);
      load.reload();
    });
    expect(keys).toStrictEqual([1, 1, 2]);
  });

  // The savepoint tells a refusal from what a subscriber throws
  test("trap: a catch around one takes a subscriber's throw for a refusal, with the values written", () => {
    expect.assertions(1);
    const total = signal(0);
    let refused = "";
    using _ = own(() => {
      effect(() => {
        if (get(total) === 1) throw new Error("reader");
      });
      try {
        transaction((tx) => {
          tx.set(total, 1);
        });
      } catch (error) {
        refused = String(error);
      }
    });
    expect([refused, total.v]).toStrictEqual(["Error: reader", 1]);
  });

  test("a catch around its savepoint takes a refusal alone", () => {
    expect.assertions(2);
    const total = signal(0);
    let refused = "";
    expect(() => {
      using _ = own(() => {
        effect(() => {
          if (get(total) === 1) throw new Error("reader");
        });
      });
      transaction((tx) => {
        try {
          tx.transaction((inner) => {
            inner.set(total, 1);
          });
        } catch (error) {
          refused = String(error);
        }
      });
    }).toThrow("reader");
    expect(refused).toBe("");
  });
});

describe("schedulers", () => {
  /** A scheduler by hand. */
  const pacer = () => {
    const waiting: (() => void)[] = [];
    return {
      later: (run: () => void) => waiting.push(run),
      frame: (): void => {
        for (const run of waiting.splice(0)) run();
      },
    };
  };

  test("after a load: two landings in a frame are one call, and a failure that a landing replaced is not shown", async () => {
    expect.assertions(1);
    const p = pacer();
    const told: string[] = [];
    let n = 0;
    const load = reloadable(() =>
      ++n === 2 ? Promise.reject(new Error("x")) : Promise.resolve(n),
    );
    using _ = own(() => {
      const t = task(load);
      scheduledSub(t, () => told.push(shown(t)), p.later);
    });
    p.frame();
    for (let i = 0; i < 3; i++) {
      await turn();
      load.reload();
    }
    await turn();
    told.length = 0;
    p.frame();
    expect(told).toStrictEqual(["ready:4"]);
  });

  // Schedule the runners, or the key: not the load
  test("trap: before a load, in a scheduledEffect, the last key's load lands under the new key until the frame", async () => {
    expect.assertions(1);
    const p = pacer();
    const id = signal(1);
    const told: string[] = [];
    const { promise, resolve } = Promise.withResolvers<string>();
    using _ = own(() => {
      scheduledEffect(() => {
        const key = get(id);
        abortable(
          () => (key === 1 ? promise : never()),
          (value) => told.push(`${value} under ${id.v}`),
          noop,
        );
      }, p.later);
    });
    set(id, 2);
    resolve("one");
    await turn();
    expect(told).toStrictEqual(["one under 2"]);
  });

  test("a task over a paced key loads a key that was undone before the frame not at all", () => {
    expect.assertions(1);
    const p = pacer();
    const id = signal(1);
    const keys: number[] = [];
    using _ = own(() => {
      const paced = signal(id.v);
      scheduledSub(
        id,
        (key) => {
          set(paced, key);
        },
        p.later,
      );
      task(() => {
        keys.push(get(paced));
      });
    });
    set(id, 2);
    set(id, 1);
    p.frame();
    set(id, 3);
    p.frame();
    expect(keys).toStrictEqual([1, 3]);
  });

  // A subscription, scheduled or not, keeps what its calls deferred until its own end
  test("trap: an abort put in a defer of a scheduledSub's fn does not come before its next call", () => {
    expect.assertions(1);
    const p = pacer();
    const id = signal(1);
    const abortSignals: AbortSignal[] = [];
    using warn = spyOn(console, "warn").mockImplementation(noop);
    using _ = own(() => {
      scheduledSub(
        id,
        () => {
          abortable(
            (abort) => {
              abortSignals.push(abort);
              return never();
            },
            noop,
            noop,
          );
        },
        p.later,
      );
    });
    set(id, 2);
    p.frame();
    set(id, 3);
    p.frame();
    expect(abortSignals.map((s) => s.aborted)).toStrictEqual([false, false, false]);
  });
});

describe("listeners", () => {
  // A load's signal says "dropped", not "over": it is not aborted once the load has landed
  test("trap: a listener under a load's signal outlives the load that landed, and its owner", async () => {
    expect.assertions(1);
    const target = new EventTarget();
    let heard = 0;
    const run = own(() => {
      abortable(
        (signal_) => {
          listen(target, "x", () => heard++, { signal: signal_ });
          return Promise.resolve(1);
        },
        noop,
        noop,
      );
    });
    await turn();
    run.end();
    target.dispatchEvent(new Event("x"));
    expect(heard).toBe(1);
  });

  test("a deferred listen of the run ends with it", async () => {
    expect.assertions(1);
    const target = new EventTarget();
    let heard = 0;
    const run = own(() => {
      defer(listen(target, "x", () => heard++));
      abortable(() => Promise.resolve(1), noop, noop);
    });
    await turn();
    target.dispatchEvent(new Event("x"));
    run.end();
    target.dispatchEvent(new Event("x"));
    expect(heard).toBe(1);
  });

  // A wait on an abort must ask first
  test("trap: the abort of a signal that has aborted is never heard", () => {
    expect.assertions(1);
    const controller = new AbortController();
    controller.abort();
    let heard = 0;
    listen(controller.signal, "abort", () => heard++);
    expect(heard).toBe(0);
  });
});

describe("when", () => {
  // `when` is a one-shot: it does not follow a later change
  test("trap: a load that when starts is neither aborted nor hidden when the condition goes", () => {
    expect.assertions(1);
    const user = signal<string | undefined>(undefined);
    let captured!: AbortSignal;
    using _ = own(() => {
      when(
        () => get(user) !== undefined,
        () => {
          abortable(
            (abort) => {
              captured = abort;
              return never();
            },
            noop,
            noop,
          );
        },
      );
    });
    set(user, "ada");
    set(user, undefined);
    expect(captured.aborted).toBe(false);
  });

  test("a condition that fn reads, with IDLE until it holds, is followed", () => {
    expect.assertions(1);
    const user = signal<string | undefined>(undefined);
    const abortSignals: AbortSignal[] = [];
    using t = own(() =>
      task(() =>
        get(user) === undefined
          ? IDLE
          : abortable((abort) => {
              abortSignals.push(abort);
              return never();
            }),
      ),
    );
    set(user, "ada");
    set(user, undefined);
    expect([abortSignals.map((s) => s.aborted), shown(t.r)]).toStrictEqual([
      [true],
      "idle:undefined",
    ]);
  });
});

describe("a gate that closes and opens again in one turn", () => {
  // Why a plain value and IDLE land at once, and not in a job: with every outcome in a job, the
  // last user's data stays, ready or pending, for the next user's whole load
  const gates: [
    string,
    (
      user: Signal<string | undefined>,
      load: (u: string) => Promise<string>,
    ) => Task<string, string>,
  ][] = [
    [
      "IDLE",
      (user, load) =>
        task(() => {
          const u = get(user);
          return u === undefined ? IDLE : load(u);
        }, "none"),
    ],
    [
      "a plain value",
      (user, load) =>
        task((): string | Promise<string> => {
          const u = get(user);
          return u === undefined ? "none" : load(u);
        }, "none"),
    ],
    [
      "IDLE in abortable",
      (user, load) =>
        task(
          () =>
            abortable(() => {
              const u = get(user);
              return u === undefined ? IDLE : load(u);
            }),
          "none",
        ),
    ],
    [
      "a plain value in abortable",
      (user, load) =>
        task(
          () =>
            abortable((): string | Promise<string> => {
              const u = get(user);
              return u === undefined ? "none" : load(u);
            }),
          "none",
        ),
    ],
    [
      "IDLE in a reloadable",
      (user, load) =>
        task(
          reloadable(() => {
            const u = get(user);
            return u === undefined ? IDLE : load(u);
          }),
          "none",
        ),
    ],
  ];
  test.each(gates)("%s: the last user's data is gone", async (_name, make) => {
    expect.assertions(1);
    const user = signal<string | undefined>("ada");
    using t = own(() => make(user, (u) => (u === "ada" ? Promise.resolve("ada's data") : never())));
    await turn();
    const before = shown(t.r);
    set(user, undefined);
    set(user, "grace");
    await turn();
    expect([before, shown(t.r)]).toStrictEqual(["ready:ada's data", "pending:none"]);
  });

  // The task never sees the gap: give each key a scope, or compare a key the value carries
  test.each(gates)(
    "trap: %s: closed and opened in one batch, the last user's data stays while the next one's loads",
    async (_name, make) => {
      expect.assertions(1);
      const user = signal<string | undefined>("ada");
      using t = own(() =>
        make(user, (u) => (u === "ada" ? Promise.resolve("ada's data") : never())),
      );
      await turn();
      batch(() => {
        set(user, undefined);
        set(user, "grace");
      });
      expect(shown(t.r)).toBe("pending:ada's data");
    },
  );
});

test("owner() in abortable's load is the run's", () => {
  expect.assertions(1);
  let inside: unknown;
  const t = own(() => {
    abortable(
      () => {
        inside = owner();
        return never();
      },
      noop,
      noop,
    );
  });
  t.end();
  expect(inside).toBe(t.sc);
});
