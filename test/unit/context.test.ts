// Context (context, provide, inject) and ownerOf, the owner walk inject uses (src/signal.ts). Run in both modes: `bun test`
// and `NODE_ENV=production bun test` (the dev checks group skips).
// OWN-01 and CTX-01 in docs/internals/signal-semantics.md cover ownership and context observations. Tests
// named Implementation inspect replaceable storage; memory checks are runtime-specific quality
// coverage, and production misuse is characterization rather than supported behavior.

import { describe, expect, expectTypeOf, test } from "bun:test";
import { list } from "../../src/reconcile.ts";
import {
  type Computed,
  computed,
  type Context,
  context,
  defer,
  dispose,
  type Effect,
  effect,
  get,
  inject,
  owner,
  ownerOf,
  provide,
  scheduledEffect,
  scheduledSub,
  type Scope,
  scope,
  set,
  type Signal,
  signal,
  sub,
  untracked,
  within,
} from "../../src/signal.ts";

// oxlint-disable-next-line node/no-process-env
const DEV = process.env.NODE_ENV !== "production";

const noop = (): void => {};

/** How many of 20 objects, each held only by what `make` built, survive a full collection. */
const survivors = async (make: () => object): Promise<number> => {
  const refs = Array.from({ length: 20 }, () => new WeakRef(make()));
  await Bun.sleep(0); // a WeakRef keeps its target until the current job ends
  Bun.gc(true);
  return refs.filter((ref) => ref.deref() !== undefined).length;
};

/** A root scope, and what its body returned. */
const built = <T>(fn: () => T): [Scope, T] => {
  const out: T[] = [];
  return [
    scope(() => {
      out.push(fn());
    }),
    out[0],
  ];
};

/** White-box: a node list's length (src/signal.ts I3: an owner's `s` newest, each `n` older). */
type Child = { n: Child } | undefined;
const length = (n: Child): number => (n === undefined ? 0 : 1 + length(n.n));
const childCount = (handle: Effect | Scope): number =>
  length((handle as unknown as { s: Child }).s);

/** Seeded PRNG (Park–Miller): the property test's cases repeat run to run. */
const random = (seed: number): (() => number) => {
  let a = seed;
  return () => {
    a = (a * 16_807) % 2_147_483_647;
    return (a - 1) / 2_147_483_646;
  };
};

/** Under `parent`: siblings of each kind an owner's list holds, so a walk crosses every kind. */
const mixed = (source: Signal<number>): void => {
  scope(noop);
  computed(() => 0);
  defer(noop);
  effect(noop);
  sub(source, noop);
  scheduledEffect(noop, noop);
  scheduledSub(source, noop, noop);
};

