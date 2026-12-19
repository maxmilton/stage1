// What leaseScope promises (src/composables/lease-scope.ts header): the generation's ownership, the provider's
// bounds, and how it composes with effects, subscriptions and later callbacks. Run in both modes: `bun test`
// (dev checks on) and `NODE_ENV=production bun test`.

import { describe, expect, expectTypeOf, test } from "bun:test";
import { leaseScope } from "../../src/composables/lease-scope.ts";
import {
  type Computed,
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
  within,
} from "../../src/signal.ts";

// oxlint-disable-next-line node/no-process-env
const DEV = process.env.NODE_ENV !== "production";

/**
 * A provider and a lease on it whose generation runs a producer effect copying `input` to
 * `output`; `log` records "start n" and "stop n" per generation.
 */
const shared = () => {
  const log: string[] = [];
  const input = signal(0);
  const output = signal(0);
  const provider = scope(() => {});
  let generation = 0;
  const acquire = leaseScope(provider, () => {
    const n = ++generation;
    log.push(`start ${n}`);
    effect(() => {
      set(output, get(input));
    });
    return () => {
      log.push(`stop ${n}`);
    };
  });
  return { acquire, input, log, output, provider };
};

/** A consumer scope holding a lease, with an effect that records what it reads from `output`. */
const consumer = (
  acquire: () => () => void,
  output: ReturnType<typeof shared>["output"],
  seen: number[] = [],
): Scope =>
  scope(() => {
    defer(acquire());
    effect(() => {
      seen.push(get(output));
    });
  });

