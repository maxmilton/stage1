import { heapStats } from "bun:jsc";
import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { dispose, set, type Signal, sub } from "stage1/lite";
import { BATCH, type Connect, createFake, type Level, TICK } from "./fake.ts";
import { createTail } from "./tail.ts";

type Line = [level: Level, instance: string, text: string];

/** A tail over a stream the test sends: `send` delivers its lines as one batch. */
const open = (capacity: number) => {
  let onLine: Parameters<Connect>[0] | undefined;
  let onBatch: (() => void) | undefined;
  let opened = 0;
  let closed = 0;
  const tail = createTail(capacity, (line, batch) => {
    opened++;
    onLine = line;
    onBatch = batch;
    return () => {
      closed++;
    };
  });
  const send = (...lines: Line[]): void => {
    for (const line of lines) onLine!(...line);
    onBatch!();
  };
  return { tail, send, opened: () => opened, closed: () => closed };
};

/** `count` info lines from web-1, numbered from `from`: "line 0", "line 1", … */
const numbered = (from: number, count: number): Line[] =>
  Array.from({ length: count }, (_, index): Line => ["info", "web-1", `line ${from + index}`]);

describe("Tail", () => {
  test("a line goes into the next slot of the rings", () => {
    expect.assertions(4);
    const { tail, send } = open(4);
    const release = tail.follow();
    send(["info", "web-1", "a"], ["error", "web-2", "b"]);
    expect(tail.texts.slice(0, 2)).toEqual(["a", "b"]);
    expect(tail.levels.slice(0, 2)).toEqual(["info", "error"]);
    expect(tail.instances.slice(0, 2)).toEqual(["web-1", "web-2"]);
    expect(tail.written).toBe(2);
    release();
  });

  test("once the rings are full, a line takes the oldest line's slot", () => {
    expect.assertions(1);
    const { tail, send } = open(3);
    const release = tail.follow();
    send(...numbered(0, 4));
    expect(tail.texts).toEqual(["line 3", "line 1", "line 2"]);
    release();
  });

  test("a burst bigger than the rings leaves its last lines, each in its slot", () => {
    expect.assertions(2);
    const { tail, send } = open(4);
    const release = tail.follow();
    send(...numbered(0, 10));
    // Line n at slot n % 4
    expect(tail.texts).toEqual(["line 8", "line 9", "line 6", "line 7"]);
    expect(tail.written).toBe(10);
    release();
  });

  test("the counts are the lines held, per level", () => {
    expect.assertions(1);
    const { tail, send } = open(3);
    const release = tail.follow();
    send(["debug", "web-1", "a"], ["info", "web-1", "b"], ["info", "web-1", "c"]);
    send(["error", "web-1", "d"]); // drops "a"
    expect(Object.fromEntries(tail.counts)).toEqual({ debug: 0, info: 2, warn: 0, error: 1 });
    release();
  });

  test("after a burst bigger than the rings, the counts add up to the lines held", () => {
    expect.assertions(1);
    const { tail, send } = open(4);
    const release = tail.follow();
    send(
      ...numbered(0, 6),
      ["warn", "web-1", "w"],
      ["error", "web-1", "e"],
      ["error", "web-1", "e"],
      ["debug", "web-1", "d"],
    );
    expect(Object.fromEntries(tail.counts)).toEqual({ debug: 1, info: 0, warn: 1, error: 2 });
    release();
  });

  test("the tick counts once per batch, not per line", () => {
    expect.assertions(1);
    const { tail, send } = open(1000);
    const release = tail.follow();
    const ticks: number[] = [];
    const subscription = sub(tail.tick, (tick) => {
      ticks.push(tick);
    });
    send(...numbered(0, 500));
    send(...numbered(500, 500));
    expect(ticks).toEqual([0, 1, 2]);
    dispose(subscription);
    release();
  });

  // Characterization of README "Mutable data": at 2^30 the tick would leave V8's small integers
  test("the tick wraps to 0 after 2^30 - 1", () => {
    expect.assertions(1);
    const { tail, send } = open(10);
    const release = tail.follow();
    set(tail.tick as Signal<number>, 2 ** 30 - 1);
    send(...numbered(0, 1));
    expect(tail.tick.v).toBe(0);
    release();
  });

  test("an instance joins the roster with its first line", () => {
    expect.assertions(1);
    const { tail, send } = open(10);
    const release = tail.follow();
    send(["info", "web-1", "a"], ["info", "web-2", "b"], ["info", "web-1", "c"]);
    expect(tail.roster.v.map(({ name }) => name)).toEqual(["web-1", "web-2"]);
    release();
  });

  test("an instance joining leaves the roster's earlier array as it was", () => {
    expect.assertions(1);
    const { tail, send } = open(10);
    const release = tail.follow();
    send(["info", "web-1", "a"]);
    const earlier = tail.roster.v;
    send(["info", "web-2", "b"]);
    expect(earlier.map(({ name }) => name)).toEqual(["web-1"]);
    release();
  });

  test("following connects", () => {
    expect.assertions(2);
    const { tail, opened } = open(10);
    const release = tail.follow();
    expect(tail.connected.v).toBe(true);
    expect(opened()).toBe(1);
    release();
  });

  test("two followers share one connection", () => {
    expect.assertions(1);
    const { tail, opened } = open(10);
    const releaseA = tail.follow();
    const releaseB = tail.follow();
    expect(opened()).toBe(1);
    releaseA();
    releaseB();
  });

  test("the connection closes at the last release, not before", () => {
    expect.assertions(3);
    const { tail, closed } = open(10);
    const releaseA = tail.follow();
    const releaseB = tail.follow();
    releaseA();
    expect(tail.connected.v).toBe(true);
    releaseB();
    expect(tail.connected.v).toBe(false);
    expect(closed()).toBe(1);
  });

  test("following after the last release opens a new connection, the lines kept", () => {
    expect.assertions(2);
    const { tail, send, opened } = open(10);
    tail.follow()();
    const release = tail.follow();
    send(["info", "web-1", "a"]);
    expect(opened()).toBe(2);
    expect(tail.texts[0]).toBe("a");
    release();
  });
});