describe("ownerOf", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf(ownerOf).not.toBeAny();
    expectTypeOf(ownerOf).toBeFunction();
    expectTypeOf(ownerOf).parameters.toEqualTypeOf<[handle: Effect | Scope | Computed<unknown>]>();
    expectTypeOf(ownerOf).returns.toEqualTypeOf<Effect | Scope | undefined>();
    expectTypeOf((handle: Computed<number>) => ownerOf(handle)).returns.toEqualTypeOf<
      Effect | Scope | undefined
    >();
    // @ts-expect-error - a signal has no owner
    ownerOf(signal(0));
  });

  test("is undefined for a root", () => {
    expect.assertions(1);
    const root = scope(noop);
    expect(ownerOf(root)).toBeUndefined();
  });

  test("is the owner of its newest child", () => {
    expect.assertions(1);
    const [root, child] = built(() => scope(noop));
    expect(ownerOf(child)).toBe(root);
  });

  test.each(["oldest", "middle"] as const)(
    "is the owner of its %s child among every kind",
    (at) => {
      expect.assertions(1);
      const source = signal(0);
      const [root, child] = built(() => {
        if (at === "middle") mixed(source);
        const made = scope(noop);
        mixed(source);
        return made;
      });
      expect(ownerOf(child)).toBe(root);
    },
  );

  test("is the owner a computed was made under", () => {
    expect.assertions(1);
    const [root, node] = built(() => {
      const made = computed(() => 1);
      scope(noop);
      return made;
    });
    expect(ownerOf(node)).toBe(root);
  });

  test("[OWN-01] is a scope between two effects, not the effect above it", () => {
    expect.assertions(1);
    const made: (Effect | Scope)[] = [];
    effect(() => {
      made.push(
        scope(() => {
          made.push(effect(noop));
        }),
      );
    });
    const [inner, middle] = made;
    expect(ownerOf(inner)).toBe(middle);
  });

  test("is the effect for what its re-run makes, and none for what its last run made", () => {
    expect.assertions(1);
    const s = signal(0);
    const children: Scope[] = [];
    const handle = effect(() => {
      get(s);
      children.push(scope(noop));
    });
    set(s, 1);
    expect(children.map((child) => ownerOf(child))).toEqual([undefined, handle]);
  });

  test("is the subscription for what each of its calls makes", () => {
    expect.assertions(1);
    const s = signal(0);
    const children: Scope[] = [];
    const handle = sub(s, () => {
      children.push(scope(noop));
    });
    set(s, 1);
    expect(children.map((child) => ownerOf(child))).toEqual([handle, handle]);
  });

  test("is undefined once the node is disposed", () => {
    expect.assertions(1);
    const [, child] = built(() => scope(noop));
    dispose(child);
    expect(ownerOf(child)).toBeUndefined();
  });

  test("is still the owner while the node's own cleanups run", () => {
    expect.assertions(1);
    const seen: (Effect | Scope | undefined)[] = [];
    const children: Scope[] = [];
    const root = scope(() => {
      children.push(
        scope(() => {
          defer(() => {
            seen.push(ownerOf(children[0]));
          });
        }),
      );
    });
    dispose(root);
    expect(seen[0]).toBe(root);
  });

  test("is the owner after an older and a newer sibling are disposed", () => {
    expect.assertions(1);
    const [root, [older, child, newer]] = built(
      () => [scope(noop), scope(noop), scope(noop)] as const,
    );
    dispose(older);
    dispose(newer);
    expect(ownerOf(child)).toBe(root);
  });

  // Random trees: creates under any live runner (within), disposals of any node; checked against
  // the owner each node was made under
  test.each([1, 2, 3, 4, 5, 6, 7, 8])("matches a model of the ownership tree (seed %i)", (seed) => {
    expect.assertions(1);
    const rand = random(seed);
    const pick = <T>(items: T[]): T | undefined => items[Math.floor(rand() * items.length)];
    const source = signal(0);
    type Handle = Effect | Scope | Computed<unknown>;
    const parents = new Map<Handle, Handle | undefined>();
    const owners: (Effect | Scope)[] = [];
    // Disposed: the node or an owner above it was passed to dispose
    const closed = new Set<Handle>();
    const gone = (n: Handle): boolean => {
      for (let a: Handle | undefined = n; a !== undefined; a = parents.get(a)) {
        if (closed.has(a)) return true;
      }
      return false;
    };
    const make = (kind: number): Handle => {
      if (kind === 0) return scope(noop);
      if (kind === 1) return effect(noop);
      if (kind === 2) return sub(source, noop);
      if (kind === 3) return scheduledEffect(noop, noop);
      if (kind === 4) return scheduledSub(source, noop, noop);
      return computed(() => 0);
    };
    const add = (handle: Effect | Scope): void => {
      const kind = Math.floor(rand() * 7);
      if (kind === 6) {
        within(handle, () => {
          defer(noop);
        });
        return;
      }
      const node = within(handle, () => make(kind));
      if (node === undefined) return;
      parents.set(node, handle);
      if (kind < 5) owners.push(node as Effect | Scope);
    };
    for (let step = 0; step < 400; step++) {
      const roll = rand();
      const handle = pick(owners.filter((o) => !gone(o)));
      if (roll < 0.1 || handle === undefined) {
        const node = make(Math.floor(rand() * 3));
        parents.set(node, undefined);
        owners.push(node as Effect | Scope);
      } else if (roll < 0.75) {
        add(handle);
      } else {
        const node = pick([...parents.keys()].filter((n) => !gone(n)));
        if (node !== undefined) {
          dispose(node);
          closed.add(node);
        }
      }
    }
    const ids = new Map([...parents.keys()].map((n, index) => [n as unknown, index]));
    const name = (n: unknown): string => (n === undefined ? "none" : `#${String(ids.get(n))}`);
    const wrong = [...parents].flatMap(([n, p]) => {
      const expected = gone(n) ? undefined : p;
      const actual = ownerOf(n);
      return actual === expected ? [] : [`${name(n)}: ${name(actual)}, not ${name(expected)}`];
    });
    expect(wrong).toEqual([]);
  });
});

