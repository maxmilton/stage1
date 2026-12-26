// The simulated other buyers: what the page relies on from its fake feed.
import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { otherBuyers } from "./buyers.ts";
import type { Feed } from "./hall.ts";

// Rows A and B of four seats
const buyers = (seed: number): Feed => otherBuyers(100, seed, "AB", 4);

/** The ids of the seats `feed` sells in `count` intervals of 100 ms, connected throughout. */
const sales = (feed: Feed, count: number): string[] => {
  const sold: string[] = [];
  const close = feed((ids) => {
    sold.push(...ids);
  });
  jest.advanceTimersByTime(100 * count);
  close();
  return sold;
};

describe.serial("otherBuyers", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test("sells one of the hall's seats each interval while connected", () => {
    expect.assertions(2);
    const sold = sales(buyers(1), 3);
    expect(sold).toHaveLength(3);
    expect(sold.every((id) => /^[AB][1-4]$/u.test(id))).toBe(true);
  });

  test("sells nothing once disconnected", () => {
    expect.assertions(1);
    const sold: string[] = [];
    buyers(1)((ids) => {
      sold.push(...ids);
    })();
    jest.advanceTimersByTime(1000);
    expect(sold).toEqual([]);
  });

  test("the same seed sells the same seats", () => {
    expect.assertions(1);
    expect(sales(buyers(7), 5)).toEqual(sales(buyers(7), 5));
  });

  test("a reconnection goes on with the sequence", () => {
    expect.assertions(1);
    const feed = buyers(7);
    const resumed = [...sales(feed, 2), ...sales(feed, 3)];
    expect(resumed).toEqual(sales(buyers(7), 5));
  });
});