// These tests replace the global clock.
describe.serial("Tail over the fake, a long run", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  // Loose: a tail that kept every line would grow by some 30 MB here
  test("line storage stays bounded with a fixed set of instances", () => {
    expect.assertions(1);
    const tail = createTail(2000, createFake(1, () => 20_000).connect);
    const release = tail.follow();
    jest.advanceTimersByTime(1000); // fills the rings
    Bun.gc(true);
    const before = heapStats().heapSize;
    jest.advanceTimersByTime(15_000); // 300,000 lines and more
    Bun.gc(true);
    expect(heapStats().heapSize - before).toBeLessThan(4_000_000);
    release();
  });
});

describe.serial("createFake", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  /** What a connection to `fake` sends in `ms`: its lines' texts and its batches' sizes. */
  const record = (fake: ReturnType<typeof createFake>, ms: number) => {
    const texts: string[] = [];
    const batches: number[] = [];
    let lines = 0;
    const close = fake.connect(
      (_level, _instance, text) => {
        texts.push(text);
        lines++;
      },
      () => {
        batches.push(lines);
        lines = 0;
      },
    );
    jest.advanceTimersByTime(ms);
    return { texts, batches, close };
  };

  test("the same seed sends the same lines", () => {
    expect.assertions(1);
    const first = record(
      createFake(7, () => 200),
      5 * TICK,
    );
    first.close();
    const second = record(
      createFake(7, () => 200),
      5 * TICK,
    );
    second.close();
    expect(first.texts).toEqual(second.texts);
  });

  test("a line's text names its level and instance after its time", () => {
    expect.assertions(1);
    const sent: Line[] = [];
    const close = createFake(7, () => 200).connect(
      (level, instance, text) => {
        sent.push([level, instance, text]);
      },
      () => {},
    );
    jest.advanceTimersByTime(TICK);
    close();
    expect(sent.map((line) => line[2].split(/ +/u).slice(1, 3))).toEqual(
      sent.map(([level, instance]) => [level.toUpperCase(), instance]),
    );
  });

  test("lines come every TICK ms", () => {
    expect.assertions(2);
    const { batches, close } = record(
      createFake(7, () => 50),
      TICK - 1,
    );
    const early = batches.length;
    jest.advanceTimersByTime(1);
    close();
    expect(early).toBe(0);
    expect(batches).not.toHaveLength(0);
  });

  test("more lines than a batch holds come in several, at once", () => {
    expect.assertions(1);
    const fake = createFake(7, () => 0);
    const { batches, close } = record(fake, 0);
    fake.burst(2 * BATCH + 3);
    close();
    expect(batches).toEqual([BATCH, BATCH, 3]);
  });

  test("the rate is read each time: at 0 nothing comes", () => {
    expect.assertions(2);
    let rate = 0;
    const { batches, close } = record(
      createFake(7, () => rate),
      3 * TICK,
    );
    expect(batches).toEqual([]);
    rate = 1000;
    jest.advanceTimersByTime(TICK);
    expect(batches.length).toBeGreaterThan(0);
    close();
  });

  test("ten seconds at a rate of 200 bring about 2,000 lines", () => {
    expect.assertions(1);
    const { batches, close } = record(
      createFake(7, () => 200),
      10_000,
    );
    close();
    // One time in twenty brings ten times as many: half as many again on average
    expect(batches.reduce((sum, size) => sum + size, 0)).toBeWithin(2000, 4500);
  });

  test("a burst sends its lines at once, from the import job", () => {
    expect.assertions(2);
    const fake = createFake(7, () => 0);
    const instances = new Set<string>();
    let lines = 0;
    const close = fake.connect(
      (_level, instance) => {
        instances.add(instance);
        lines++;
      },
      () => {},
    );
    fake.burst(5000);
    expect(lines).toBe(5000);
    expect([...instances]).toEqual(["import-job"]);
    close();
  });

  test("a closed connection sends nothing, a burst included", () => {
    expect.assertions(1);
    const fake = createFake(7, () => 200);
    const { texts, close } = record(fake, 0);
    close();
    jest.advanceTimersByTime(5 * TICK);
    fake.burst(10);
    expect(texts).toHaveLength(0);
  });
});