describe("context", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf(context).not.toBeAny();
    expectTypeOf(context).toBeFunction();
    expectTypeOf(context).parameters.toEqualTypeOf<[]>();
    expectTypeOf(context<number>).returns.toEqualTypeOf<Context<number>>();
    expectTypeOf(() => context()).returns.toEqualTypeOf<Context<unknown>>();
    expectTypeOf(provide<number>).parameters.toEqualTypeOf<[key: Context<number>, value: number]>();
    expectTypeOf(provide).returns.toBeVoid();
    expectTypeOf(provide).returns.not.toBeUndefined();
    expectTypeOf(inject<number>).parameters.toEqualTypeOf<[key: Context<number>]>();
    expectTypeOf(inject<number>).returns.toEqualTypeOf<number | undefined>();
    // Invariant: a key is written (provide) and read (inject)
    expectTypeOf<Context<"a">>().not.toExtend<Context<string>>();
    expectTypeOf<Context<string>>().not.toExtend<Context<"a">>();
    expectTypeOf<keyof Context<number>>().toExtend<symbol>();
    expectTypeOf<Context<number>>().not.toExtend<WeakMap<object, unknown>>();
    expectTypeOf(() => {
      const theme = context<Signal<"dark" | "light">>();
      expectTypeOf(inject(theme)).toEqualTypeOf<Signal<"dark" | "light"> | undefined>();
      provide(theme, signal<"dark" | "light">("dark"));
      provide(
        theme,
        // @ts-expect-error - the key decides T: "blue" is not a theme
        signal("blue"),
      );
      const narrow = context<"a">();
      const alias: Omit<Context<"a">, "t"> = narrow;
      expectTypeOf(inject(alias)).toEqualTypeOf<"a" | undefined>();
      // @ts-expect-error - omitting the old phantom property must not erase the provided type
      provide<"a" | "b">(alias, "b");
      // @ts-expect-error - nor the injected type
      inject<number>(alias);
      provide(
        narrow,
        // @ts-expect-error - the key decides T: not widened to "a" | "b"
        "b",
      );
      const count = context<number>();
      provide(
        count,
        // @ts-expect-error - only a context with undefined in T takes it
        // oxlint-disable-next-line unicorn/no-useless-undefined -- the value under test
        undefined,
      );
      const optional = context<number | undefined>();
      // oxlint-disable-next-line unicorn/no-useless-undefined -- the value under test
      provide(optional, undefined);
      const union = context<string | number>();
      provide(union, 1);
      provide(union, "1");
      expectTypeOf(inject(union)).toEqualTypeOf<string | number | undefined>();
      // @ts-expect-error - a WeakMap is not a key
      inject(new WeakMap());
    }).toBeFunction();
  });

  test("Implementation: makes a WeakMap at runtime: the key type is branding only", () => {
    expect.assertions(1);
    expect(context()).toBeInstanceOf(WeakMap);
  });
});

