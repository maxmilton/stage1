// One suite runs every stopwatch through the `Stopwatch` interface, with a ticker the test advances
// by hand in place of the clock. Then what each shape adds, and what no shape changes.

import { describe, expect, test } from "bun:test";
import { batch, computed, dispose, effect, get, scope, set, signal, sub } from "stage1";
import * as accessor from "./accessor.ts";
import * as callable from "./callable.ts";
import * as plain from "./plain.ts";
import type { Stopwatch, Ticker } from "./stopwatch.ts";
import * as store from "./store.ts";
import * as tuple from "./tuple.ts";
import * as value from "./value.ts";

type Create = (every: Ticker) => Stopwatch;

const SHAPES: readonly (readonly [string, Create])[] = [
  ["plain", plain.createStopwatch],
  ["callable", callable.createStopwatch],
  ["value", value.createStopwatch],
  ["tuple", tuple.createStopwatch],
  ["accessor", accessor.createStopwatch],
  ["store", store.createStopwatch],
];

/**
 * A stopwatch whose time passes only by `tick(ms)`, unmounted at the end of the block (`using`).
 * A Ticker promises nothing of a second stop, so the unmount fails if a ticker was stopped twice
 * (an owner's disposal reports a cleanup's throw instead of passing it on).
 */
const started = (create: Create) => {
  const adds = new Set<(ms: number) => void>();
  let stoppedTwice = false;
  let watch!: Stopwatch;
  const root = scope(() => {
    watch = create((add) => {
      adds.add(add);
      return () => {
        if (!adds.delete(add)) stoppedTwice = true;
      };
    });
  });
  return {
    watch,
    tick: (ms: number): void => {
      for (const add of adds) add(ms);
    },
    /** How many tickers run. */
    ticking: () => adds.size,
    [Symbol.dispose]: () => {
      dispose(root);
      if (stoppedTwice) throw new Error("a ticker was stopped twice");
    },
  };
};

