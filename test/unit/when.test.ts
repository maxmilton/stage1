// What when promises (src/composables/when.ts: its header and JSDoc): `fn` once, the first time
// `predicate` holds, run as the caller's code; the effect is gone before `fn` runs. Run in both
// modes: `bun test` (development checks on) and `NODE_ENV=production bun test`. Then the README's
// recipe for one signal's condition on the tiers that have no owners, and so no `when`.

import { describe, expect, expectTypeOf, spyOn, test } from "bun:test";
import { when } from "../../src/composables/when.ts";
import * as lite from "../../src/lite/index.ts";
import { list } from "../../src/reconcile.ts";
import * as semilite from "../../src/semilite/index.ts";
import {
  batch,
  computed,
  defer,
  dispose,
  type Effect,
  effect,
  get,
  owner,
  type Scope,
  scope,
  set,
  signal,
  sub,
  trigger,
  within,
} from "../../src/signal.ts";
import * as ultralite from "../../src/ultralite/index.ts";
import { own } from "../fixtures/async.ts";

// oxlint-disable-next-line node/no-process-env
const DEV = process.env.NODE_ENV !== "production";

describe("when", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf(when).not.toBeAny();
    expectTypeOf(when).toBeFunction();
    expectTypeOf(when).parameters.toEqualTypeOf<[predicate: () => boolean, fn: () => void]>();
    expectTypeOf(when).returns.not.toBeAny();
    expectTypeOf(when).returns.toEqualTypeOf<Effect>();
    expectTypeOf(() => {
      when(
        // @ts-expect-error - a predicate returns a boolean, not a value to test for truthiness
        () => 1,
        () => {},
      );
      when(
        // @ts-expect-error - a predicate is synchronous
        () => Promise.resolve(true),
        () => {},
      );
    }).toBeFunction();
  });

  describe("conditions", () => {
    test("an initially true predicate calls fn before when returns", () => {
      expect.assertions(1);
      using _ = own(() => {
        let calls = 0;
        when(
          () => true,
          () => {
            calls++;
          },
        );
        expect(calls).toBe(1);
      });
    });

    test("an initially false predicate does not call fn", () => {
      expect.assertions(1);
      using _ = own(() => {
        let calls = 0;
        when(
          () => get(signal(false)),
          () => {
            calls++;
          },
        );
        expect(calls).toBe(0);
      });
    });

    test("a write that makes the predicate true calls fn once", () => {
      expect.assertions(1);
      using _ = own(() => {
        const ready = signal(false);
        let calls = 0;
        when(
          () => get(ready),
          () => {
            calls++;
          },
        );
        set(ready, true);
        expect(calls).toBe(1);
      });
    });

    test("fn is not called again when the predicate turns false and true again", () => {
      expect.assertions(1);
      using _ = own(() => {
        const ready = signal(false);
        let calls = 0;
        when(
          () => get(ready),
          () => {
            calls++;
          },
        );
        set(ready, true);
        set(ready, false);
        set(ready, true);
        expect(calls).toBe(1);
      });
    });

    test("the predicate runs once per changed read until it holds, then never", () => {
      expect.assertions(1);
      using _ = own(() => {
        const progress = signal(0);
        let runs = 0;
        when(
          () => {
            runs++;
            return get(progress) >= 3;
          },
          () => {},
        );
        for (let i = 1; i <= 6; i++) set(progress, i);
        // The first run, then 1, 2, 3
        expect(runs).toBe(4);
      });
    });

    test("an initially true predicate is not run again by writes to what it read", () => {
      expect.assertions(1);
      using _ = own(() => {
        const ready = signal(true);
        let runs = 0;
        when(
          () => {
            runs++;
            return get(ready);
          },
          () => {},
        );
        set(ready, false);
        set(ready, true);
        expect(runs).toBe(1);
      });
    });

    test("a predicate that reads nothing and returns false never calls fn", () => {
      expect.assertions(1);
      using _ = own(() => {
        const unrelated = signal(0);
        let calls = 0;
        when(
          () => false,
          () => {
            calls++;
          },
        );
        set(unrelated, 1);
        expect(calls).toBe(0);
      });
    });

    test("a short-circuited read does not run the predicate when written", () => {
      expect.assertions(1);
      using _ = own(() => {
        const a = signal(false);
        const b = signal(false);
        let runs = 0;
        when(
          () => {
            runs++;
            return get(a) && get(b);
          },
          () => {},
        );
        set(b, true);
        expect(runs).toBe(1);
      });
    });

    test("a read the predicate reaches later calls fn when it becomes true", () => {
      expect.assertions(1);
      using _ = own(() => {
        const a = signal(false);
        const b = signal(false);
        let calls = 0;
        when(
          () => get(a) && get(b),
          () => {
            calls++;
          },
        );
        set(a, true);
        set(b, true);
        expect(calls).toBe(1);
      });
    });

    test("a predicate reading a computed calls fn when the computed's value makes it true", () => {
      expect.assertions(1);
      using _ = own(() => {
        const n = signal(0);
        const doubled = computed(() => get(n) * 2);
        let calls = 0;
        when(
          () => get(doubled) > 4,
          () => {
            calls++;
          },
        );
        set(n, 2);
        set(n, 3);
        expect(calls).toBe(1);
      });
    });

    test("a trigger of what the predicate read runs it again", () => {
      expect.assertions(1);
      using _ = own(() => {
        const items: number[] = [];
        const box = signal(items);
        let calls = 0;
        when(
          () => get(box).length > 0,
          () => {
            calls++;
          },
        );
        items.push(1);
        trigger(box);
        expect(calls).toBe(1);
      });
    });
  });

  describe("tracking", () => {
    test("fn's reads subscribe nothing: a write to what fn read calls nothing", () => {
      expect.assertions(1);
      using _ = own(() => {
        const ready = signal(false);
        const data = signal(0);
        let calls = 0;
        when(
          () => get(ready),
          () => {
            calls++;
            get(data);
          },
        );
        set(ready, true);
        set(data, 1);
        expect(calls).toBe(1);
      });
    });

    test("fn's writes to what the predicate read do not call fn again", () => {
      expect.assertions(1);
      using _ = own(() => {
        const ready = signal(false);
        let calls = 0;
        when(
          () => get(ready),
          () => {
            calls++;
            set(ready, false);
            set(ready, true);
          },
        );
        set(ready, true);
        expect(calls).toBe(1);
      });
    });

    test("an initially true fn whose writes run the predicate's reads again is called once", () => {
      expect.assertions(1);
      using _ = own(() => {
        const ready = signal(true);
        const done = signal(false);
        // Runs during the flush that ends when()'s first run, before when returns
        effect(() => {
          if (get(done)) trigger(ready);
        });
        let calls = 0;
        when(
          () => get(ready),
          () => {
            calls++;
            set(done, true);
          },
        );
        expect(calls).toBe(1);
      });
    });

    test("fn's reads do not subscribe an enclosing effect", () => {
      expect.assertions(1);
      using _ = own(() => {
        const data = signal(0);
        let runs = 0;
        effect(() => {
          runs++;
          when(
            () => true,
            () => {
              get(data);
            },
          );
        });
        set(data, 1);
        expect(runs).toBe(1);
      });
    });

    test("the predicate's reads do not subscribe the effect that called when", () => {
      expect.assertions(1);
      using _ = own(() => {
        const ready = signal(false);
        let runs = 0;
        effect(() => {
          runs++;
          when(
            () => get(ready),
            () => {},
          );
        });
        set(ready, true);
        expect(runs).toBe(1);
      });
    });

    test("fn's writes reach their subscribers after fn returns", () => {
      expect.assertions(1);
      using _ = own(() => {
        const ready = signal(false);
        const out = signal(0);
        const order: string[] = [];
        effect(() => {
          order.push(`read ${get(out)}`);
        });
        when(
          () => get(ready),
          () => {
            set(out, 1);
            order.push("fn end");
          },
        );
        set(ready, true);
        expect(order).toEqual(["read 0", "fn end", "read 1"]);
      });
    });

    test("an initially true fn's writes reach their subscribers before when returns", () => {
      expect.assertions(1);
      using _ = own(() => {
        const out = signal(0);
        const order: string[] = [];
        effect(() => {
          order.push(`read ${get(out)}`);
        });
        when(
          () => true,
          () => {
            set(out, 1);
            order.push("fn end");
          },
        );
        order.push("returned");
        expect(order).toEqual(["read 0", "fn end", "read 1", "returned"]);
      });
    });
  });

  describe("cancellation", () => {
    test("disposing the returned handle first cancels fn", () => {
      expect.assertions(1);
      using _ = own(() => {
        const ready = signal(false);
        let calls = 0;
        const pending = when(
          () => get(ready),
          () => {
            calls++;
          },
        );
        dispose(pending);
        set(ready, true);
        expect(calls).toBe(0);
      });
    });

    test("disposing the scope it was called in first cancels fn", () => {
      expect.assertions(1);
      using _ = own(() => {
        const ready = signal(false);
        let calls = 0;
        const parent = scope(() => {
          when(
            () => get(ready),
            () => {
              calls++;
            },
          );
        });
        dispose(parent);
        set(ready, true);
        expect(calls).toBe(0);
      });
    });

    test("an effect's re-run caused by the same write disposes its pending predicate effect first", () => {
      expect.assertions(1);
      using _ = own(() => {
        const generation = signal(0);
        const ready = signal(false);
        const seen: number[] = [];
        effect(() => {
          const g = get(generation);
          when(
            () => get(ready),
            () => {
              seen.push(g);
            },
          );
        });
        batch(() => {
          set(generation, 1);
          set(ready, true);
        });
        expect(seen).toEqual([1]);
      });
    });

    test("under a subscription, a pending predicate effect outlives the subscription's later calls", () => {
      expect.assertions(1);
      using _ = own(() => {
        const tick = signal(0);
        const ready = signal(false);
        let calls = 0;
        sub(tick, (t) => {
          if (t === 0) {
            when(
              () => get(ready),
              () => {
                calls++;
              },
            );
          }
        });
        set(tick, 1);
        set(ready, true);
        expect(calls).toBe(1);
      });
    });

    test("disposing the handle after fn ran does nothing", () => {
      expect.assertions(1);
      using _ = own(() => {
        let calls = 0;
        const done = when(
          () => true,
          () => {
            calls++;
          },
        );
        dispose(done);
        dispose(done);
        expect(calls).toBe(1);
      });
    });

    test("of two predicate effects one write satisfies, each disposing the other in fn, one calls fn", () => {
      expect.assertions(1);
      using _ = own(() => {
        const ready = signal(false);
        let calls = 0;
        const handles: Effect[] = [1, 0].map((other) =>
          when(
            () => get(ready),
            () => {
              calls++;
              dispose(handles[other]);
            },
          ),
        );
        set(ready, true);
        expect(calls).toBe(1);
      });
    });

    test("several pending conditions on one signal each call fn once", () => {
      expect.assertions(1);
      using _ = own(() => {
        const ready = signal(false);
        let calls = 0;
        const count = (): void => {
          calls++;
        };
        for (let i = 0; i < 3; i++) when(() => get(ready), count);
        set(ready, true);
        set(ready, false);
        set(ready, true);
        expect(calls).toBe(3);
      });
    });
  });

  describe("ownership of what fn creates", () => {
    test("an effect fn creates keeps running after the predicate effect is disposed", () => {
      expect.assertions(1);
      const ready = signal(false);
      const data = signal(0);
      const seen: number[] = [];
      scope(() => {
        when(
          () => get(ready),
          () => {
            effect(() => {
              seen.push(get(data));
            });
          },
        );
      });
      set(ready, true);
      set(data, 1);
      expect(seen).toEqual([0, 1]);
    });

    test("an effect fn creates is disposed with the scope when was called in", () => {
      expect.assertions(1);
      const ready = signal(false);
      const data = signal(0);
      const seen: number[] = [];
      const parent = scope(() => {
        when(
          () => get(ready),
          () => {
            effect(() => {
              seen.push(get(data));
            });
          },
        );
      });
      set(ready, true);
      dispose(parent);
      set(data, 1);
      expect(seen).toEqual([0]);
    });

    test("an initially true fn's effect belongs to the scope when was called in", () => {
      expect.assertions(1);
      const data = signal(0);
      const seen: number[] = [];
      const parent = scope(() => {
        when(
          () => true,
          () => {
            effect(() => {
              seen.push(get(data));
            });
          },
        );
      });
      set(data, 1);
      dispose(parent);
      set(data, 2);
      expect(seen).toEqual([0, 1]);
    });

    test("a defer in fn runs when the scope when was called in is disposed, not before", () => {
      expect.assertions(1);
      const ready = signal(false);
      const order: string[] = [];
      const parent = scope(() => {
        when(
          () => get(ready),
          () => {
            defer(() => {
              order.push("cleanup");
            });
          },
        );
      });
      set(ready, true);
      order.push("disposing");
      dispose(parent);
      expect(order).toEqual(["disposing", "cleanup"]);
    });

    test("what fn creates is disposed at the next run of the effect when was called in", () => {
      expect.assertions(1);
      const ready = signal(false);
      const generation = signal(0);
      const order: string[] = [];
      effect(() => {
        const g = get(generation);
        if (g === 0) {
          when(
            () => get(ready),
            () => {
              defer(() => {
                order.push(`cleanup ${g}`);
              });
            },
          );
        }
        order.push(`run ${g}`);
      });
      set(ready, true);
      set(generation, 1);
      expect(order).toEqual(["run 0", "cleanup 0", "run 1"]);
    });

    test.skipIf(!DEV)("ownerless registration throws before evaluating the predicate", () => {
      expect.assertions(1);
      expect(() =>
        when(
          () => {
            throw new Error("predicate evaluated");
          },
          () => {},
        ),
      ).toThrow(/^stage1: when without an owner from effect, sub, or scope$/u);
    });

    test("owner() in fn is the owner when was called under", () => {
      expect.assertions(1);
      const ready = signal(false);
      let seen: Effect | Scope | undefined;
      const parent = scope(() => {
        when(
          () => get(ready),
          () => {
            seen = owner();
          },
        );
      });
      set(ready, true);
      expect(seen).toBe(parent);
    });

    test("an owner() kept in fn takes a later within", () => {
      expect.assertions(1);
      const ready = signal(false);
      let kept: Effect | Scope | undefined;
      scope(() => {
        when(
          () => get(ready),
          () => {
            kept = owner();
          },
        );
      });
      set(ready, true);
      expect(within(kept as Scope, () => "ran")).toBe("ran");
    });

    test("called inside within, what fn creates belongs to within's target", () => {
      expect.assertions(1);
      const ready = signal(false);
      let cleaned = 0;
      const parent = scope(() => {});
      within(parent, () => {
        when(
          () => get(ready),
          () => {
            defer(() => {
              cleaned++;
            });
          },
        );
      });
      set(ready, true);
      dispose(parent);
      expect(cleaned).toBe(1);
    });

    test("fn may dispose the scope when was called in", () => {
      expect.assertions(1);
      const ready = signal(false);
      let cleaned = 0;
      let parent!: Scope;
      scope(() => {
        parent = scope(() => {
          defer(() => {
            cleaned++;
          });
          when(
            () => get(ready),
            () => {
              dispose(parent);
            },
          );
        });
      });
      set(ready, true);
      expect(cleaned).toBe(1);
    });

    test.skipIf(!DEV)(
      "called in a list's create outside a row scope, development builds still warn of the predicate effect",
      () => {
        expect.assertions(1);
        using warn = spyOn(console, "warn").mockImplementation(() => {});
        const items = signal<readonly { readonly id: number }[]>([]);
        const handle = sub(
          items,
          list(document.createElement("div"), "id", () => {
            when(
              () => true,
              () => {
                effect(() => {});
              },
            );
            return document.createElement("p");
          }),
        );
        set(items, [{ id: 1 }]);
        dispose(handle);
        expect(warn.mock.calls.map((args) => String(args[0]))).toEqual([
          "stage1: a list's create called effect, sub, computed, or defer outside a scope: the list's wiring owns the resource, not the row; make it in a scope of the row's own that the list's drop disposes",
        ]);
      },
    );
  });

  describe("batches", () => {
    test("a predicate true then false again within one batch does not call fn", () => {
      expect.assertions(1);
      using _ = own(() => {
        const ready = signal(false);
        let calls = 0;
        when(
          () => get(ready),
          () => {
            calls++;
          },
        );
        batch(() => {
          set(ready, true);
          set(ready, false);
        });
        expect(calls).toBe(0);
      });
    });

    test("a predicate made true in a batch calls fn at the batch end", () => {
      expect.assertions(1);
      using _ = own(() => {
        const ready = signal(false);
        const order: string[] = [];
        when(
          () => get(ready),
          () => {
            order.push("fn");
          },
        );
        batch(() => {
          set(ready, true);
          order.push("batch end");
        });
        expect(order).toEqual(["batch end", "fn"]);
      });
    });

    test("called inside a batch, an initially true predicate calls fn at once", () => {
      expect.assertions(1);
      using _ = own(() => {
        const order: string[] = [];
        batch(() => {
          when(
            () => true,
            () => {
              order.push("fn");
            },
          );
          order.push("batch end");
        });
        expect(order).toEqual(["fn", "batch end"]);
      });
    });
  });

  describe("errors", () => {
    test("an initial predicate throw rethrows from when", () => {
      expect.assertions(1);
      using _ = own(() => {
        expect(() =>
          when(
            () => {
              throw new Error("predicate");
            },
            () => {},
          ),
        ).toThrow("predicate");
      });
    });

    test("after an initial predicate throw, writes to what it read call nothing", () => {
      expect.assertions(1);
      using _ = own(() => {
        const n = signal(0);
        let calls = 0;
        try {
          when(
            () => {
              if (get(n) === 0) throw new Error("predicate");
              return true;
            },
            () => {
              calls++;
            },
          );
        } catch {
          // Asserted by the test above
        }
        set(n, 1);
        expect(calls).toBe(0);
      });
    });

    test("a later predicate throw reaches the writer", () => {
      expect.assertions(1);
      using _ = own(() => {
        const n = signal(0);
        when(
          () => {
            if (get(n) === 1) throw new Error("predicate");
            return get(n) === 2;
          },
          () => {},
        );
        expect(() => {
          set(n, 1);
        }).toThrow("predicate");
      });
    });

    test("after a later predicate throw, the predicate effect still waits on what it read", () => {
      expect.assertions(1);
      using _ = own(() => {
        const n = signal(0);
        let calls = 0;
        when(
          () => {
            if (get(n) === 1) throw new Error("predicate");
            return get(n) === 2;
          },
          () => {
            calls++;
          },
        );
        try {
          set(n, 1);
        } catch {
          // Asserted by the test above
        }
        set(n, 2);
        expect(calls).toBe(1);
      });
    });

    test("a computed's throw reaches the writer, and the predicate effect still waits", () => {
      expect.assertions(2);
      using _ = own(() => {
        const n = signal(0);
        const checked = computed(() => {
          if (get(n) === 1) throw new Error("computed");
          return get(n) === 2;
        });
        let calls = 0;
        when(
          () => get(checked),
          () => {
            calls++;
          },
        );
        expect(() => {
          set(n, 1);
        }).toThrow("computed");
        set(n, 2);
        expect(calls).toBe(1);
      });
    });

    test("an initially true fn's throw rethrows from when", () => {
      expect.assertions(1);
      using _ = own(() => {
        expect(() =>
          when(
            () => true,
            () => {
              throw new Error("fn");
            },
          ),
        ).toThrow("fn");
      });
    });

    test("a later fn throw reaches the writer, and fn is not called again", () => {
      expect.assertions(2);
      using _ = own(() => {
        const ready = signal(false);
        let calls = 0;
        when(
          () => get(ready),
          () => {
            calls++;
            throw new Error("fn");
          },
        );
        expect(() => {
          set(ready, true);
        }).toThrow("fn");
        set(ready, false);
        set(ready, true);
        expect(calls).toBe(1);
      });
    });

    test("a later fn throw does not stop the other effects the write runs", () => {
      expect.assertions(1);
      using _ = own(() => {
        const ready = signal(false);
        const seen: boolean[] = [];
        when(
          () => get(ready),
          () => {
            throw new Error("fn");
          },
        );
        effect(() => {
          seen.push(get(ready));
        });
        try {
          set(ready, true);
        } catch {
          // Asserted by the test above
        }
        expect(seen).toEqual([false, true]);
      });
    });
  });

  describe("retention", () => {
    test("a handle kept after fn ran does not keep predicate or fn alive", async () => {
      expect.assertions(1);
      const refs: WeakRef<object>[] = [];
      // One signal each: a stray conservative stack root (JSC) then keeps one pair, not all
      using root = own(() =>
        Array.from({ length: 20 }, () => {
          const ready = signal(false);
          const predicate = (): boolean => get(ready);
          const fn = (): void => {};
          refs.push(new WeakRef(predicate), new WeakRef(fn));
          const handle = when(predicate, fn);
          set(ready, true);
          return handle;
        }),
      );
      const handles = root.r;
      await Bun.sleep(0); // a WeakRef keeps its target until the current job ends
      Bun.gc(true);
      // Reading `handles` keeps every handle alive until here
      expect([refs.filter((ref) => ref.deref() !== undefined).length < 10, handles.length]).toEqual(
        [true, 20],
      );
    });
  });
});