describe("inject", () => {
  test("returns undefined where nothing owns", () => {
    expect.assertions(1);
    expect(inject(context())).toBeUndefined();
  });

  test("returns undefined when no owner above provides the key", () => {
    expect.assertions(1);
    const key = context<number>();
    let seen: number | undefined = 0;
    scope(() => {
      scope(() => {
        seen = inject(key);
      });
    });
    expect(seen).toBeUndefined();
  });

  test("finds a value provided on the current owner", () => {
    expect.assertions(1);
    const key = context<number>();
    let seen: number | undefined;
    scope(() => {
      provide(key, 1);
      seen = inject(key);
    });
    expect(seen).toBe(1);
  });

  test("finds a value provided several owners up", () => {
    expect.assertions(1);
    const key = context<number>();
    let seen: number | undefined;
    scope(() => {
      provide(key, 1);
      scope(() => {
        effect(() => {
          sub(signal(0), () => {
            scope(() => {
              seen = inject(key);
            });
          });
        });
      });
    });
    expect(seen).toBe(1);
  });

  test("finds a scope's value between an effect and its child effect", () => {
    expect.assertions(1);
    const key = context<number>();
    let seen: number | undefined;
    effect(() => {
      scope(() => {
        provide(key, 1);
        effect(() => {
          seen = inject(key);
        });
      });
    });
    expect(seen).toBe(1);
  });

  test("finds its owner's value from the oldest child among every kind", () => {
    expect.assertions(1);
    const key = context<number>();
    const source = signal(0);
    const [, child] = built(() => {
      provide(key, 1);
      const made = scope(noop);
      for (let i = 0; i < 20; i++) mixed(source);
      return made;
    });
    expect(within(child, () => inject(key))).toBe(1);
  });

  test("[CTX-01] the nearest provider shadows an ancestor's", () => {
    expect.assertions(1);
    const key = context<number>();
    let seen: number | undefined;
    scope(() => {
      provide(key, 1);
      scope(() => {
        provide(key, 2);
        scope(() => {
          seen = inject(key);
        });
      });
    });
    expect(seen).toBe(2);
  });

  test("[CTX-01] an explicit undefined shadows an ancestor's value", () => {
    expect.assertions(1);
    const key = context<number | undefined>();
    let seen: number | undefined = 0;
    scope(() => {
      provide(key, 1);
      scope(() => {
        // oxlint-disable-next-line unicorn/no-useless-undefined -- the value under test
        provide(key, undefined);
        scope(() => {
          seen = inject(key);
        });
      });
    });
    expect(seen).toBeUndefined();
  });

  test.each([null, 0, false, "", Number.NaN])("returns a provided %p as it is", (value) => {
    expect.assertions(1);
    const key = context<unknown>();
    let seen: unknown;
    scope(() => {
      provide(key, value);
      scope(() => {
        seen = inject(key);
      });
    });
    expect(seen).toBe(value);
  });

  test("returns the provided object itself", () => {
    expect.assertions(1);
    const key = context<object>();
    const value = {};
    let seen: object | undefined;
    scope(() => {
      provide(key, value);
      seen = inject(key);
    });
    expect(seen).toBe(value);
  });

  test("two keys of the same type do not share registrations", () => {
    expect.assertions(1);
    const a = context<number>();
    const b = context<number>();
    const seen: (number | undefined)[] = [];
    scope(() => {
      provide(a, 1);
      scope(() => {
        provide(b, 2);
        seen.push(inject(a), inject(b));
      });
    });
    expect(seen).toEqual([1, 2]);
  });

  test("a sibling's value is not found", () => {
    expect.assertions(1);
    const key = context<number>();
    let seen: number | undefined = 0;
    scope(() => {
      scope(() => {
        provide(key, 1);
      });
      scope(() => {
        seen = inject(key);
      });
    });
    expect(seen).toBeUndefined();
  });

  test("separate roots keep separate values", () => {
    expect.assertions(1);
    const key = context<string>();
    const seen: (string | undefined)[] = [];
    for (const name of ["a", "b"]) {
      scope(() => {
        provide(key, name);
        scope(() => {
          seen.push(inject(key));
        });
      });
    }
    expect(seen).toEqual(["a", "b"]);
  });

  test("resolves at the call: a value provided after a child was made is found from it", () => {
    expect.assertions(1);
    const key = context<number>();
    const [, child] = built(() => {
      const made = scope(noop);
      provide(key, 1);
      return made;
    });
    expect(within(child, () => inject(key))).toBe(1);
  });

  test("inside untracked, resolves from the owner", () => {
    expect.assertions(1);
    const key = context<number>();
    let seen: number | undefined;
    effect(() => {
      provide(key, 1);
      untracked(() => {
        seen = inject(key);
      });
    });
    expect(seen).toBe(1);
  });
});

