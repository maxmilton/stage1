import { describe, expect, test } from "bun:test";
import { clampPage, pageCount, parseRoute } from "./route.ts";

describe("parseRoute", () => {
  test("an empty hash is the first page of the top stories", () => {
    expect.assertions(1);
    expect(parseRoute("")).toEqual({ kind: "feed", feed: "top", page: 1 });
  });

  test("a bare slash is the first page of the top stories", () => {
    expect.assertions(1);
    expect(parseRoute("#/")).toEqual({ kind: "feed", feed: "top", page: 1 });
  });

  test("a feed without a page is its first page", () => {
    expect.assertions(1);
    expect(parseRoute("#/ask")).toEqual({ kind: "feed", feed: "ask", page: 1 });
  });

  test("a feed with a page is that page", () => {
    expect.assertions(1);
    expect(parseRoute("#/new/3")).toEqual({ kind: "feed", feed: "new", page: 3 });
  });

  test("page 0 is the first page", () => {
    expect.assertions(1);
    expect(parseRoute("#/show/0")).toEqual({ kind: "feed", feed: "show", page: 1 });
  });

  test("an item is its id", () => {
    expect.assertions(1);
    expect(parseRoute("#/item/8863")).toEqual({ kind: "item", id: 8863 });
  });

  test("a user without a page is the first page of their stories", () => {
    expect.assertions(1);
    expect(parseRoute("#/user/pg")).toEqual({ kind: "user", name: "pg", page: 1 });
  });

  test("a user with a page is that page of their stories", () => {
    expect.assertions(1);
    expect(parseRoute("#/user/dang/2")).toEqual({ kind: "user", name: "dang", page: 2 });
  });

  test.each(["#/jobs", "#/item/abc", "#/item/1/2", "#/user", "#/top/2/3", "#top/x"])(
    "%p names no page",
    (hash) => {
      expect.assertions(1);
      expect(parseRoute(hash)).toEqual({ kind: "missing" });
    },
  );
});

describe("pageCount", () => {
  test("no stories fill one page", () => {
    expect.assertions(1);
    expect(pageCount(0)).toBe(1);
  });

  test("a full page is one page", () => {
    expect.assertions(1);
    expect(pageCount(30)).toBe(1);
  });

  test("one story more starts another page", () => {
    expect.assertions(1);
    expect(pageCount(31)).toBe(2);
  });
});

describe("clampPage", () => {
  test("a page within the stories is shown as asked", () => {
    expect.assertions(1);
    expect(clampPage(2, 65)).toBe(2);
  });

  test("a page past the end shows the last page", () => {
    expect.assertions(1);
    expect(clampPage(9, 65)).toBe(3);
  });

  test("any page of no stories shows the first", () => {
    expect.assertions(1);
    expect(clampPage(4, 0)).toBe(1);
  });
});