type Tier = Pick<typeof lite, "dispose" | "set" | "signal" | "sub">;

describe.each([
  ["stage1/semilite", semilite as unknown as Tier],
  ["stage1/lite", lite],
  ["stage1/ultralite", ultralite as unknown as Tier],
])(
  "the README's condition on one signal, on %s",
  (_tier, { dispose: end, set: write, signal: make, sub: follow }) => {
    const whenSource = <T>(
      source: lite.ReadonlySignal<T>,
      predicate: (value: T) => boolean,
      fn: (value: T) => void,
    ): lite.Effect | undefined => {
      if (predicate(source.v)) {
        fn(source.v);
        return undefined;
      }
      // oxlint-disable-next-line oxclippy/let-and-return -- the binding is the self-reference
      const handle = follow(source, (value) => {
        if (predicate(value)) {
          end(handle);
          fn(value);
        }
      });
      return handle;
    };
    const isReady = (status: string): boolean => status === "ready";

    test("a value that already matches calls fn with it before whenSource returns", () => {
      expect.assertions(1);
      const seen: string[] = [];
      const pending = whenSource(make("ready"), isReady, (status) => {
        seen.push(status);
      });
      expect([seen, pending]).toEqual([["ready"], undefined]);
    });

    test("a write that matches calls fn once, with that value", () => {
      expect.assertions(1);
      const status = make("idle");
      const seen: string[] = [];
      whenSource(status, isReady, (value) => {
        seen.push(value);
      });
      for (const value of ["loading", "ready", "idle", "ready"]) write(status, value);
      expect(seen).toEqual(["ready"]);
    });

    test("fn's write to the source does not call fn again", () => {
      expect.assertions(1);
      const n = make(0);
      let calls = 0;
      whenSource(
        n,
        (value) => value > 0,
        (value) => {
          // A bound: without the disposal first, ultralite's nested call would never end
          if (++calls < 3) write(n, value + 1);
        },
      );
      write(n, 1);
      expect(calls).toBe(1);
    });

    test("disposing the returned subscription first cancels fn", () => {
      expect.assertions(1);
      const status = make("idle");
      let calls = 0;
      const pending = whenSource(status, isReady, () => {
        calls++;
      });
      if (pending) end(pending);
      write(status, "ready");
      expect(calls).toBe(0);
    });

    test("a write to another signal the predicate reads does not check it", () => {
      expect.assertions(1);
      const status = make("ready");
      const enabled = make(false);
      let calls = 0;
      whenSource(
        status,
        (value) => enabled.v && isReady(value),
        () => {
          calls++;
        },
      );
      write(enabled, true);
      expect(calls).toBe(0);
    });
  },
);