describe("provide", () => {
  test("again on the same owner replaces the value for later injects", () => {
    expect.assertions(1);
    const key = context<number>();
    const [, child] = built(() => {
      provide(key, 1);
      const made = scope(noop);
      provide(key, 2);
      return made;
    });
    expect(within(child, () => inject(key))).toBe(2);
  });

  test("Implementation: again on the same owner adds no cleanup node", () => {
    expect.assertions(1);
    const key = context<number>();
    const counts: number[] = [];
    const root = scope(() => {
      for (let i = 0; i < 3; i++) {
        provide(key, i);
        counts.push(childCount(owner() as Scope));
      }
    });
    dispose(root);
    expect(counts).toEqual([1, 1, 1]);
  });

  test("Implementation: a subscription's later calls replace its value and add no cleanup node", () => {
    expect.assertions(1);
    const key = context<number>();
    const s = signal(0);
    const handle = sub(s, (value) => {
      provide(key, value);
    });
    set(s, 1);
    set(s, 2);
    expect([within(handle, () => inject(key)), childCount(handle)]).toEqual([2, 1]);
  });

  test("an effect's re-run drops what its previous run provided", () => {
    expect.assertions(1);
    const key = context<string>();
    const s = signal(true);
    let seen: string | undefined;
    scope(() => {
      provide(key, "outer");
      effect(() => {
        if (get(s)) provide(key, "inner");
        scope(() => {
          seen = inject(key);
        });
      });
    });
    set(s, false);
    expect(seen).toBe("outer");
  });

  test("an effect's re-run provides afresh to what it makes", () => {
    expect.assertions(1);
    const key = context<number>();
    const s = signal(1);
    const seen: (number | undefined)[] = [];
    effect(() => {
      provide(key, get(s));
      scope(() => {
        seen.push(inject(key));
      });
    });
    set(s, 2);
    expect(seen).toEqual([1, 2]);
  });

  test("Implementation: an effect's re-runs leave one cleanup node per key", () => {
    expect.assertions(1);
    const key = context<number>();
    const s = signal(1);
    const handle = effect(() => {
      provide(key, get(s));
    });
    set(s, 2);
    set(s, 3);
    expect(childCount(handle)).toBe(1);
  });

  test("Quality: a key does not keep alive an owner that was never disposed", async () => {
    expect.assertions(1);
    const key = context<object>();
    const alive = await survivors(() =>
      scope(() => {
        provide(key, {});
      }),
    );
    expect(alive).toBeLessThan(10);
  });
});

