import { beforeAll, describe, expect, test } from "bun:test";
import { dispose, get, set, type Signal, signal } from "stage1";
import { after, Caught, loader, poison, report } from "../../test/fixtures/async.ts";
import { type Hit, Search } from "./async-search.ts";

let result: Promise<string>;
beforeAll(() => {
  result = report("search");
});

describe("examples/async-search/async-search.ts: Search", () => {
  /** A Search for `text` in a new parent; disposed at the end of the block (`using`). */
  const panel = (
    text: string,
    search: (query: string, signal: AbortSignal) => Promise<readonly Hit[]>,
  ): {
    query: Signal<string>;
    refresh: () => void;
    /** The titles of the rows shown. */
    hits: () => string[];
    status: () => string | undefined;
    loading: () => boolean;
  } & Disposable => {
    const parent = document.createElement("div");
    const query = signal(text);
    const s = Search(parent, query, search);
    return {
      query,
      refresh: s.refresh,
      hits: () => Array.from(parent.querySelectorAll("li"), (li) => li.textContent),
      status: () => parent.querySelector("p")?.textContent,
      loading: () => parent.classList.contains("loading"),
      [Symbol.dispose]: () => {
        dispose(s.scope);
      },
    };
  };

  test("shows the hits when the search resolves", async () => {
    expect.assertions(1);
    const l = loader<string, readonly Hit[]>();
    using p = panel("a", l.load);
    await l.calls[0].resolve([
      { id: 1, title: "one" },
      { id: 2, title: "two" },
    ]);
    expect(p.hits()).toEqual(["one", "two"]);
  });

  test("a hit the next search returns again with a new title shows the new title", async () => {
    expect.assertions(1);
    const l = loader<string, readonly Hit[]>();
    using p = panel("a", l.load);
    await l.calls[0].resolve([{ id: 1, title: "one" }]);
    set(p.query, "ab");
    await l.calls[1].resolve([{ id: 1, title: "uno" }]);
    expect(p.hits()).toEqual(["uno"]);
  });

  test("a search in flight sets the loading class", () => {
    expect.assertions(1);
    const l = loader<string, readonly Hit[]>();
    using p = panel("a", l.load);
    expect(p.loading()).toBe(true);
  });

  test("the loading class goes when the hits land", async () => {
    expect.assertions(1);
    const l = loader<string, readonly Hit[]>();
    using p = panel("a", l.load);
    await l.calls[0].resolve([{ id: 1, title: "one" }]);
    expect(p.loading()).toBe(false);
  });

  test("a new query keeps the previous hits until its own land", async () => {
    expect.assertions(1);
    const l = loader<string, readonly Hit[]>();
    using p = panel("a", l.load);
    await l.calls[0].resolve([{ id: 1, title: "one" }]);
    set(p.query, "ab");
    expect(p.hits()).toEqual(["one"]);
  });

  test("the latest search wins when an older one resolves after it", async () => {
    expect.assertions(1);
    const l = loader<string, readonly Hit[]>(false);
    using p = panel("a", l.load);
    set(p.query, "ab");
    await l.calls[1].resolve([{ id: 2, title: "two" }]);
    await l.calls[0].resolve([{ id: 1, title: "one" }]);
    expect(p.hits()).toEqual(["two"]);
  });

  test("a superseded search is aborted", () => {
    expect.assertions(1);
    const l = loader<string, readonly Hit[]>();
    using p = panel("a", l.load);
    set(p.query, "ab");
    expect(l.calls.map((c) => c.signal?.aborted)).toEqual([true, false]);
  });

  test("a superseded search's AbortError is not shown", async () => {
    expect.assertions(1);
    const l = loader<string, readonly Hit[]>(false);
    using p = panel("a", l.load);
    set(p.query, "ab");
    await l.calls[0].reject(new DOMException("aborted", "AbortError"));
    expect(p.status()).toBe("");
  });

  test("a settled search is not aborted by the next query", async () => {
    expect.assertions(1);
    const l = loader<string, readonly Hit[]>();
    using p = panel("a", l.load);
    await l.calls[0].resolve([{ id: 1, title: "one" }]);
    set(p.query, "ab");
    expect(l.calls[0].signal?.aborted).toBe(false);
  });

  test("disposal aborts the search in flight", () => {
    expect.assertions(1);
    const l = loader<string, readonly Hit[]>();
    const p = panel("a", l.load);
    p[Symbol.dispose]();
    expect(l.calls[0].signal?.aborted).toBe(true);
  });

  test("a failed search shows the error", async () => {
    expect.assertions(1);
    const l = loader<string, readonly Hit[]>();
    using p = panel("a", l.load);
    await l.calls[0].reject(new Error("x"));
    expect(p.status()).toBe("error: Error: x");
  });

  test("a failed search keeps the previous hits", async () => {
    expect.assertions(1);
    const l = loader<string, readonly Hit[]>();
    using p = panel("a", l.load);
    await l.calls[0].resolve([{ id: 1, title: "one" }]);
    set(p.query, "ab");
    await l.calls[1].reject(new Error("x"));
    expect(p.hits()).toEqual(["one"]);
  });

  test("clearing the query clears the hits at once", async () => {
    expect.assertions(1);
    const l = loader<string, readonly Hit[]>();
    using p = panel("a", l.load);
    await l.calls[0].resolve([{ id: 1, title: "one" }]);
    set(p.query, "");
    expect(p.hits()).toEqual([]);
  });

  test("a search in flight when the query is cleared never shows its hits", async () => {
    expect.assertions(1);
    const l = loader<string, readonly Hit[]>(false);
    using p = panel("a", l.load);
    set(p.query, "");
    await l.calls[0].resolve([{ id: 1, title: "one" }]);
    expect(p.hits()).toEqual([]);
  });

  test("refresh searches the same query again", () => {
    expect.assertions(1);
    const l = loader<string, readonly Hit[]>();
    using p = panel("a", l.load);
    p.refresh();
    expect(l.calls.map((c) => c.arg)).toEqual(["a", "a"]);
  });

  test("a signal search reads does not run it again", () => {
    expect.assertions(1);
    const l = loader<string, readonly Hit[]>();
    const limit = signal(10);
    using _ = panel("a", (text, abort) => {
      get(limit);
      return l.load(text, abort);
    });
    set(limit, 20);
    expect(l.calls).toHaveLength(1);
  });

  test("a synchronous throw from search shows the error", () => {
    expect.assertions(1);
    using p = panel("", () => {
      throw new Error("bad");
    });
    set(p.query, "a");
    expect(p.status()).toBe("error: Error: bad");
  });

  test("an error a row throws while hits land is not shown as the search's", async () => {
    expect.assertions(1);
    const hits = Caught.resolve<readonly Hit[]>([poison]);
    using p = panel("a", () => hits);
    await after(hits);
    expect(p.status()).toBe("");
  });

  test("an error a row throws while hits land is reported as an unhandled rejection", () => {
    expect.assertions(1);
    expect(result).resolves.toBe("Error: reader");
  });
});
