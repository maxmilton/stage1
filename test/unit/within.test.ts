import { describe, expect, test } from "bun:test";
import { list } from "../../src/reconcile.ts";
import {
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
  scheduledSub,
  type Scope,
  scope,
  set,
  signal,
  sub,
  within,
} from "../../src/signal.ts";

describe("[LIFE-01] within completion", () => {
  test("a throw drains late cleanups under a hold before propagating undefined", () => {
    expect.assertions(2);
    const root = scope(() => {});
    const source = signal(0);
    const events: string[] = [];
    const control = sub(source, (value) => {
      events.push(`see ${value}`);
    });
    let failure: unknown = "returned";
    try {
      within(root, () => {
        dispose(root);
        defer(() => {
          events.push(`older ${source.v}`);
        });
        defer(() => {
          set(source, 1);
          events.push("newer");
        });
        // oxlint-disable-next-line no-throw-literal typescript/only-throw-error -- ERR-01 permits any payload.
        throw undefined;
      });
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeUndefined();
    events.push("caught");
    dispose(root);
    dispose(control);
    expect(events).toEqual(["see 0", "newer", "older 1", "see 1", "caught"]);
  });

  test("within drains pending work before rethrowing either the body or delivery error", () => {
    expect.assertions(4);
    const target = scope(() => {});
    const source = signal(0);
    const forwarded = signal(0);
    const events: string[] = [];
    const body = new Error("body");
    const delivery = new Error("delivery");
    const caller = scope(() => {
      const current = owner();
      sub(forwarded, (value) => {
        events.push(`see ${value}`);
      });
      sub(source, (value) => {
        set(forwarded, value);
        if (value === 1) {
          events.push("throw");
          throw delivery;
        }
      });

      let failure: unknown;
      try {
        within(target, () => {
          dispose(target);
          defer(() => {
            events.push("older");
          });
          defer(() => {
            set(source, 1);
          });
          throw body;
        });
      } catch (error) {
        failure = error;
      }
      expect(failure === body || failure === delivery).toBe(true);
      expect(owner()).toBe(current);
      expect(events).toEqual(["see 0", "older", "throw", "see 1"]);
      set(source, 2);
      expect(events).toEqual(["see 0", "older", "throw", "see 1", "see 2"]);
    });
    dispose(caller);
  });

  test("an inner exit drains the same target before the outer continuation", () => {
    expect.assertions(2);
    const root = scope(() => {});
    const key = context<string>();
    const events: string[] = [];
    const result = within(root, () => {
      within(root, () => {
        dispose(root);
        provide(key, "late");
        defer(() => {
          events.push(inject(key) ?? "missing");
          defer(() => {
            events.push("added");
          });
        });
      });
      events.push(inject(key) ?? "removed");
      defer(() => {
        events.push("outer");
      });
      return 42;
    });
    expect(result).toBe(42);
    expect(events).toEqual(["late", "added", "removed", "outer"]);
  });

  test("cleanup after a throw sees the caller without subscribing it", () => {
    expect.assertions(2);
    const key = context<string>();
    const root = scope(() => {});
    const ignored = signal(0);
    const tracked = signal(0);
    const events: unknown[] = [];
    const caller = effect(() => {
      const current = owner();
      provide(key, "caller");
      try {
        within(root, () => {
          dispose(root);
          defer(() => {
            events.push(owner() === current, inject(key), get(ignored));
          });
          throw new RangeError("body");
        });
      } catch (error) {
        events.push(error instanceof RangeError);
      }
      events.push(owner() === current, get(tracked));
    });
    set(ignored, 1);
    set(tracked, 1);
    dispose(caller);
    expect(events).toEqual([true, "caller", 0, true, true, 0, true, 1]);
    expect(owner()).toBeUndefined();
  });

  test("disposing an active effect inside within preserves its returned cleanup", () => {
    expect.assertions(1);
    const source = signal(0);
    const events: string[] = [];
    const runner: Effect = effect(() => {
      if (get(source)) {
        within(runner, () => {
          dispose(runner);
          defer(() => {
            events.push("inner");
            dispose(runner);
          });
        });
        events.push("continued");
        get(source);
        defer(() => {
          events.push("late");
        });
        return () => {
          events.push("returned");
        };
      }
      return () => {
        events.push("previous");
      };
    });
    set(source, 1);
    set(source, 2);
    dispose(runner);
    expect(events).toEqual(["previous", "inner", "continued", "late", "returned"]);
  });

  test("a scheduled subscription can finish its rows after the first row disposes it", () => {
    expect.assertions(3);
    const items = signal<{ id: number }[]>([]);
    const events: string[] = [];
    const jobs: (() => void)[] = [];
    const parent = document.createElement("div");
    const rows = list(parent, "id", ({ id }: { id: number }) => {
      if (id === 1) {
        const wiring = owner() as Effect;
        within(wiring, () => {
          dispose(wiring);
          defer(() => {
            events.push("inner");
          });
        });
      }
      scope(() => {
        events.push(`row ${id}`);
        return () => {
          events.push(`drop ${id}`);
        };
      });
      return document.createTextNode(String(id));
    });
    scheduledSub(items, rows, (job) => jobs.push(job));
    set(items, [{ id: 1 }, { id: 2 }]);
    jobs[0]();
    set(items, []);
    expect(jobs).toHaveLength(1);
    expect(parent.textContent).toBe("12");
    expect(events).toEqual(["inner", "row 1", "row 2", "drop 2", "drop 1"]);
  });

  // The subscription suppresses the development check even for an unrelated disposed scope.
  test("Characterization: a late child under an unrelated scope detaches on throw", () => {
    expect.assertions(3);
    const target = scope(() => {});
    const source = signal(0);
    const values: number[] = [];
    let child!: Scope;
    const control = sub(source, (value) => {
      values.push(value);
      if (value === 0) {
        expect(() => {
          within(target, () => {
            dispose(target);
            child = scope(() => {
              sub(source, (v) => {
                values.push(10 + v);
              });
            });
            throw new Error("body");
          });
        }).toThrow("body");
      }
    });
    set(source, 1);
    expect(ownerOf(child)).toBeUndefined();
    expect(values).toEqual([0, 10, 1]);
    dispose(target);
    dispose(control);
  });
});