describe("leaseScope", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf(leaseScope).not.toBeAny();
    expectTypeOf(leaseScope).toBeFunction();
    expectTypeOf(leaseScope).parameters.toEqualTypeOf<
      // oxlint-disable-next-line typescript/no-invalid-void-type
      [provider: Scope, init: () => void | (() => void)]
    >();
    expectTypeOf(leaseScope).returns.toEqualTypeOf<() => () => void>();
    expectTypeOf((fx: Effect) => {
      // @ts-expect-error - the provider is a scope: an effect re-runs and disposes the generation
      leaseScope(fx, () => {});
    }).toBeFunction();
  });

  describe("ownership", () => {
    test("disposing the first consumer leaves the producer running for the others", () => {
      expect.assertions(1);
      const { acquire, input, output } = shared();
      const seen: number[] = [];
      const first = consumer(acquire, output);
      consumer(acquire, output, seen);
      dispose(first);
      set(input, 1);
      expect(seen).toEqual([0, 1]);
    });

    test.each([
      ["first", "second"],
      ["second", "first"],
    ])("disposing the %s consumer, then the %s, stops it at the last", (one, two) => {
      expect.assertions(2);
      const { acquire, log, output } = shared();
      const consumers: Record<string, Scope> = {
        first: consumer(acquire, output),
        second: consumer(acquire, output),
      };
      dispose(consumers[one]);
      expect(log).toEqual(["start 1"]);
      dispose(consumers[two]);
      expect(log).toEqual(["start 1", "stop 1"]);
    });

    test("init runs in a scope of its own, not as the consumer", () => {
      expect.assertions(2);
      let made: unknown;
      const provider = scope(() => {});
      const acquire = leaseScope(provider, () => {
        made = owner();
      });
      let consumerOwner: unknown;
      scope(() => {
        consumerOwner = owner();
        defer(acquire());
      });
      expect(made).not.toBe(consumerOwner);
      expect(made).not.toBe(provider);
    });

    test("the last release disposes the generation's work, newest first, then init's cleanup", () => {
      expect.assertions(1);
      const log: string[] = [];
      const source = signal(0);
      const provider = scope(() => {});
      const acquire = leaseScope(provider, () => {
        defer(() => {
          log.push("defer");
        });
        const c = computed(() => get(source) + 1);
        effect(() => {
          get(c);
          return () => {
            log.push("effect");
          };
        });
        sub(source, () => {
          defer(() => {
            log.push("sub");
          });
        });
        scope(() => () => {
          log.push("scope");
        });
        return () => {
          log.push("init");
        };
      });
      acquire()();
      expect(log).toEqual(["scope", "sub", "effect", "defer", "init"]);
    });

    test("an acquisition after the last release runs init in a new scope", () => {
      expect.assertions(1);
      const owners: unknown[] = [];
      const acquire = leaseScope(
        scope(() => {}),
        () => {
          owners.push(owner());
        },
      );
      acquire()();
      acquire()();
      expect(owners[0]).not.toBe(owners[1]);
    });

    test("a consumer disposed twice releases once", () => {
      expect.assertions(1);
      const { acquire, log, output } = shared();
      const first = consumer(acquire, output);
      const second = consumer(acquire, output);
      dispose(first);
      dispose(first);
      log.push("second holds");
      dispose(second);
      expect(log).toEqual(["start 1", "second holds", "stop 1"]);
    });

    test("scope(acquire) holds the generation until that scope is disposed", () => {
      expect.assertions(2);
      const { acquire, log } = shared();
      const held = scope(acquire);
      expect(log).toEqual(["start 1"]);
      dispose(held);
      expect(log).toEqual(["start 1", "stop 1"]);
    });

    test("an app disposes its consumers, newest first, then the generation, then the provider", () => {
      expect.assertions(1);
      const log: string[] = [];
      const app = scope(() => {
        const provider = scope(() => () => {
          log.push("provider");
        });
        const acquire = leaseScope(provider, () => {
          effect(() => () => {
            log.push("producer");
          });
          return () => {
            log.push("generation");
          };
        });
        for (const name of ["A", "B"]) {
          scope(() => {
            defer(acquire());
            defer(() => {
              log.push(`${name} releasing`);
            });
            effect(() => () => {
              log.push(`${name} effect`);
            });
          });
        }
      });
      dispose(app);
      expect(log).toEqual([
        "B effect",
        "B releasing",
        "A effect",
        "A releasing",
        "producer",
        "generation",
        "provider",
      ]);
    });
  });

  describe("acquiring", () => {
    test("an acquisition in a tracked effect does not track init's reads", () => {
      expect.assertions(1);
      const read = signal(0);
      const acquire = leaseScope(
        scope(() => {}),
        () => {
          get(read);
        },
      );
      let runs = 0;
      effect(() => {
        runs++;
        defer(acquire());
      });
      set(read, 1);
      expect(runs).toBe(1);
    });

    test("the caller's tracker is given back after init", () => {
      expect.assertions(1);
      const read = signal(0);
      const acquire = leaseScope(
        scope(() => {}),
        () => {},
      );
      let runs = 0;
      effect(() => {
        runs++;
        defer(acquire());
        get(read);
      });
      set(read, 1);
      expect(runs).toBe(2);
    });

    test("the caller's owner is given back after init", () => {
      expect.assertions(1);
      const acquire = leaseScope(
        scope(() => {}),
        () => {},
      );
      let before: unknown;
      let after: unknown;
      scope(() => {
        before = owner();
        defer(acquire());
        after = owner();
      });
      expect(after).toBe(before);
    });

    test("a teardown the last release runs tracks nothing in the releasing effect", () => {
      expect.assertions(1);
      const read = signal(0);
      const tick = signal(0);
      const acquire = leaseScope(
        scope(() => {}),
        () => () => {
          get(read);
        },
      );
      let runs = 0;
      effect(() => {
        runs++;
        get(tick);
        defer(acquire());
      });
      set(tick, 1);
      set(read, 1);
      expect(runs).toBe(2);
    });

    test("an init that throws disposes what it made and reaches the acquisition", () => {
      expect.assertions(2);
      const log: string[] = [];
      const acquire = leaseScope(
        scope(() => {}),
        () => {
          effect(() => () => {
            log.push("disposed");
          });
          throw new Error("init");
        },
      );
      expect(() => acquire()).toThrow("init");
      expect(log).toEqual(["disposed"]);
    });

    test("an init that threw leaves it stopped: the next acquisition runs init again", () => {
      expect.assertions(2);
      let runs = 0;
      const acquire = leaseScope(
        scope(() => {}),
        () => {
          if (++runs === 1) throw new Error("init");
        },
      );
      expect(() => acquire()).toThrow("init");
      acquire();
      expect(runs).toBe(2);
    });

    test("a subscriber that init's write runs at rest joins the starting generation", () => {
      expect.assertions(2);
      const ready = signal(false);
      let starts = 0;
      const acquire = leaseScope(
        scope(() => {}),
        () => {
          starts++;
          set(ready, true);
        },
      );
      effect(() => {
        if (get(ready)) defer(acquire());
      });
      const release = acquire();
      release();
      expect(starts).toBe(1);
      set(ready, false);
      acquire();
      expect(starts).toBe(2);
    });

    test("a consumer that init's work disposes while it acquires still releases", () => {
      expect.assertions(1);
      // oxlint-disable-next-line unicorn/no-useless-undefined -- no victim yet
      const victim = signal<Scope | undefined>(undefined);
      effect(() => {
        const target = get(victim);
        if (target !== undefined) dispose(target);
      });
      const log: string[] = [];
      let me: Scope | undefined;
      const acquire = leaseScope(
        scope(() => {}),
        () => {
          log.push("start");
          set(victim, me);
          return () => {
            log.push("stop");
          };
        },
      );
      scope(() => {
        me = owner() as Scope;
        defer(acquire());
      });
      expect(log).toEqual(["start", "stop"]);
    });

    test("an acquisition during the cleanup starts a new generation under the provider", () => {
      expect.assertions(2);
      let again: (() => void) | undefined;
      let generation = 0;
      const provider = scope(() => {});
      const log: string[] = [];
      const acquire = leaseScope(provider, () => {
        const n = ++generation;
        log.push(`start ${n}`);
        return () => {
          if (n === 1) again = acquire();
          log.push(`stop ${n}`);
        };
      });
      acquire()();
      expect(log).toEqual(["start 1", "start 2", "stop 1"]);
      dispose(provider);
      expect(log).toEqual(["start 1", "start 2", "stop 1", "stop 2"]);
      again?.();
    });

    test("a generation that defers another lease, then its own teardown, tears down before releasing", () => {
      expect.assertions(1);
      const log: string[] = [];
      const provider = scope(() => {});
      const socket = leaseScope(provider, () => {
        log.push("socket open");
        return () => {
          log.push("socket closed");
        };
      });
      const channel = leaseScope(provider, () => {
        defer(socket());
        log.push("channel open");
        defer(() => {
          log.push("channel closed");
        });
      });
      channel()();
      expect(log).toEqual(["socket open", "channel open", "channel closed", "socket closed"]);
    });
  });

  describe("the provider", () => {
    test("disposing it disposes the running generation with leases still held", () => {
      expect.assertions(1);
      const { acquire, log, provider } = shared();
      acquire();
      dispose(provider);
      expect(log).toEqual(["start 1", "stop 1"]);
    });

    test("releases after its disposal do nothing", () => {
      expect.assertions(1);
      const { acquire, log, provider } = shared();
      const release = acquire();
      acquire();
      dispose(provider);
      release();
      release();
      expect(log).toEqual(["start 1", "stop 1"]);
    });

    test("an acquisition after its disposal, with none held, starts nothing", () => {
      expect.assertions(1);
      const { acquire, log, provider } = shared();
      dispose(provider);
      acquire()();
      expect(log).toEqual([]);
    });

    test("an acquisition after its disposal, with one held, starts nothing", () => {
      expect.assertions(1);
      const { acquire, log, provider } = shared();
      const held = acquire();
      dispose(provider);
      const late = acquire();
      held();
      late();
      acquire()();
      expect(log).toEqual(["start 1", "stop 1"]);
    });

    test("Regression: a lease taken and released during its teardown leaves the teardown order", () => {
      expect.assertions(1);
      const log: string[] = [];
      const provider = scope(() => {});
      const other = leaseScope(provider, () => {});
      const acquire = leaseScope(provider, () => {
        effect(() => () => {
          log.push("producer begins");
          other()();
          log.push("producer ends");
        });
        return () => {
          log.push("generation");
        };
      });
      acquire();
      dispose(provider);
      expect(log).toEqual(["producer begins", "producer ends", "generation"]);
    });

    test("disposed during init: what init made is disposed when init returns", () => {
      expect.assertions(1);
      const log: string[] = [];
      const provider = scope(() => {});
      const acquire = leaseScope(provider, () => {
        dispose(provider);
        defer(() => {
          log.push("defer");
        });
        return () => {
          log.push("init");
        };
      });
      const release = acquire();
      log.push("acquired");
      release();
      expect(log).toEqual(["defer", "init", "acquired"]);
    });

    test.if(DEV)("dev: disposed during init, an effect init makes after that throws", () => {
      expect.assertions(1);
      const provider = scope(() => {});
      const acquire = leaseScope(provider, () => {
        dispose(provider);
        effect(() => {});
      });
      expect(() => acquire()).toThrow(
        "stage1: effect, sub, computed, or scope under a disposed owner",
      );
    });
  });

  describe("reactive lifecycle", () => {
    test("Accepted tradeoff: an effect that acquires restarts a resource it alone holds on each re-run", () => {
      expect.assertions(1);
      const { acquire, log } = shared();
      const tick = signal(0);
      effect(() => {
        get(tick);
        defer(acquire());
      });
      set(tick, 1);
      expect(log).toEqual(["start 1", "stop 1", "start 2"]);
    });

    test("acquiring in the effect's stable owner keeps it running across re-runs", () => {
      expect.assertions(1);
      const { acquire, log } = shared();
      const tick = signal(0);
      scope(() => {
        defer(acquire());
        effect(() => {
          get(tick);
        });
      });
      set(tick, 1);
      expect(log).toEqual(["start 1"]);
    });

    test("a subscription's calls hold their leases until the subscription is disposed", () => {
      expect.assertions(2);
      const { acquire, log } = shared();
      const calls = signal(0);
      const s = sub(calls, () => {
        defer(acquire());
      });
      set(calls, 1);
      set(calls, 2);
      expect(log).toEqual(["start 1"]);
      dispose(s);
      expect(log).toEqual(["start 1", "stop 1"]);
    });

    test("a stable signal keeps its subscribers across generations", () => {
      expect.assertions(1);
      const { acquire, input, output } = shared();
      const seen: number[] = [];
      effect(() => {
        seen.push(get(output));
      });
      const release = acquire();
      set(input, 1);
      release();
      set(input, 2);
      acquire();
      expect(seen).toEqual([0, 1, 2]);
    });

    test("a late callback of a disposed generation creates nothing", () => {
      expect.assertions(2);
      const owners: (Effect | Scope)[] = [];
      const acquire = leaseScope(
        scope(() => {}),
        () => {
          const current = owner();
          if (current) owners.push(current);
        },
      );
      acquire()();
      let ran = false;
      const made = within(owners[0], () =>
        effect(() => {
          ran = true;
        }),
      );
      expect(made).toBeUndefined();
      expect(ran).toBeFalse();
    });

    test("a late callback of an old generation does not enter the new one", () => {
      expect.assertions(1);
      const owners: (Effect | Scope)[] = [];
      const acquire = leaseScope(
        scope(() => {}),
        () => {
          const current = owner();
          if (current) owners.push(current);
        },
      );
      acquire()();
      acquire();
      const entered = [within(owners[0], () => true), within(owners[1], () => true)];
      expect(entered).toEqual([undefined, true]);
    });

    test.if(DEV)("dev: a computed of a disposed generation throws when read", () => {
      expect.assertions(1);
      const source = signal(1);
      const made: Computed<number>[] = [];
      const acquire = leaseScope(
        scope(() => {}),
        () => {
          const doubled = computed(() => get(source) * 2);
          get(doubled);
          made.push(doubled);
        },
      );
      acquire()();
      expect(() => get(made[0])).toThrow("stage1: get of a disposed computed");
    });

    test.if(!DEV)(
      "Characterization (production, LIMIT-05): a released generation drops its unobserved outcome",
      () => {
        expect.assertions(1);
        const source = signal(1);
        const made: Computed<number>[] = [];
        const acquire = leaseScope(
          scope(() => {}),
          () => {
            const doubled = computed(() => get(source) * 2);
            get(doubled);
            made.push(doubled);
          },
        );
        acquire()();
        set(source, 5);
        expect(get(made[0])).toBeUndefined();
      },
    );
  });

  test("the shared producer example: B keeps receiving after A goes, and nothing runs after B", () => {
    expect.assertions(2);
    const provider = scope(() => {});
    const input = signal(0);
    const output = signal(0);
    let tick: (() => void) | undefined;
    const acquire = leaseScope(provider, () => {
      const doubled = computed(() => get(input) * 2);
      effect(() => {
        set(output, get(doubled));
      });
      tick = () => {
        set(input, input.v + 1);
      };
      return () => {
        tick = undefined;
      };
    });
    const logA: number[] = [];
    const logB: number[] = [];
    const a = consumer(acquire, output, logA);
    const b = consumer(acquire, output, logB);
    tick?.();
    dispose(a);
    tick?.();
    dispose(b);
    tick?.();
    expect([logA, logB]).toEqual([
      [0, 2],
      [0, 2, 4],
    ]);
    expect(tick).toBeUndefined();
  });
});
