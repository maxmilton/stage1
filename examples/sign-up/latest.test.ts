// What latest promises (latest.ts: header and JSDoc). Loads are settled by hand. bun test fails the
// running test on an unhandled rejection, so every test also checks that it leaves none; one that a
// handler's throw causes is observed in a process of its own.

import { describe, expect, test } from "bun:test";
import { type Latest, latest } from "./latest.ts";

/** Lets the promise callbacks queued until now, and those they queue, run: one task. */
const settled = (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

const never = (): Promise<never> => Promise.withResolvers<never>().promise;

interface Call {
  readonly key: string;
  readonly abort: AbortSignal;
  readonly resolve: (value: string) => void;
}

/**
 * A latest, and what its handler is told, as "pending", "ready A", "error no". `load(key)` starts a
 * load that is settled by hand and, with `honour`, rejects at an abort as `fetch` does.
 */
const made = (
  honour = true,
): Latest<string> & { told: string[]; calls: Call[]; load: (key: string) => void } => {
  const told: string[] = [];
  const calls: Call[] = [];
  const loads = latest<string>((outcome, payload) => {
    if (outcome === "pending") told.push(outcome);
    else told.push(`${outcome} ${payload instanceof Error ? payload.message : String(payload)}`);
  });
  return {
    ...loads,
    told,
    calls,
    load: (key) => {
      loads.start((abort) => {
        const { promise, resolve, reject } = Promise.withResolvers<string>();
        if (honour) {
          abort.addEventListener("abort", () => {
            reject(abort.reason);
          });
        }
        calls.push({ key, abort, resolve });
        return promise;
      });
    },
  };
};

describe("latest: what the handler is told", () => {
  test("pending, once fn returned", () => {
    expect.assertions(1);
    const log: string[] = [];
    const loads = latest((...told) => {
      log.push(told[0]);
    });
    loads.start(() => {
      log.push("fn");
      return never();
    });
    expect(log).toEqual(["fn", "pending"]);
  });

  test("the value of a load that resolves", async () => {
    expect.assertions(1);
    const m = made();
    m.load("a");
    m.calls[0].resolve("A");
    await settled();
    expect(m.told).toEqual(["pending", "ready A"]);
  });

  test("the reason of a load that rejects", async () => {
    expect.assertions(1);
    const m = made();
    m.start(() => Promise.reject(new Error("no")));
    await settled();
    expect(m.told).toEqual(["pending", "error no"]);
  });

  test("a plain value, after start returned", async () => {
    expect.assertions(2);
    const m = made();
    m.start(() => "plain");
    expect(m.told).toEqual(["pending"]);
    await settled();
    expect(m.told).toEqual(["pending", "ready plain"]);
  });

  test("a synchronous throw of fn, after start returned", async () => {
    expect.assertions(2);
    const m = made();
    m.start(() => {
      throw new Error("sync");
    });
    expect(m.told).toEqual(["pending"]);
    await settled();
    expect(m.told).toEqual(["pending", "error sync"]);
  });
});

describe("latest: a start while a load is in flight", () => {
  test("the superseded load is not told when it resolves before the newer one", async () => {
    expect.assertions(1);
    const m = made(false);
    m.load("a");
    m.load("b");
    m.calls[0].resolve("A");
    await settled();
    m.calls[1].resolve("B");
    await settled();
    expect(m.told).toEqual(["pending", "pending", "ready B"]);
  });

  test("the superseded load is not told when it resolves after the newer one", async () => {
    expect.assertions(1);
    const m = made(false);
    m.load("a");
    m.load("b");
    m.calls[1].resolve("B");
    await settled();
    m.calls[0].resolve("A");
    await settled();
    expect(m.told).toEqual(["pending", "pending", "ready B"]);
  });

  test("the superseded load's AbortError is not told", async () => {
    expect.assertions(1);
    const m = made();
    m.load("a");
    m.load("b");
    await settled();
    expect(m.told).toEqual(["pending", "pending"]);
  });

  test("aborts it before fn is called", () => {
    expect.assertions(1);
    const m = made(false);
    m.load("a");
    const [superseded] = m.calls;
    let aborted: boolean | undefined;
    m.start(() => {
      ({ aborted } = superseded.abort);
      return "b";
    });
    expect(aborted).toBe(true);
  });

  test("does not abort a load that landed", async () => {
    expect.assertions(1);
    const m = made();
    m.load("a");
    const [landed] = m.calls;
    landed.resolve("A");
    await settled();
    m.load("b");
    expect(landed.abort.aborted).toBe(false);
  });
});

describe("latest: stop", () => {
  test("the load in flight is not told when it resolves", async () => {
    expect.assertions(1);
    const m = made(false);
    m.load("a");
    m.stop();
    m.calls[0].resolve("A");
    await settled();
    expect(m.told).toEqual(["pending"]);
  });

  test("aborts the load in flight", () => {
    expect.assertions(1);
    const m = made();
    m.load("a");
    m.stop();
    expect(m.calls[0].abort.aborted).toBe(true);
  });

  test("a start after it lands", async () => {
    expect.assertions(1);
    const m = made();
    m.load("a");
    m.stop();
    m.load("b");
    m.calls[1].resolve("B");
    await settled();
    expect(m.told).toEqual(["pending", "pending", "ready B"]);
  });
});

describe("latest: pending", () => {
  test("is true only while a load is in flight", () => {
    expect.assertions(1);
    const m = made();
    const seen = [m.pending()];
    m.load("a");
    seen.push(m.pending());
    m.stop();
    seen.push(m.pending());
    expect(seen).toEqual([false, true, false]);
  });

  test("is false once the handler is told the outcome", async () => {
    expect.assertions(1);
    const seen: string[] = [];
    const loads = latest<string>((...told) => {
      seen.push(`${told[0]} ${loads.pending()}`);
    });
    loads.start(() => "a");
    await settled();
    expect(seen).toEqual(["pending true", "ready false"]);
  });
});

describe("latest: a start or a stop made inside one", () => {
  test("a start in an abort listener is newer: the start that aborted never calls fn", () => {
    expect.assertions(1);
    const m = made();
    m.start((abort) => {
      abort.addEventListener("abort", () => {
        m.load("inner");
      });
      return never();
    });
    m.load("outer");
    expect(m.calls.map((call) => call.key)).toEqual(["inner"]);
  });

  test("a stop in an abort listener drops the start that aborted", () => {
    expect.assertions(1);
    const m = made();
    m.start((abort) => {
      abort.addEventListener("abort", m.stop);
      return never();
    });
    m.load("outer");
    expect(m.calls).toEqual([]);
  });

  test("a start in fn supersedes the load it is making", async () => {
    expect.assertions(1);
    const m = made();
    m.start(() => {
      m.start(() => "inner");
      return "outer";
    });
    await settled();
    expect(m.told).toEqual(["pending", "ready inner"]);
  });

  test("a start in a landing begins the next load", async () => {
    expect.assertions(1);
    const pages: number[] = [];
    const loads = latest<number>((outcome, page) => {
      if (outcome === "ready") {
        pages.push(page);
        if (page < 3) loads.start(() => page + 1);
      }
    });
    loads.start(() => 1);
    await settled();
    expect(pages).toEqual([1, 2, 3]);
  });
});

describe("latest: a handler that throws", () => {
  test("when told pending, throws to the caller of start", () => {
    expect.assertions(1);
    const loads = latest(() => {
      throw new Error("handler");
    });
    expect(() => {
      loads.start(never);
    }).toThrow("handler");
  });

  test("when told ready, is reported, and not told its own error", () => {
    expect.assertions(1);
    const { stdout } = Bun.spawnSync(
      [
        process.execPath,
        "-e",
        `import { latest } from "./latest.ts";
        process.on("unhandledRejection", (error) => { console.log(\`unhandled \${error.message}\`); });
        latest((outcome) => {
          console.log(outcome);
          if (outcome === "ready") throw new Error("handler");
        }).start(() => "a");`,
      ],
      // A bound: a run that never ends is killed
      { cwd: import.meta.dir, timeout: 5000 },
    );
    expect(stdout.toString()).toBe("pending\nready\nunhandled handler\n");
  });
});
