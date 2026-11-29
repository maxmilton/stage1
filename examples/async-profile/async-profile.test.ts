import { describe, expect, test } from "bun:test";
import { dispose, get, set, type Signal, signal } from "stage1";
import { loader } from "../../test/fixtures/async.ts";
import { Profile as KeyedProfile, type User } from "./async-profile.ts";

describe("examples/async-profile/async-profile.ts: Profile", () => {
  /** A Profile for `id` 1 in a new parent; disposed at the end of the block (`using`). */
  const card = (
    load: (id: number, signal: AbortSignal) => Promise<User>,
  ): {
    id: Signal<number>;
    refresh: () => void;
    text: () => string | undefined;
    loading: () => boolean | undefined;
  } & Disposable => {
    const parent = document.createElement("div");
    const id = signal(1);
    const c = KeyedProfile(parent, id, load);
    return {
      id,
      refresh: c.refresh,
      text: () => parent.firstElementChild?.textContent,
      loading: () => parent.firstElementChild?.classList.contains("loading"),
      [Symbol.dispose]: () => {
        dispose(c.scope);
      },
    };
  };

  test("shows … while the first load is pending", () => {
    expect.assertions(1);
    const l = loader<number, User>();
    using c = card(l.load);
    expect(c.text()).toBe("…");
  });

  test("a load in flight sets the loading class", () => {
    expect.assertions(1);
    const l = loader<number, User>();
    using c = card(l.load);
    expect(c.loading()).toBe(true);
  });

  test("shows the user's name when the load resolves", async () => {
    expect.assertions(1);
    const l = loader<number, User>();
    using c = card(l.load);
    await l.calls[0].resolve({ name: "Ada" });
    expect(c.text()).toBe("Ada");
  });

  test("the loading class goes when the load resolves", async () => {
    expect.assertions(1);
    const l = loader<number, User>();
    using c = card(l.load);
    await l.calls[0].resolve({ name: "Ada" });
    expect(c.loading()).toBe(false);
  });

  test("the loading class goes when the load rejects", async () => {
    expect.assertions(1);
    const l = loader<number, User>();
    using c = card(l.load);
    await l.calls[0].reject(new Error("x"));
    expect(c.loading()).toBe(false);
  });

  test("a new id keeps the last name while its load is pending", async () => {
    expect.assertions(1);
    const l = loader<number, User>();
    using c = card(l.load);
    await l.calls[0].resolve({ name: "Ada" });
    set(c.id, 2);
    expect(c.text()).toBe("Ada");
  });

  test("loads the new id", () => {
    expect.assertions(1);
    const l = loader<number, User>();
    using c = card(l.load);
    set(c.id, 2);
    expect(l.calls.map((call) => call.arg)).toEqual([1, 2]);
  });

  test("shows the error when the load rejects", async () => {
    expect.assertions(1);
    const l = loader<number, User>();
    using c = card(l.load);
    await l.calls[0].reject(new Error("x"));
    expect(c.text()).toBe("error: Error: x");
  });

  test("a synchronous throw from load shows the error", () => {
    expect.assertions(1);
    using c = card(() => {
      throw new Error("bad");
    });
    expect(c.text()).toBe("error: Error: bad");
  });

  test("the latest id wins when an older load resolves after it", async () => {
    expect.assertions(1);
    const l = loader<number, User>(false);
    using c = card(l.load);
    set(c.id, 2);
    await l.calls[1].resolve({ name: "Grace" });
    await l.calls[0].resolve({ name: "Ada" });
    expect(c.text()).toBe("Grace");
  });

  test("a superseded load is aborted", () => {
    expect.assertions(1);
    const l = loader<number, User>();
    using c = card(l.load);
    set(c.id, 2);
    expect(l.calls.map((call) => call.signal?.aborted)).toEqual([true, false]);
  });

  test("a superseded load's AbortError is not shown", async () => {
    expect.assertions(1);
    const l = loader<number, User>(false);
    using c = card(l.load);
    set(c.id, 2);
    await l.calls[0].reject(new DOMException("aborted", "AbortError"));
    expect(c.text()).toBe("…");
  });

  test("a settled load is not aborted by the next id", async () => {
    expect.assertions(1);
    const l = loader<number, User>();
    using c = card(l.load);
    await l.calls[0].resolve({ name: "Ada" });
    set(c.id, 2);
    expect(l.calls[0].signal?.aborted).toBe(false);
  });

  test("a failed load is not aborted by the next id", async () => {
    expect.assertions(1);
    const l = loader<number, User>();
    using c = card(l.load);
    await l.calls[0].reject(new Error("x"));
    set(c.id, 2);
    expect(l.calls[0].signal?.aborted).toBe(false);
  });

  test("disposal aborts the load in flight", () => {
    expect.assertions(1);
    const l = loader<number, User>();
    const c = card(l.load);
    c[Symbol.dispose]();
    expect(l.calls[0].signal?.aborted).toBe(true);
  });

  test("a load resolving after disposal shows nothing", async () => {
    expect.assertions(1);
    const l = loader<number, User>(false);
    const c = card(l.load);
    c[Symbol.dispose]();
    await l.calls[0].resolve({ name: "Ada" });
    expect(c.text()).toBe("…");
  });

  test("refresh loads the same id again", () => {
    expect.assertions(1);
    const l = loader<number, User>();
    using c = card(l.load);
    c.refresh();
    expect(l.calls.map((call) => call.arg)).toEqual([1, 1]);
  });

  test("a signal load reads does not load again", () => {
    expect.assertions(1);
    const l = loader<number, User>();
    const lang = signal("en");
    using _ = card((id, abort) => {
      get(lang);
      return l.load(id, abort);
    });
    set(lang, "fr");
    expect(l.calls).toHaveLength(1);
  });
});