const stopwatchSuite = (create: Create): void => {
  test("starts stopped at 0, without laps", () => {
    expect.assertions(1);
    using clock = started(create);
    const { watch } = clock;
    expect([watch.running(), watch.elapsed(), watch.laps(), watch.best()]).toStrictEqual([
      false,
      0,
      [],
      undefined,
    ]);
  });

  test("counts only while it runs", () => {
    expect.assertions(1);
    using clock = started(create);
    clock.tick(500);
    clock.watch.toggle();
    clock.tick(300);
    clock.tick(200);
    clock.watch.toggle();
    clock.tick(500);
    expect(clock.watch.elapsed()).toBe(500);
  });

  test("started again, counts on from the time it kept", () => {
    expect.assertions(1);
    using clock = started(create);
    clock.watch.toggle();
    clock.tick(300);
    clock.watch.toggle();
    clock.watch.toggle();
    clock.tick(200);
    expect(clock.watch.elapsed()).toBe(500);
  });

  test("runs one ticker while it runs, and none once stopped", () => {
    expect.assertions(2);
    using clock = started(create);
    clock.watch.toggle();
    expect(clock.ticking()).toBe(1);
    clock.watch.toggle();
    expect(clock.ticking()).toBe(0);
  });

  test("a lap records its own time, numbered from 1", () => {
    expect.assertions(1);
    using clock = started(create);
    clock.watch.toggle();
    clock.tick(300);
    clock.watch.lap();
    clock.tick(200);
    clock.watch.lap();
    expect(clock.watch.laps()).toStrictEqual([
      { id: 1, ms: 300 },
      { id: 2, ms: 200 },
    ]);
  });

  test("the best lap is the shortest", () => {
    expect.assertions(1);
    using clock = started(create);
    clock.watch.toggle();
    for (const ms of [300, 200, 400]) {
      clock.tick(ms);
      clock.watch.lap();
    }
    expect(clock.watch.best()).toBe(200);
  });

  test("a lap while stopped records nothing", () => {
    expect.assertions(1);
    using clock = started(create);
    clock.watch.toggle();
    clock.tick(300);
    clock.watch.toggle();
    clock.watch.lap();
    expect(clock.watch.laps()).toStrictEqual([]);
  });

  test("reset stops it and clears the time, the laps, and the best lap", () => {
    expect.assertions(1);
    using clock = started(create);
    const { watch } = clock;
    watch.toggle();
    clock.tick(300);
    watch.lap();
    watch.reset();
    expect([watch.running(), watch.elapsed(), watch.laps(), watch.best()]).toStrictEqual([
      false,
      0,
      [],
      undefined,
    ]);
  });

  test("reset stops the ticker", () => {
    expect.assertions(1);
    using clock = started(create);
    clock.watch.toggle();
    clock.watch.reset();
    expect(clock.ticking()).toBe(0);
  });

  test("after a reset, laps are numbered from 1 again", () => {
    expect.assertions(1);
    using clock = started(create);
    clock.watch.toggle();
    clock.watch.lap();
    clock.watch.reset();
    clock.watch.toggle();
    clock.tick(100);
    clock.watch.lap();
    expect(clock.watch.laps()).toStrictEqual([{ id: 1, ms: 100 }]);
  });

  // `add` may run inside the effect that starts the ticker: a tracked read there would restart it
  test("a ticker that adds at once is started once per start", () => {
    expect.assertions(1);
    let starts = 0;
    let latest = (_ms: number): void => {};
    let watch!: Stopwatch;
    const root = scope(() => {
      watch = create((add) => {
        starts++;
        latest = add;
        add(0);
        return () => {};
      });
    });
    watch.toggle();
    latest(100);
    latest(100);
    dispose(root);
    expect(starts).toBe(1);
  });

  test("unmounting a running stopwatch stops its ticker", () => {
    expect.assertions(1);
    const clock = started(create);
    clock.watch.toggle();
    clock[Symbol.dispose]();
    expect(clock.ticking()).toBe(0);
  });

  test("once unmounted, starting it runs no ticker", () => {
    expect.assertions(1);
    const clock = started(create);
    clock[Symbol.dispose]();
    clock.watch.toggle();
    expect(clock.ticking()).toBe(0);
  });
};

/** On stage1, a read in an effect subscribes it, whatever the shape. */
const trackedSuite = (create: Create): void => {
  test("a reader of running runs again when it starts, not at each tick", () => {
    expect.assertions(1);
    using clock = started(create);
    let runs = 0;
    const reader = effect(() => {
      clock.watch.running();
      runs++;
    });
    clock.watch.toggle();
    clock.tick(100);
    clock.tick(100);
    dispose(reader);
    expect(runs).toBe(2);
  });

  test("a reader of the best lap follows it", () => {
    expect.assertions(1);
    using clock = started(create);
    const seen: (number | undefined)[] = [];
    const reader = effect(() => {
      seen.push(clock.watch.best());
    });
    clock.watch.toggle();
    clock.tick(300);
    clock.watch.lap();
    clock.tick(200);
    clock.watch.lap();
    dispose(reader);
    expect(seen).toStrictEqual([undefined, 300, 200]);
  });

  test("a reset is one change: a reader of everything it clears runs once", () => {
    expect.assertions(1);
    using clock = started(create);
    const { watch } = clock;
    watch.toggle();
    clock.tick(100);
    watch.lap();
    const seen: unknown[] = [];
    const reader = effect(() => {
      seen.push([watch.running(), watch.elapsed(), watch.laps().length, watch.best()]);
    });
    watch.reset();
    dispose(reader);
    expect(seen).toStrictEqual([
      [true, 100, 1, 100],
      [false, 0, 0, undefined],
    ]);
  });
};

describe.each(SHAPES)("%s", (_name, create) => {
  stopwatchSuite(create);
  trackedSuite(create);
});