describe("non-reactivity", () => {
  test("[CTX-01] inject in an effect subscribes it to nothing: a replace does not re-run it", () => {
    expect.assertions(1);
    const key = context<number>();
    let runs = 0;
    const root = scope(() => {
      provide(key, 1);
      effect(() => {
        runs++;
        inject(key);
      });
    });
    within(root, () => {
      provide(key, 2);
    });
    expect(runs).toBe(1);
  });

  test("a provided signal subscribes as any signal: a write re-runs its subscribers", () => {
    expect.assertions(1);
    const key = context<Signal<string>>();
    const theme = signal("dark");
    const seen: string[] = [];
    scope(() => {
      provide(key, theme);
      scope(() => {
        const injected = inject(key);
        effect(() => {
          if (injected !== undefined) seen.push(get(injected));
        });
      });
    });
    set(theme, "light");
    expect(seen).toEqual(["dark", "light"]);
  });

  test("injecting a signal does not read it: a write does not re-run the injector", () => {
    expect.assertions(1);
    const key = context<Signal<number>>();
    const s = signal(0);
    let runs = 0;
    scope(() => {
      provide(key, s);
      effect(() => {
        runs++;
        inject(key);
      });
    });
    set(s, 1);
    expect(runs).toBe(1);
  });
});

describe("cleanups", () => {
  test("a child's cleanup in an effect's re-run finds the effect's earlier value", () => {
    expect.assertions(1);
    const key = context<number>();
    const s = signal(1);
    const seen: (number | undefined)[] = [];
    effect(() => {
      provide(key, get(s));
      scope(() => {
        defer(() => {
          seen.push(inject(key));
        });
      });
    });
    set(s, 2);
    expect(seen).toEqual([1]);
  });

  test("[CTX-01] a child's cleanup sees the replacement value when the effect reruns", () => {
    expect.assertions(1);
    const key = context<number>();
    const active = signal(true);
    let seen: number | undefined;
    const handle = effect(() => {
      if (!get(active)) return;
      provide(key, 1);
      scope(() => () => {
        seen = inject(key);
      });
      provide(key, 2);
    });
    set(active, false);
    dispose(handle);
    expect(seen).toBe(2);
  });

  test("a child's cleanup in an effect's re-run misses a value provided after the child", () => {
    expect.assertions(1);
    const key = context<number>();
    const s = signal(1);
    const seen: (number | undefined)[] = [];
    effect(() => {
      scope(() => {
        defer(() => {
          seen.push(inject(key));
        });
      });
      provide(key, get(s));
    });
    set(s, 2);
    expect(seen).toEqual([undefined]);
  });

  test("a cleanup dispose() runs at top level injects nothing: it runs under no owner", () => {
    expect.assertions(1);
    const key = context<number>();
    let seen: number | undefined = 0;
    const root = scope(() => {
      provide(key, 1);
      scope(() => {
        defer(() => {
          seen = inject(key);
        });
      });
    });
    dispose(root);
    expect(seen).toBeUndefined();
  });

  test("a value resolved before teardown is what a cleanup should use", () => {
    expect.assertions(1);
    const key = context<number>();
    let seen: number | undefined;
    const root = scope(() => {
      provide(key, 1);
      scope(() => {
        const value = inject(key);
        defer(() => {
          seen = value;
        });
      });
    });
    dispose(root);
    expect(seen).toBe(1);
  });
});

describe("scheduled effects and subscriptions", () => {
  test("a scheduled run, called by the scheduler, resolves from its effect's owners", () => {
    expect.assertions(1);
    const key = context<number>();
    const s = signal(0);
    const jobs: (() => void)[] = [];
    const seen: (number | undefined)[] = [];
    scope(() => {
      provide(key, 1);
      scheduledEffect(
        () => {
          get(s);
          seen.push(inject(key));
        },
        (run) => jobs.push(run),
      );
    });
    set(s, 1);
    for (const job of jobs.splice(0)) job();
    expect(seen).toEqual([1, 1]);
  });

  test("Implementation: a scheduled subscription's later calls replace its value and add no cleanup node", () => {
    expect.assertions(1);
    const key = context<number>();
    const s = signal(0);
    const jobs: (() => void)[] = [];
    const handle = scheduledSub(
      s,
      (value) => {
        provide(key, value);
      },
      (run) => jobs.push(run),
    );
    set(s, 1);
    for (const job of jobs.splice(0)) job();
    expect([within(handle, () => inject(key)), childCount(handle)]).toEqual([1, 1]);
  });
});

