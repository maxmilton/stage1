// What lease promises (src/composables/lease.ts header). Run in both modes: `bun test` (dev checks on) and
// `NODE_ENV=production bun test`.

import { describe, expect, expectTypeOf, test } from "bun:test";
import { lease } from "../../src/composables/lease.ts";
import { defer, dispose, effect, get, scope, set, signal } from "../../src/signal.ts";

// oxlint-disable-next-line node/no-process-env
const DEV = process.env.NODE_ENV !== "production";

/** A lease whose generations are numbered from 1; `log` records "start n" and "stop n". */
const counted = (): { acquire: () => () => void; log: string[] } => {
  const log: string[] = [];
  let generation = 0;
  const acquire = lease(() => {
    const n = ++generation;
    log.push(`start ${n}`);
    return () => {
      log.push(`stop ${n}`);
    };
  });
  return { acquire, log };
};

describe("lease", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf(lease).not.toBeAny();
    expectTypeOf(lease).toBeFunction();
    expectTypeOf(lease).parameters.toEqualTypeOf<[start: () => () => void]>();
    expectTypeOf(lease).returns.toEqualTypeOf<() => () => void>();
    // @ts-expect-error - start must return its cleanup
    lease(() => {});
  });

  describe("counting", () => {
    test("the first acquisition starts it", () => {
      expect.assertions(1);
      const { acquire, log } = counted();
      acquire();
      expect(log).toEqual(["start 1"]);
    });

    test("a later acquisition shares the running generation", () => {
      expect.assertions(1);
      const { acquire, log } = counted();
      acquire();
      acquire();
      expect(log).toEqual(["start 1"]);
    });

    test("every acquisition returns the same release", () => {
      expect.assertions(1);
      const { acquire } = counted();
      expect(acquire()).toBe(acquire());
    });

    test("a release that leaves an acquisition held does not stop it", () => {
      expect.assertions(1);
      const { acquire, log } = counted();
      const release = acquire();
      acquire();
      release();
      expect(log).toEqual(["start 1"]);
    });

    test("the last release stops it once", () => {
      expect.assertions(1);
      const { acquire, log } = counted();
      const release = acquire();
      acquire();
      release();
      release();
      expect(log).toEqual(["start 1", "stop 1"]);
    });

    test("an acquisition after the last release starts a fresh generation", () => {
      expect.assertions(1);
      const { acquire, log } = counted();
      acquire()();
      acquire()();
      expect(log).toEqual(["start 1", "stop 1", "start 2", "stop 2"]);
    });

    test("independent leases do not share a count", () => {
      expect.assertions(1);
      const a = counted();
      const b = counted();
      const releaseA = a.acquire();
      b.acquire()();
      releaseA();
      expect([a.log, b.log]).toEqual([
        ["start 1", "stop 1"],
        ["start 1", "stop 1"],
      ]);
    });
  });

  describe("errors", () => {
    test("a start that throws reaches the acquisition", () => {
      expect.assertions(1);
      const acquire = lease(() => {
        throw new Error("start");
      });
      expect(() => acquire()).toThrow("start");
    });

    test("a start that threw leaves it stopped: the next acquisition starts it", () => {
      expect.assertions(2);
      let fail = true;
      const log: string[] = [];
      const acquire = lease(() => {
        if (fail) throw new Error("start");
        log.push("start");
        return () => {
          log.push("stop");
        };
      });
      expect(() => acquire()).toThrow("start");
      fail = false;
      acquire()();
      expect(log).toEqual(["start", "stop"]);
    });

    test("a cleanup that throws reaches the last release", () => {
      expect.assertions(1);
      const acquire = lease(() => () => {
        throw new Error("stop");
      });
      const release = acquire();
      expect(release).toThrow("stop");
    });

    test("a cleanup that threw leaves it stopped: the next acquisition starts it", () => {
      expect.assertions(2);
      let starts = 0;
      const acquire = lease(() => {
        starts++;
        return () => {
          throw new Error("stop");
        };
      });
      expect(acquire()).toThrow("stop");
      acquire();
      expect(starts).toBe(2);
    });

    test("a stopped lease keeps no generation's state reachable", async () => {
      expect.assertions(2);
      const kept: unknown[] = [];
      const states: WeakRef<object>[] = [];
      for (let index = 0; index < 20; index++) {
        const acquire = lease(() => {
          const state = { stopped: false };
          states.push(new WeakRef(state));
          return () => {
            state.stopped = true;
          };
        });
        acquire()();
        kept.push(acquire);
      }
      await Bun.sleep(0); // a WeakRef keeps its target until the current job ends
      Bun.gc(true);
      expect(states.filter((ref) => ref.deref() !== undefined).length).toBeLessThan(10);
      expect(kept).toHaveLength(20); // keeps the leases reachable through the collection
    });
  });

  describe("reentrancy", () => {
    test("an acquisition during start joins the generation being started", () => {
      expect.assertions(1);
      let inner: (() => void) | undefined;
      const log: string[] = [];
      const acquire = lease(() => {
        log.push("start");
        inner ??= acquire();
        return () => {
          log.push("stop");
        };
      });
      const outer = acquire();
      outer();
      log.push("outer released");
      inner?.();
      expect(log).toEqual(["start", "outer released", "stop"]);
    });

    test("an acquisition released during start leaves the starting generation running", () => {
      expect.assertions(1);
      let nested = false;
      const log: string[] = [];
      const acquire = lease(() => {
        log.push("start");
        if (!nested) {
          nested = true;
          acquire()();
        }
        return () => {
          log.push("stop");
        };
      });
      const release = acquire();
      log.push("acquired");
      release();
      expect(log).toEqual(["start", "acquired", "stop"]);
    });

    test("an acquisition during the cleanup starts a new generation", () => {
      expect.assertions(1);
      let again: (() => void) | undefined;
      let generation = 0;
      const log: string[] = [];
      const acquire = lease(() => {
        const n = ++generation;
        log.push(`start ${n}`);
        return () => {
          if (n === 1) again = acquire();
          log.push(`stop ${n}`);
        };
      });
      acquire()();
      again?.();
      expect(log).toEqual(["start 1", "start 2", "stop 1", "stop 2"]);
    });

    test("a cleanup that throws after acquiring leaves the new generation running", () => {
      expect.assertions(2);
      let again: (() => void) | undefined;
      let generation = 0;
      let stops = 0;
      const acquire = lease(() => {
        const first = ++generation === 1;
        return () => {
          stops++;
          if (first) {
            again = acquire();
            throw new Error("stop");
          }
        };
      });
      expect(acquire()).toThrow("stop");
      again?.();
      expect(stops).toBe(2);
    });

    test("start and cleanup may acquire and release another lease", () => {
      expect.assertions(1);
      const socket = counted();
      const channel = lease(() => {
        const release = socket.acquire();
        socket.log.push("channel open");
        return () => {
          socket.log.push("channel closed");
          release();
        };
      });
      channel()();
      expect(socket.log).toEqual(["start 1", "channel open", "channel closed", "stop 1"]);
    });

    test("Accepted tradeoff: two leases that hold each other are never released", () => {
      expect.assertions(1);
      const log: string[] = [];
      // oxlint-disable-next-line prefer-const -- assigned after a, which reads it
      let b: () => () => void;
      const a = lease(() => {
        const release = b();
        return () => {
          log.push("stop a");
          release();
        };
      });
      b = lease(() => {
        const release = a();
        return () => {
          log.push("stop b");
          release();
        };
      });
      a()();
      expect(log).toEqual([]);
    });

    test.if(DEV)("dev: a start that throws while a joined acquisition is held throws", () => {
      expect.assertions(2);
      const cause = new Error("start");
      const acquire = lease(() => {
        acquire();
        throw cause;
      });
      let thrown: unknown;
      try {
        acquire();
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toHaveProperty(
        "message",
        expect.stringMatching(/^stage1: lease's start threw/u),
      );
      expect(thrown).toHaveProperty("cause", cause);
    });

    test.if(!DEV)(
      "Characterization (production): a start that throws while a joined acquisition is held leaves no running generation, and that release throws",
      () => {
        expect.assertions(3);
        let escaped: (() => void) | undefined;
        let starts = 0;
        const acquire = lease(() => {
          starts++;
          if (starts === 1) {
            escaped = acquire();
            throw new Error("start");
          }
          return () => {};
        });
        expect(() => acquire()).toThrow("start");
        acquire()();
        expect(starts).toBe(1);
        expect(() => escaped?.()).toThrow(TypeError);
      },
    );
  });

  describe("with owners", () => {
    test("scope(acquire) holds a lease until the scope is disposed", () => {
      expect.assertions(2);
      const { acquire, log } = counted();
      const held = scope(acquire);
      expect(log).toEqual(["start 1"]);
      dispose(held);
      expect(log).toEqual(["start 1", "stop 1"]);
    });

    test("an owner disposed twice releases once", () => {
      expect.assertions(1);
      const { acquire, log } = counted();
      const other = acquire();
      const held = scope(acquire);
      dispose(held);
      dispose(held);
      log.push("other holds");
      other();
      expect(log).toEqual(["start 1", "other holds", "stop 1"]);
    });

    test("defer(acquire()) releases after the owner's newer children are disposed", () => {
      expect.assertions(1);
      const { acquire, log } = counted();
      dispose(
        scope(() => {
          defer(acquire());
          effect(() => () => {
            log.push("consumer disposed");
          });
        }),
      );
      expect(log).toEqual(["start 1", "consumer disposed", "stop 1"]);
    });

    test("Characterization: work start creates belongs to the first acquirer (leaseScope's reason)", () => {
      expect.assertions(1);
      const input = signal(0);
      const seen: number[] = [];
      const acquire = lease(() => {
        effect(() => {
          seen.push(get(input));
        });
        return () => {};
      });
      const first = scope(acquire);
      scope(acquire);
      dispose(first);
      set(input, 1);
      expect(seen).toEqual([0]);
    });
  });

  describe.if(DEV)("dev checks", () => {
    test("a release with nothing acquired throws", () => {
      expect.assertions(1);
      const { acquire } = counted();
      const release = acquire();
      release();
      expect(release).toThrow("stage1: lease released more times than it was acquired");
    });

    test("a release during start with no joined acquisition throws", () => {
      expect.assertions(1);
      // oxlint-disable-next-line prefer-const -- assigned after the lease, whose start reads it
      let release: (() => void) | undefined;
      const acquire = lease(() => {
        release?.();
        return () => {};
      });
      release = acquire();
      release();
      expect(() => acquire()).toThrow("stage1: lease released more times than it was acquired");
    });

    test("a start that returns no function throws", () => {
      expect.assertions(1);
      const acquire = lease((() => {}) as unknown as () => () => void);
      expect(() => acquire()).toThrow("stage1: lease's start returned no cleanup function");
    });

    test("a start that returned no function leaves it stopped", () => {
      expect.assertions(2);
      let starts = 0;
      const acquire = lease((() => {
        starts++;
        return starts === 1 ? undefined : () => {};
      }) as () => () => void);
      expect(() => acquire()).toThrow();
      acquire()();
      expect(starts).toBe(2);
    });
  });

  test.if(!DEV)(
    "Characterization (production): after an extra release the next acquisition does not start it",
    () => {
      expect.assertions(1);
      const { acquire, log } = counted();
      const release = acquire();
      release();
      release();
      acquire();
      expect(log).toEqual(["start 1", "stop 1"]);
    },
  );
});
