import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { dispose, sub } from "stage1";
import { LISTINGS, simulatedFeed } from "./feed.ts";
import { createMarket, dayChange, HISTORY, money, trend } from "./market.ts";

const INTERVAL = 500;

// The feed's clock is the global one: Bun's fake timers drive it
beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

const open = () => createMarket(LISTINGS, simulatedFeed(LISTINGS, 1, INTERVAL));

/** The prices a connection of a feed made with `seed` sends for ALDR in five intervals. */
const sentBy = (seed: number): number[] => {
  const sent: number[] = [];
  const feed = simulatedFeed(LISTINGS, seed, INTERVAL)();
  feed.subscribe("ALDR", (price) => {
    sent.push(price);
  });
  jest.advanceTimersByTime(5 * INTERVAL);
  feed.close();
  return sent;
};

describe.serial("Market", () => {
  test("a quote reacquired on the last release keeps receiving prices", () => {
    expect.assertions(1);
    const market = open();
    const [quote] = market.quotes;
    const release = quote.watch();
    let renewed!: () => void;
    const observer = sub(market.streaming, (count) => {
      if (count === 0) renewed = quote.watch();
    });
    release();
    dispose(observer);
    const before = quote.ticks.v;
    jest.advanceTimersByTime(INTERVAL);
    renewed();
    expect(quote.ticks.v).toBe(before + 1);
  });

  test("watching a first quote connects the feed", () => {
    expect.assertions(2);
    const market = open();
    const release = market.quotes[0].watch();
    expect(market.connected.v).toBe(true);
    expect(market.connections.v).toBe(1);
    release();
  });

  test("quotes watched together share one connection", () => {
    expect.assertions(2);
    const connect = simulatedFeed(LISTINGS, 1, INTERVAL);
    let opened = 0;
    const market = createMarket(LISTINGS, () => {
      opened++;
      return connect();
    });
    const releaseA = market.quotes[0].watch();
    const releaseB = market.quotes[1].watch();
    expect(opened).toBe(1);
    expect(market.streaming.v).toBe(2);
    releaseA();
    releaseB();
  });

  test("a quote watched twice is streamed once", () => {
    expect.assertions(1);
    const market = open();
    const [quote] = market.quotes;
    const releaseA = quote.watch();
    const releaseB = quote.watch();
    expect(market.streaming.v).toBe(1);
    releaseA();
    releaseB();
  });

  test("the feed disconnects after the last release, not before", () => {
    expect.assertions(2);
    const market = open();
    const releaseA = market.quotes[0].watch();
    const releaseB = market.quotes[0].watch();
    releaseA();
    expect(market.connected.v).toBe(true);
    releaseB();
    expect(market.connected.v).toBe(false);
  });

  test("watching after the last release opens a new connection", () => {
    expect.assertions(2);
    const market = open();
    market.quotes[0].watch()();
    const release = market.quotes[1].watch();
    expect(market.connected.v).toBe(true);
    expect(market.connections.v).toBe(2);
    release();
  });

  test("a watched quote takes each price the feed sends", () => {
    expect.assertions(2);
    const market = open();
    const [quote] = market.quotes;
    const release = quote.watch();
    const before = quote.ticks.v;
    jest.advanceTimersByTime(3 * INTERVAL);
    expect(quote.ticks.v).toBe(before + 3);
    expect(quote.price.v).toBe(quote.history.at(-1)!);
    release();
  });

  test("each tick shows the price at the end of the history", () => {
    expect.assertions(1);
    const [quote] = open().quotes;
    const release = quote.watch();
    const prices: number[] = [];
    const before = quote.ticks.v;
    const observer = sub(quote.ticks, (ticks) => {
      if (ticks > before) prices.push(quote.price.v);
    });
    jest.advanceTimersByTime(3 * INTERVAL);
    dispose(observer);
    expect(prices).toStrictEqual(quote.history.slice(-3));
    release();
  });

  test("a quote no one watches keeps its last price", () => {
    expect.assertions(2);
    const market = open();
    const [watched, other] = market.quotes;
    const releaseOther = other.watch(); // keeps the feed ticking
    const release = watched.watch();
    jest.advanceTimersByTime(INTERVAL);
    release();
    const last = watched.price.v;
    const ticks = watched.ticks.v;
    jest.advanceTimersByTime(3 * INTERVAL);
    expect(watched.price.v).toBe(last);
    expect(watched.ticks.v).toBe(ticks);
    releaseOther();
  });

  test("the history keeps the last prices, oldest first", () => {
    expect.assertions(1);
    const market = open();
    const [quote] = market.quotes;
    const release = quote.watch();
    const prices: number[] = [];
    for (let tick = 0; tick < HISTORY + 5; tick++) {
      jest.advanceTimersByTime(INTERVAL);
      prices.push(quote.price.v);
    }
    expect(quote.history).toEqual(prices.slice(-HISTORY));
    release();
  });

  test("the last release empties the history and keeps the price", () => {
    expect.assertions(2);
    const market = open();
    const [quote] = market.quotes;
    const release = quote.watch();
    jest.advanceTimersByTime(2 * INTERVAL);
    const last = quote.price.v;
    release();
    expect(quote.history).toHaveLength(0);
    expect(quote.price.v).toBe(last);
  });

  test("a quote shows its previous close before any price", () => {
    expect.assertions(1);
    const market = open();
    expect(market.quotes[0].price.v).toBe(LISTINGS[0].close);
  });
});

describe.serial("simulatedFeed", () => {
  test("the same seed sends the same prices", () => {
    expect.assertions(1);
    expect(sentBy(7)).toEqual(sentBy(7));
  });

  test("a closed connection sends nothing", () => {
    expect.assertions(1);
    const sent: number[] = [];
    const feed = simulatedFeed(LISTINGS, 7, INTERVAL)();
    feed.subscribe("ALDR", (price) => {
      sent.push(price);
    });
    const before = sent.length;
    feed.close();
    jest.advanceTimersByTime(5 * INTERVAL);
    expect(sent).toHaveLength(before);
  });

  test("a new subscriber hears the last 60 prices at once, oldest first, then each new one", () => {
    expect.assertions(2);
    const connect = simulatedFeed(LISTINGS, 7, INTERVAL);
    const first: number[] = [];
    const later: number[] = [];
    const original = connect();
    original.subscribe("ALDR", (price) => {
      first.push(price);
    });
    jest.advanceTimersByTime(2 * INTERVAL);
    original.close();
    const feed = connect();
    feed.subscribe("ALDR", (price) => {
      later.push(price);
    });
    expect(later).toEqual(first.slice(2));
    expect(later).toHaveLength(60);
    feed.close();
  });
});

describe.serial("format", () => {
  test("money shows cents as dollars", () => {
    expect.assertions(1);
    expect(money(1_234_567)).toBe("$12,345.67");
  });

  test.each([
    [9900, "down"],
    [10_000, ""],
    [10_100, "up"],
  ] as const)("trend of %p against a close of 10000 is %p", (price, expected) => {
    expect.assertions(1);
    expect(trend(price, 10_000)).toBe(expected);
  });

  test("dayChange signs the change from the close", () => {
    expect.assertions(3);
    expect(dayChange(10_125, 10_000)).toBe("+1.25%");
    expect(dayChange(9875, 10_000)).toBe("-1.25%");
    expect(dayChange(10_000, 10_000)).toBe("0.00%");
  });
});
