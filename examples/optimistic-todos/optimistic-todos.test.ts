import { describe, expect, test } from "bun:test";
import { dispose, get, set, signal } from "stage1";
import { loader } from "../../test/fixtures/async.ts";
import { type Todo, Todos } from "./optimistic-todos.ts";

/** The text of each `li` under `parent`, in order. */
const rows = (parent: Element): string[] =>
  Array.from(parent.querySelectorAll("li"), (li) => li.textContent);

describe("examples/optimistic-todos/optimistic-todos.ts: Todos", () => {
  /** Todos in a new parent, loading the list from `load`; disposed at the end of the block. */
  const app = (
    load: () => Promise<readonly Todo[]>,
    save: (todo: Todo) => Promise<unknown>,
  ): { add: (title: string) => void; reload: () => void; rows: () => string[] } & Disposable => {
    const parent = document.createElement("div");
    const t = Todos(parent, load, save);
    return {
      add: t.add,
      reload: t.reload,
      rows: () => rows(parent),
      [Symbol.dispose]: () => {
        dispose(t.scope);
      },
    };
  };
  const milk: Todo = { id: "m", title: "milk" };

  test("shows the loaded todos", async () => {
    expect.assertions(1);
    const l = loader<number, readonly Todo[]>();
    const s = loader<Todo, unknown>();
    using a = app(() => l.load(0), s.load);
    await l.calls[0].resolve([milk]);
    expect(a.rows()).toEqual(["milk"]);
  });

  test("add shows the todo before it is saved", async () => {
    expect.assertions(1);
    const l = loader<number, readonly Todo[]>();
    const s = loader<Todo, unknown>();
    using a = app(() => l.load(0), s.load);
    await l.calls[0].resolve([milk]);
    a.add("eggs");
    expect(a.rows()).toEqual(["milk", "eggs"]);
  });

  test("add saves the todo", () => {
    expect.assertions(1);
    const l = loader<number, readonly Todo[]>();
    const s = loader<Todo, unknown>();
    using a = app(() => l.load(0), s.load);
    a.add("eggs");
    expect(s.calls.map((call) => call.arg.title)).toEqual(["eggs"]);
  });

  test("a saved todo stays", async () => {
    expect.assertions(1);
    const l = loader<number, readonly Todo[]>();
    const s = loader<Todo, unknown>();
    using a = app(() => l.load(0), s.load);
    await l.calls[0].resolve([milk]);
    a.add("eggs");
    await s.calls[0].resolve("ok");
    expect(a.rows()).toEqual(["milk", "eggs"]);
  });

  test("a save with nothing in between does not load the list again", async () => {
    expect.assertions(1);
    const l = loader<number, readonly Todo[]>();
    const s = loader<Todo, unknown>();
    using a = app(() => l.load(0), s.load);
    await l.calls[0].resolve([milk]);
    a.add("eggs");
    await s.calls[0].resolve("ok");
    expect(l.calls).toHaveLength(1);
  });

  test("a failed save puts the list back", async () => {
    expect.assertions(1);
    const l = loader<number, readonly Todo[]>();
    const s = loader<Todo, unknown>();
    using a = app(() => l.load(0), s.load);
    await l.calls[0].resolve([milk]);
    a.add("eggs");
    await s.calls[0].reject(new Error("x"));
    expect(a.rows()).toEqual(["milk"]);
  });

  test("a synchronous throw from save puts the list back", async () => {
    expect.assertions(1);
    const l = loader<number, readonly Todo[]>();
    using a = app(
      () => l.load(0),
      () => {
        throw new Error("bad");
      },
    );
    await l.calls[0].resolve([milk]);
    a.add("eggs");
    expect(a.rows()).toEqual(["milk"]);
  });

  test("a failed save after another add loads the list again", async () => {
    expect.assertions(1);
    const l = loader<number, readonly Todo[]>();
    const s = loader<Todo, unknown>();
    using a = app(() => l.load(0), s.load);
    await l.calls[0].resolve([milk]);
    a.add("eggs");
    a.add("tea");
    await s.calls[0].reject(new Error("x"));
    expect(l.calls).toHaveLength(2);
  });

  test("a save after a reload loads the list again", async () => {
    expect.assertions(1);
    const l = loader<number, readonly Todo[]>();
    const s = loader<Todo, unknown>();
    using a = app(() => l.load(0), s.load);
    await l.calls[0].resolve([milk]);
    a.add("eggs");
    a.reload();
    await l.calls[1].resolve([milk]);
    await s.calls[0].resolve("ok");
    expect(l.calls).toHaveLength(3);
  });

  test("an add while the list loads drops that load", async () => {
    expect.assertions(1);
    const l = loader<number, readonly Todo[]>();
    const s = loader<Todo, unknown>();
    using a = app(() => l.load(0), s.load);
    a.add("eggs");
    await l.calls[0].resolve([milk]);
    expect(a.rows()).toEqual(["eggs"]);
  });

  test("an add while the list loads shows the loaded list once the save settles", async () => {
    expect.assertions(1);
    const l = loader<number, readonly Todo[]>();
    const s = loader<Todo, unknown>();
    using a = app(() => l.load(0), s.load);
    a.add("eggs");
    await l.calls[0].resolve([milk]);
    await s.calls[0].resolve("ok");
    await l.calls.at(-1)?.resolve([milk, s.calls[0].arg]);
    expect(a.rows()).toEqual(["milk", "eggs"]);
  });

  test("a failed add while the list loads loads the list again", async () => {
    expect.assertions(1);
    const l = loader<number, readonly Todo[]>();
    const s = loader<Todo, unknown>();
    using a = app(() => l.load(0), s.load);
    a.add("eggs");
    await l.calls[0].resolve([milk]);
    await s.calls[0].reject(new Error("x"));
    await l.calls.at(-1)?.resolve([milk]);
    expect(a.rows()).toEqual(["milk"]);
  });

  test("reload loads the list again", () => {
    expect.assertions(1);
    const l = loader<number, readonly Todo[]>();
    const s = loader<Todo, unknown>();
    using a = app(() => l.load(0), s.load);
    a.reload();
    expect(l.calls).toHaveLength(2);
  });

  test("a reload returning a todo with a new title shows the new title", async () => {
    expect.assertions(1);
    const l = loader<number, readonly Todo[]>();
    const s = loader<Todo, unknown>();
    using a = app(() => l.load(0), s.load);
    await l.calls[0].resolve([milk]);
    a.reload();
    await l.calls[1].resolve([{ id: "m", title: "oat milk" }]);
    expect(a.rows()).toEqual(["oat milk"]);
  });

  test("a load resolving after disposal shows nothing", async () => {
    expect.assertions(1);
    const l = loader<number, readonly Todo[]>();
    const s = loader<Todo, unknown>();
    const a = app(() => l.load(0), s.load);
    a[Symbol.dispose]();
    await l.calls[0].resolve([milk]);
    expect(a.rows()).toEqual([]);
  });

  test("a failed save after disposal changes nothing shown", async () => {
    expect.assertions(1);
    const l = loader<number, readonly Todo[]>();
    const s = loader<Todo, unknown>();
    const a = app(() => l.load(0), s.load);
    await l.calls[0].resolve([milk]);
    a.add("eggs");
    a[Symbol.dispose]();
    await s.calls[0].reject(new Error("x"));
    expect(a.rows()).toEqual(["milk", "eggs"]);
  });

  test("a signal load reads does not load the list again", () => {
    expect.assertions(1);
    const l = loader<number, readonly Todo[]>();
    const s = loader<Todo, unknown>();
    const lang = signal("en");
    using _ = app(() => {
      get(lang);
      return l.load(0);
    }, s.load);
    set(lang, "fr");
    expect(l.calls).toHaveLength(1);
  });

  test("a save settling after disposal loads nothing", async () => {
    expect.assertions(1);
    const l = loader<number, readonly Todo[]>();
    const s = loader<Todo, unknown>();
    const a = app(() => l.load(0), s.load);
    a.add("eggs");
    a[Symbol.dispose]();
    await s.calls[0].resolve("ok");
    expect(l.calls).toHaveLength(1);
  });
});