describe("within and async", () => {
  test("within a descendant resolves through its owners", () => {
    expect.assertions(1);
    const key = context<string>();
    const [, handle] = built(() => {
      provide(key, "application");
      return scope(noop);
    });
    expect(within(handle, () => inject(key))).toBe("application");
  });

  test("nested within: the innermost target decides", () => {
    expect.assertions(1);
    const key = context<string>();
    const make = (name: string): Scope =>
      scope(() => {
        provide(key, name);
      });
    const a = make("a");
    const b = make("b");
    expect(within(a, () => within(b, () => inject(key)))).toBe("b");
  });

  test("a throw out of within gives back the owner: inject then resolves from it", () => {
    expect.assertions(1);
    const key = context<string>();
    const other = scope(noop);
    let seen: string | undefined;
    scope(() => {
      provide(key, "outer");
      try {
        within(other, () => {
          throw new Error("x");
        });
      } catch {
        // the throw is the setup
      }
      seen = inject(key);
    });
    expect(seen).toBe("outer");
  });

  test("after an await nothing owns: inject returns undefined", async () => {
    expect.assertions(1);
    const key = context<number>();
    let pending: Promise<number | undefined> | undefined;
    scope(() => {
      provide(key, 1);
      pending = (async () => {
        await Promise.resolve();
        return inject(key);
      })();
    });
    expect(await pending).toBeUndefined();
  });

  test("after an await, within the kept owner finds the value", async () => {
    expect.assertions(1);
    const key = context<number>();
    let pending: Promise<number | undefined> | undefined;
    scope(() => {
      provide(key, 1);
      const kept = owner() as Scope;
      pending = (async () => {
        await Promise.resolve();
        return within(kept, () => inject(key));
      })();
    });
    expect(await pending).toBe(1);
  });
});

describe("lists", () => {
  interface Item {
    readonly id: number;
    readonly label: string;
  }
  type Row = HTMLLIElement & { s: Scope };

  test("rows in scopes of their own find their item, and the app's value above the subscription", () => {
    expect.assertions(1);
    const app = context<string>();
    const item = context<Item>();
    const ul = document.createElement("ul");
    const items = signal<readonly Item[]>([]);
    scope(() => {
      provide(app, "app");
      const rows = list(
        ul,
        "id",
        (data: Item): Row => {
          const li = document.createElement("li") as Row;
          li.s = scope(() => {
            provide(item, data);
            scope(() => {
              li.textContent = `${inject(app)}:${inject(item)?.label}`;
            });
          });
          return li;
        },
        undefined,
        (li) => {
          dispose(li.s);
        },
      );
      sub(items, rows);
    });
    set(items, [
      { id: 1, label: "a" },
      { id: 2, label: "b" },
    ]);
    expect([...ul.children].map((li) => li.textContent)).toEqual(["app:a", "app:b"]);
  });
});

describe.if(DEV)("dev checks", () => {
  test("provide outside an owner throws", () => {
    expect.assertions(1);
    expect(() => {
      provide(context<number>(), 1);
    }).toThrow(/^stage1: provide without an owner from effect, sub, or scope$/u);
  });

  test("provide inside a computed throws", () => {
    expect.assertions(1);
    const key = context<number>();
    scope(() => {
      const node = computed(() => {
        provide(key, 1);
        return 0;
      });
      expect(() => get(node)).toThrow(/^stage1: provide inside a computed$/u);
    });
  });

  test("inject inside a computed throws", () => {
    expect.assertions(1);
    const key = context<number>();
    scope(() => {
      provide(key, 1);
      const node = computed(() => inject(key));
      expect(() => get(node)).toThrow(/^stage1: inject inside a computed$/u);
    });
  });
});

describe.if(!DEV)("production", () => {
  test("Characterization: provide outside an owner throws the WeakMap's TypeError", () => {
    expect.assertions(1);
    expect(() => {
      provide(context<number>(), 1);
    }).toThrow(TypeError);
  });
});
