// The stock room without the DOM: what a receipt publishes and refuses, and what a check writes
// (nothing). Green tea's shelf holds 24 (10 on it, 12 due); honey's holds 12 (4 on it, 12 due).

import { describe, expect, test } from "bun:test";
import { computed, dispose, effect, get } from "stage1";
import { type Line, StockRoom, type Verdict } from "./stock.ts";

const open = (): StockRoom =>
  new StockRoom([
    { code: "GT-250", name: "Green tea", shelf: 24, stock: 10, due: 12 },
    { code: "HN-340", name: "Honey", shelf: 12, stock: 4, due: 12 },
  ]);

/** A delivery of `quantity` of `code` per pair, its lines numbered in order. */
const delivery = (...pairs: [code: string, quantity: number][]): Line[] =>
  pairs.map(([code, quantity], index) => ({ id: index + 1, code, quantity }));

/** Each product's level, as "code: on the shelf/due". */
const levels = (room: StockRoom): string[] =>
  room.products.map(({ code, level }) => `${code}: ${level.v.stock}/${level.v.due}`);

const refusals = (verdicts: readonly Verdict[]): string[] => verdicts.map(({ refusal }) => refusal);

/** Receives a delivery of `pairs` in `room`; returns each line's refusal. */
const receive = (room: StockRoom, ...pairs: [code: string, quantity: number][]): string[] =>
  refusals(room.receive(delivery(...pairs)));

/** Checks a delivery of `pairs` in `room`; returns each line's refusal. */
const check = (room: StockRoom, ...pairs: [code: string, quantity: number][]): string[] =>
  refusals(room.check(delivery(...pairs)));

describe("StockRoom: a receipt", () => {
  test("puts a line on its shelf and takes it off what is due", () => {
    expect.assertions(1);
    const room = open();
    room.receive(delivery(["GT-250", 6]));
    expect(levels(room)).toEqual(["GT-250: 16/6", "HN-340: 4/12"]);
  });

  test("judges a second line of a product on the shelf the first one filled", () => {
    expect.assertions(1);
    const room = open();
    // The first leaves space for 3; the committed shelf has space for 8
    expect(receive(room, ["HN-340", 5], ["HN-340", 5])).toEqual([
      "",
      "2 more than the shelf holds",
    ]);
  });

  test("judges a second line of a product on what the first one left due", () => {
    expect.assertions(1);
    const room = open();
    expect(receive(room, ["GT-250", 8], ["GT-250", 6])).toEqual(["", "2 more than ordered"]);
  });

  test("a line the shelf refuses leaves what is due as it was", () => {
    expect.assertions(1);
    const room = open();
    // Due 12, so ordered: taken off what is due, then refused by the shelf (space for 8)
    room.receive(delivery(["HN-340", 9]));
    expect(levels(room)).toEqual(["GT-250: 10/12", "HN-340: 4/12"]);
  });

  test("a refused line leaves the lines before and after it received", () => {
    expect.assertions(1);
    const room = open();
    room.receive(delivery(["GT-250", 2], ["HN-340", 9], ["GT-250", 3]));
    expect(levels(room)).toEqual(["GT-250: 15/7", "HN-340: 4/12"]);
  });

  test.each([
    ["CF-1000", 1, "not stocked here"],
    ["GT-250", 13, "1 more than ordered"],
    ["GT-250", Number.NaN, "no quantity"],
    ["GT-250", 0, "no quantity"],
    ["GT-250", -1, "no quantity"],
    ["GT-250", 1.5, "no quantity"],
  ])("refuses %p × %p: %s", (code, quantity, refusal) => {
    expect.assertions(1);
    const room = open();
    expect(receive(room, [code, quantity])).toEqual([refusal]);
  });

  test("receives exactly what is due", () => {
    expect.assertions(1);
    const room = open();
    room.receive(delivery(["GT-250", 12]));
    expect(levels(room)).toEqual(["GT-250: 22/0", "HN-340: 4/12"]);
  });

  test("a refused quantity leaves every level as it was", () => {
    expect.assertions(1);
    const room = open();
    room.receive(delivery(["GT-250", Number.NaN]));
    expect(levels(room)).toEqual(["GT-250: 10/12", "HN-340: 4/12"]);
  });

  test("is published at once: a reader of both levels sees none between", () => {
    expect.assertions(1);
    const room = open();
    const [tea, honey] = room.products;
    const seen: string[] = [];
    const reader = effect(() => {
      seen.push(`${get(tea.level).stock} and ${get(honey.level).stock}`);
    });
    room.receive(delivery(["GT-250", 2], ["HN-340", 2], ["GT-250", 1]));
    dispose(reader);
    expect(seen).toEqual(["10 and 4", "13 and 6"]);
  });
});

describe("StockRoom: a check", () => {
  test("writes nothing", () => {
    expect.assertions(1);
    const room = open();
    check(room, ["GT-250", 6], ["HN-340", 9]);
    expect(levels(room)).toEqual(["GT-250: 10/12", "HN-340: 4/12"]);
  });

  test("judges each line as a receipt would, on what the lines before it staged", () => {
    expect.assertions(1);
    const room = open();
    expect(check(room, ["HN-340", 5], ["HN-340", 4], ["HN-340", 3], ["CF-1000", 1])).toEqual([
      "",
      "1 more than the shelf holds",
      "",
      "not stocked here",
    ]);
  });

  test("in a computed, follows a level that another receipt changed", () => {
    expect.assertions(1);
    const room = open();
    const lines = delivery(["GT-250", 8]);
    const preview = computed(() => refusals(room.check(lines)));
    const seen: string[][] = [];
    const reader = effect(() => {
      seen.push(get(preview));
    });
    room.receive(delivery(["GT-250", 10]));
    dispose(reader);
    expect(seen).toEqual([[""], ["6 more than ordered"]]);
  });
});
