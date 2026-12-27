import { describe, expect, jest, test } from "bun:test";
import { fakeCatalogue, latency, LIMIT, match, type Product } from "./catalogue.ts";

/** Products with these names, numbered in order. */
const named = (...names: string[]): Product[] =>
  names.map((name, index) => ({ id: index + 1, name }));
const names = (products: readonly Product[]): string[] => products.map((product) => product.name);

/** Bun's fake timers until the end of the block (`using`). */
const fakeTimers = (): Disposable => {
  jest.useFakeTimers();
  return {
    [Symbol.dispose]: () => {
      jest.useRealTimers();
    },
  };
};

/** What `promise` has settled with so far: "pending", its names, or "!" and its error. */
const watch = (promise: Promise<readonly Product[]>): (() => string) => {
  let outcome = "pending";
  promise.then(
    (products) => {
      outcome = names(products).join(",");
    },
    (error: unknown) => {
      outcome = `!${String(error)}`;
    },
  );
  return () => outcome;
};

describe("match", () => {
  test("finds the products whose name contains the text, in any case", () => {
    expect.assertions(1);
    const found = match(named("GRAPES", "Apple", "chickpeas"), "Pe");
    expect(names(found)).toEqual(["GRAPES", "chickpeas"]);
  });

  test("lists the names that start with the text before those that contain it", () => {
    expect.assertions(1);
    const found = match(named("Grapes", "Apple", "Pineapple", "Apricot"), "ap");
    expect(names(found)).toEqual(["Apple", "Apricot", "Grapes", "Pineapple"]);
  });

  test("returns at most LIMIT products", () => {
    expect.assertions(1);
    const many = named(...Array.from({ length: LIMIT + 3 }, (_, index) => `tea ${index}`));
    expect(match(many, "tea")).toHaveLength(LIMIT);
  });

  test("finds nothing for text no name contains", () => {
    expect.assertions(1);
    expect(match(named("Apple", "Pears"), "kiwi")).toEqual([]);
  });
});

describe("latency", () => {
  test("stays between 150 and 750 ms", () => {
    expect.assertions(1);
    const letters = Array.from({ length: 26 }, (_, index) => String.fromCodePoint(97 + index));
    const queries = letters.flatMap((first) => letters.map((second) => first + second));
    expect(queries.filter((query) => latency(query) < 150 || latency(query) > 750)).toEqual([]);
  });

  test("differs between queries, so a later query can answer first", () => {
    expect.assertions(1);
    const all = ["p", "pe", "pea", "pear"].map((query) => latency(query));
    expect(new Set(all).size).toBeGreaterThan(1);
  });
});

// These tests replace the global clock.
describe.serial("fakeCatalogue", () => {
  const silent = () => () => {};

  test.each([
    ["ok", "a", false],
    ["failed", "pp", false],
    ["aborted", "a", true],
  ])("logs a request that ends %s", (outcome, query, isAborted) => {
    expect.assertions(1);
    using _ = fakeTimers();
    const lines: string[] = [];
    const controller = new AbortController();
    const search = fakeCatalogue(named("Apple"), new Set(["pp"]), (text) => (end) => {
      lines.push(`${text} ${end}`);
    });
    search(query, controller.signal).catch(() => {});
    if (isAborted) controller.abort();
    jest.advanceTimersByTime(750);
    // An abort after the answer is not another end
    controller.abort();
    expect(lines).toEqual([`${query} ${outcome}`]);
  });

  test("answers with the matching products once the query's latency has passed", async () => {
    expect.assertions(2);
    using _ = fakeTimers();
    const search = fakeCatalogue(named("Apple", "Pears"), new Set(), silent);
    const outcome = watch(search("ear", new AbortController().signal));
    jest.advanceTimersByTime(latency("ear") - 1);
    await Promise.resolve();
    expect(outcome()).toBe("pending");
    jest.advanceTimersByTime(1);
    await Promise.resolve();
    expect(outcome()).toBe("Pears");
  });

  test("fails a failing query's first search, and answers it after", async () => {
    expect.assertions(1);
    using _ = fakeTimers();
    const search = fakeCatalogue(named("Apple"), new Set(["pp"]), silent);
    const outcomes = ["pp", "pp", "ap"].map((query) =>
      watch(search(query, new AbortController().signal)),
    );
    jest.advanceTimersByTime(750);
    await Promise.resolve();
    expect(outcomes.map((outcome) => outcome())).toEqual([
      "!Error: service unavailable",
      "Apple",
      "Apple",
    ]);
  });

  test("an abort rejects at once with the signal's reason", async () => {
    expect.assertions(1);
    using _ = fakeTimers();
    const controller = new AbortController();
    const outcome = watch(fakeCatalogue(named("Apple"), new Set(), silent)("a", controller.signal));
    controller.abort(new Error("gone"));
    await Promise.resolve();
    expect(outcome()).toBe("!Error: gone");
  });
});