test("the six shapes share one graph: a reader of all six runs once for a batch of six", () => {
  expect.assertions(1);
  const seen: number[] = [];
  const root = scope(() => {
    const watches = SHAPES.map(([, create]) => create(() => () => {}));
    const running = computed(() => watches.filter((watch) => watch.running()).length);
    effect(() => {
      seen.push(get(running));
    });
    batch(() => {
      for (const watch of watches) watch.toggle();
    });
  });
  dispose(root);
  expect(seen).toStrictEqual([0, 6]);
});

describe("what a shape adds", () => {
  test("callable: s(undefined) writes undefined", () => {
    expect.assertions(1);
    const name = callable.signal<string | undefined>("Ada");
    name(undefined);
    expect(name()).toBeUndefined();
  });

  test("callable: an effect's stop disposes it", () => {
    expect.assertions(1);
    const count = callable.signal(0);
    const seen: number[] = [];
    const stop = callable.effect(() => {
      seen.push(count());
    });
    stop();
    count(1);
    expect(seen).toStrictEqual([0]);
  });

  test("callable: the stopwatch's reads take no write", () => {
    expect.assertions(1);
    using clock = started(callable.createStopwatch);
    (clock.watch.running as (running: boolean) => void)(true);
    expect(clock.watch.running()).toBe(false);
  });

  test("value: a signal is stage1's own, with nothing added to it", () => {
    expect.assertions(3);
    const count = value.signal(1);
    const seen: number[] = [];
    const subscription = sub(count, (now) => {
      seen.push(now);
    });
    count.value = 2;
    dispose(subscription);
    expect(get(count)).toBe(2);
    expect(seen).toStrictEqual([1, 2]);
    expect(Object.hasOwn(count, "value")).toBe(false);
  });

  test("value: a computed's value is its outcome", () => {
    expect.assertions(1);
    const count = value.signal(2);
    const double = value.computed(() => count.value * 2);
    count.value = 3;
    expect(double.value).toBe(6);
  });

  test("tuple: a setter takes a value or an updater, and returns the value", () => {
    expect.assertions(1);
    const [count, setCount] = tuple.createSignal(1);
    expect([setCount(2), setCount((previous) => previous + 1), count()]).toStrictEqual([2, 3, 3]);
  });

  test("tuple: a function is stored through an updater", () => {
    expect.assertions(1);
    const [greet, setGreet] = tuple.createSignal<() => string>(() => "old");
    setGreet(() => () => "new");
    expect(greet()()).toBe("new");
  });

  test("tuple: an effect gets what it returned last, after its cleanups ran", () => {
    expect.assertions(1);
    const log: unknown[] = [];
    const [count, setCount] = tuple.createSignal(1);
    const root = scope(() => {
      tuple.createEffect<number>((previous) => {
        const now = count();
        log.push([previous, now]);
        tuple.onCleanup(() => {
          log.push(`cleanup ${now}`);
        });
        return now;
      });
    });
    setCount(2);
    dispose(root);
    expect(log).toStrictEqual([[undefined, 1], "cleanup 1", [1, 2], "cleanup 2"]);
  });
});

describe("store", () => {
  interface Bear {
    readonly name: string;
    readonly age: number;
  }
  const bear = () => store.createStore<Bear>(() => ({ name: "Bruin", age: 1 }));

  test("the state cannot be read or updated before init returns", () => {
    expect.assertions(2);
    expect(() => store.createStore<Bear>((_, getState) => getState())).toThrow(
      "The store is still initializing",
    );
    expect(() =>
      store.createStore<Bear>((setState) => {
        setState((state) => state);
        return { name: "Bruin", age: 1 };
      }),
    ).toThrow("The store is still initializing");
  });

  test("an allocating selector runs once on subscription without notifying", () => {
    expect.assertions(2);
    const bears = bear();
    let selections = 0;
    const seen: number[][] = [];
    const unsubscribe = bears.subscribe(
      (state) => {
        selections++;
        return [state.age];
      },
      (age, previous) => {
        seen.push([...previous, ...age]);
      },
    );
    bears.setState({ age: 2 });
    unsubscribe();
    expect(selections).toBe(2);
    expect(seen).toStrictEqual([[1, 2]]);
  });

  test("the initial selection does not subscribe the enclosing effect", () => {
    expect.assertions(1);
    const bears = bear();
    const extra = signal(0);
    let runs = 0;
    const reader = effect(() => {
      runs++;
      bears.subscribe(
        (state) => state.age + get(extra),
        () => {},
      );
    });
    set(extra, 1);
    dispose(reader);
    expect(runs).toBe(1);
  });

  test("setState merges a part into the state", () => {
    expect.assertions(1);
    const bears = bear();
    bears.setState({ age: 2 });
    expect(bears.getState()).toStrictEqual({ name: "Bruin", age: 2 });
  });

  test("setState takes a function of the state", () => {
    expect.assertions(1);
    const bears = bear();
    bears.setState((state) => ({ age: state.age + 1 }));
    expect(bears.getState()).toStrictEqual({ name: "Bruin", age: 2 });
  });

  test("a listener gets its slice and the one before, only when the slice changed", () => {
    expect.assertions(1);
    const bears = bear();
    const seen: unknown[] = [];
    const unsubscribe = bears.subscribe(
      (state) => state.age,
      (age, previous) => {
        seen.push([age, previous]);
      },
    );
    bears.setState({ name: "Bramble" });
    bears.setState({ age: 1 });
    bears.setState({ age: 2 });
    unsubscribe();
    expect(seen).toStrictEqual([[2, 1]]);
  });

  test("an updater that returns the state calls no listener", () => {
    expect.assertions(1);
    const bears = bear();
    let calls = 0;
    const unsubscribe = bears.subscribe(
      (state) => state,
      () => {
        calls++;
      },
    );
    bears.setState((state) => state);
    unsubscribe();
    expect(calls).toBe(0);
  });

  test("unsubscribe stops a listener", () => {
    expect.assertions(1);
    const bears = bear();
    let calls = 0;
    const unsubscribe = bears.subscribe(
      (state) => state.age,
      () => {
        calls++;
      },
    );
    unsubscribe();
    bears.setState({ age: 2 });
    expect(calls).toBe(0);
  });
});

// The libraries the shapes come from answer some of these differently
describe("what no shape changes", () => {
  test("values compare with ===: an object changed in place and written back is no change", () => {
    expect.assertions(1);
    const point = callable.signal({ left: 1 });
    let runs = 0;
    const stop = callable.effect(() => {
      point();
      runs++;
    });
    point().left = 2;
    point(point());
    stop();
    expect(runs).toBe(1);
  });

  test("a write runs its readers before it returns", () => {
    expect.assertions(1);
    const [count, setCount] = tuple.createSignal(0);
    let seen = -1;
    const root = scope(() => {
      tuple.createEffect(() => {
        seen = count();
      });
    });
    setCount(1);
    const now = seen;
    dispose(root);
    expect(now).toBe(1);
  });

  test("an effect's own write does not run it again", () => {
    expect.assertions(1);
    const count = value.signal(0);
    const handle = effect(() => {
      if (count.value < 5) count.value++;
    });
    dispose(handle);
    expect(count.value).toBe(1);
  });

  test("an effect made in another goes before the outer one runs again", () => {
    expect.assertions(1);
    const outer = value.signal(0);
    const inner = value.signal(0);
    let seen: number[][] = [];
    const handle = effect(() => {
      const round = outer.value;
      effect(() => {
        seen.push([round, inner.value]);
      });
    });
    outer.value = 1;
    seen = [];
    inner.value = 1;
    dispose(handle);
    expect(seen).toStrictEqual([[1, 1]]);
  });
});
