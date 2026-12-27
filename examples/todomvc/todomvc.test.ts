// What the spec promises (https://github.com/tastejs/todomvc/blob/master/app-spec.md), its
// official cases among them, driven through the DOM. happy-dom fires no blur when a focused element
// is removed or hidden, and has no history or second tab: todomvc.e2e.ts shows those in browsers.

import { describe, expect, test } from "bun:test";
import { set, signal } from "stage1/lite";
import { TodoMVC } from "./todomvc.ts";

const KEY = "todos-stage1";

/** happy-dom's storage, keeping `text` under the app's key, as an earlier visit left it. */
const keeping = (text?: string): (() => Storage) => {
  const storage = new window.Storage();
  if (text !== undefined) storage.setItem(KEY, text);
  return () => storage;
};

/** happy-dom's storage, keeping `todos` as the app writes them. */
const holding = (todos: unknown) => keeping(JSON.stringify(todos));

/** Another tab changed the todos, or cleared the storage (`key` null). */
const otherTab = (key: string | null = KEY): void => {
  window.dispatchEvent(new window.StorageEvent("storage", { key }));
};

const press = (target: Element, key: string, isComposing = false): void => {
  target.dispatchEvent(
    new window.KeyboardEvent("keydown", { key, isComposing, bubbles: true, cancelable: true }),
  );
};

/**
 * The app at hash `at`, showing what `storage` keeps, in the document (focus needs it). Its todos
 * get ids "1", "2", and on. Unmounted at the end of the block (`using`).
 */
const mounted = (at = "#/", storage: () => Pick<Storage, "getItem" | "setItem"> = keeping()) => {
  const parent = document.body.appendChild(document.createElement("main"));
  const hash = signal(at);
  let ids = 0;
  const unmount = TodoMVC(parent, hash, () => String(++ids), storage);
  const find = (selector: string, within: ParentNode = parent): HTMLElement => {
    const found = within.querySelector<HTMLElement>(selector);
    if (!found) throw new Error(`nothing matches ${selector}`);
    return found;
  };
  const newTodo = find(".new-todo") as HTMLInputElement;
  /** The row of the todo titled `title`. */
  const row = (title: string): HTMLLIElement => {
    const found = Array.prototype.find.call(
      parent.querySelectorAll(".todo-list > li"),
      (li: Element) => li.querySelector("label")?.textContent === title,
    ) as HTMLLIElement | undefined;
    if (!found) throw new Error(`no todo ${title}`);
    return found;
  };
  return {
    parent,
    newTodo,
    row,
    toggleAll: find(".toggle-all") as HTMLInputElement,
    clearButton: find(".clear-completed"),
    /** Goes to `next`, as hashchange does. */
    go: (next: string): void => {
      set(hash, next);
    },
    /** Types each title into the new todo's field, and Enter. */
    add: (...titles: string[]): void => {
      for (const title of titles) {
        newTodo.value = title;
        press(newTodo, "Enter");
      }
    },
    checkbox: (title: string) => find(".toggle", row(title)) as HTMLInputElement,
    editButton: (title: string) => find(".edit-button", row(title)),
    deleteButton: (title: string) => find(".destroy", row(title)),
    /** Double-clicks a todo's title, and returns the field that edits it. */
    edit: (title: string): HTMLInputElement => {
      const todo = row(title);
      find("label", todo).dispatchEvent(new window.MouseEvent("dblclick", { bubbles: true }));
      return find(".edit", todo) as HTMLInputElement;
    },
    /** The todos shown, by title. */
    titles: (): string[] =>
      Array.from(parent.querySelectorAll(".todo-list label"), (label) => label.textContent),
    /** The todos shown as completed, by title. */
    completed: (): string[] =>
      Array.from(
        parent.querySelectorAll(".todo-list > .completed label"),
        (label) => label.textContent,
      ),
    /** Whether the main section and the footer show. */
    shown: (): boolean[] => [!find(".main").hidden, !find(".footer").hidden],
    count: () => find(".todo-count").textContent,
    storage,
    /** What the storage holds for the todos. */
    stored: () => storage().getItem(KEY),
    /** What another tab stores. */
    store: (todos: unknown): void => {
      storage().setItem(KEY, JSON.stringify(todos));
    },
    /** The filter links marked, by text: with their class, and their aria-current. */
    marked: (): string[] =>
      Array.from(
        parent.querySelectorAll(".filters .selected, .filters [aria-current]"),
        (link) => `${link.textContent}: ${link.className}, ${link.getAttribute("aria-current")}`,
      ),
    /** The titles of the rows whose DOM `action` changes. */
    repainted: (action: () => void): string[] => {
      const observer = new window.MutationObserver(() => {});
      observer.observe(find(".todo-list"), {
        attributes: true,
        characterData: true,
        childList: true,
        subtree: true,
      });
      action();
      const records = observer.takeRecords();
      observer.disconnect();
      const rows = new Set(
        records.map(({ target }) =>
          (target.nodeType === 1 ? (target as Element) : target.parentElement!).closest("li"),
        ),
      );
      return Array.from(rows, (li) => li?.querySelector("label")?.textContent ?? "the list");
    },
    /** What has the focus: its class, and its label or text. */
    focused: (): string => {
      const element = document.activeElement!;
      return `${element.className || element.localName}: ${element.getAttribute("aria-label") ?? element.textContent}`;
    },
    [Symbol.dispose]: (): void => {
      unmount();
      // Also what a broken unmount left, which the next test would find first
      document.body.textContent = "";
    },
  };
};

// Serial: the tests share the document and its focus
describe.serial("TodoMVC", () => {
  describe("with no todos", () => {
    test("shows none", () => {
      expect.assertions(1);
      using app = mounted();
      expect(app.titles()).toStrictEqual([]);
    });

    test("hides the main section and the footer", () => {
      expect.assertions(1);
      using app = mounted();
      expect(app.shown()).toStrictEqual([false, false]);
    });
  });

  describe("a new todo", () => {
    test("Enter adds the todos typed, each at the bottom", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("buy some cheese", "feed the cat", "book a doctors appointment");
      expect(app.titles()).toStrictEqual([
        "buy some cheese",
        "feed the cat",
        "book a doctors appointment",
      ]);
    });

    test("Enter clears the field", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("buy some cheese");
      expect(app.newTodo.value).toBe("");
    });

    test("its title is trimmed", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("    buy some cheese  ");
      expect(app.titles()).toStrictEqual(["buy some cheese"]);
    });

    test("a blank title adds nothing", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("   ");
      expect(app.titles()).toStrictEqual([]);
    });

    test("Enter while an IME composes adds nothing", () => {
      expect.assertions(1);
      using app = mounted();
      app.newTodo.value = "にほんご";
      press(app.newTodo, "Enter", true);
      expect(app.titles()).toStrictEqual([]);
    });

    test("the first one shows the main section and the footer", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("buy some cheese");
      expect(app.shown()).toStrictEqual([true, true]);
    });
  });

  describe("Mark all as complete", () => {
    test("completes every todo", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a", "b", "c");
      app.toggleAll.click();
      expect(app.completed()).toStrictEqual(["a", "b", "c"]);
    });

    test("checks every todo's checkbox", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a", "b");
      app.toggleAll.click();
      expect([app.checkbox("a").checked, app.checkbox("b").checked]).toStrictEqual([true, true]);
    });

    test("unchecked again, reopens every todo", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a", "b", "c");
      app.toggleAll.click();
      app.toggleAll.click();
      expect(app.completed()).toStrictEqual([]);
    });

    test("is unchecked once a todo is reopened", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a", "b", "c");
      app.toggleAll.click();
      app.checkbox("b").click();
      expect(app.toggleAll.checked).toBe(false);
    });

    test("is checked once every todo is completed, one by one", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a", "b");
      app.checkbox("a").click();
      app.checkbox("b").click();
      expect(app.toggleAll.checked).toBe(true);
    });

    test("is unchecked once Clear completed removes every todo", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a", "b");
      app.toggleAll.click();
      app.clearButton.click();
      expect(app.toggleAll.checked).toBe(false);
    });

    test("repaints only the rows of the todos it changes", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a", "b", "c", "d");
      app.checkbox("b").click();
      expect(
        app.repainted(() => {
          app.toggleAll.click();
        }),
      ).toStrictEqual(["a", "c", "d"]);
    });
  });

  describe("a todo", () => {
    test("checked, is completed", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a", "b", "c");
      app.checkbox("b").click();
      expect(app.completed()).toStrictEqual(["b"]);
    });

    test("unchecked, is open again", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a", "b", "c");
      app.checkbox("b").click();
      app.checkbox("b").click();
      expect(app.completed()).toStrictEqual([]);
    });

    test("checked, keeps its row", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a", "b", "c");
      app.row("b").dataset["kept"] = "yes";
      app.checkbox("b").click();
      expect(app.row("b").dataset["kept"]).toBe("yes");
    });

    test("checked, repaints only its row", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a", "b", "c");
      expect(
        app.repainted(() => {
          app.checkbox("b").click();
        }),
      ).toStrictEqual(["b"]);
    });

    test("Delete removes it", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a", "b", "c");
      app.deleteButton("b").click();
      expect(app.titles()).toStrictEqual(["a", "c"]);
    });

    test("Delete keeps the other todos' rows", () => {
      expect.assertions(2);
      using app = mounted();
      app.add("a", "b", "c");
      app.row("a").dataset["kept"] = "yes";
      app.row("c").dataset["kept"] = "yes";
      app.deleteButton("b").click();
      expect(app.row("a").dataset["kept"]).toBe("yes");
      expect(app.row("c").dataset["kept"]).toBe("yes");
    });

    test("double-clicked, is edited in its row, from its title", () => {
      expect.assertions(2);
      using app = mounted();
      app.add("buy some cheese", "feed the cat", "book a doctors appointment");
      const field = app.edit("feed the cat");
      expect(app.row("feed the cat").classList.contains("editing")).toBe(true);
      expect(field.value).toBe("feed the cat");
    });

    test("double-clicked, gives the edit field the focus", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a", "b", "c");
      app.edit("b");
      expect(app.focused()).toBe("edit: Edit");
    });

    test("Edit edits it, in its row", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a", "b", "c");
      app.editButton("b").click();
      expect(app.row("b").classList.contains("editing")).toBe(true);
    });
  });

  describe("editing", () => {
    test("Enter saves the new title", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("buy some cheese", "feed the cat", "book a doctors appointment");
      const field = app.edit("feed the cat");
      field.value = "buy some sausages";
      press(field, "Enter");
      expect(app.titles()).toStrictEqual([
        "buy some cheese",
        "buy some sausages",
        "book a doctors appointment",
      ]);
    });

    test("Enter ends the editing", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a", "b", "c");
      const field = app.edit("b");
      field.value = "x";
      press(field, "Enter");
      expect(app.row("x").classList.contains("editing")).toBe(false);
    });

    test("a new title names the todo's checkbox, Edit, and Delete", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a", "b", "c");
      const field = app.edit("b");
      field.value = "x";
      press(field, "Enter");
      expect([
        app.checkbox("x").getAttribute("aria-label"),
        app.editButton("x").getAttribute("aria-label"),
        app.deleteButton("x").getAttribute("aria-label"),
      ]).toStrictEqual(["x", "Edit x", "Delete x"]);
    });

    test("Enter gives the focus to the todo's Edit", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a", "b", "c");
      const field = app.edit("b");
      field.value = "x";
      press(field, "Enter");
      expect(app.focused()).toBe("edit-button: Edit x");
    });

    test("leaving the field saves the new title", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("buy some cheese", "feed the cat", "book a doctors appointment");
      const field = app.edit("feed the cat");
      field.value = "buy some sausages";
      app.newTodo.focus();
      expect(app.titles()).toStrictEqual([
        "buy some cheese",
        "buy some sausages",
        "book a doctors appointment",
      ]);
    });

    test("the new title is trimmed", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a", "b", "c");
      const field = app.edit("b");
      field.value = "    buy some sausages  ";
      press(field, "Enter");
      expect(app.titles()).toStrictEqual(["a", "buy some sausages", "c"]);
    });

    test("an empty title deletes the todo", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a", "b", "c");
      const field = app.edit("b");
      field.value = "  ";
      press(field, "Enter");
      expect(app.titles()).toStrictEqual(["a", "c"]);
    });

    test("Escape discards the edit, the blur after it too", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a", "b", "c");
      const field = app.edit("b");
      field.value = "foo";
      press(field, "Escape");
      field.blur();
      expect(app.titles()).toStrictEqual(["a", "b", "c"]);
    });

    test("Escape ends the editing", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a", "b", "c");
      const field = app.edit("b");
      press(field, "Escape");
      expect(app.row("b").classList.contains("editing")).toBe(false);
    });

    test("Escape gives the focus to the todo's Edit", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a", "b", "c");
      const field = app.edit("b");
      press(field, "Escape");
      expect(app.focused()).toBe("edit-button: Edit b");
    });

    test.each(["Enter", "Escape"])("%s while an IME composes keeps the edit going", (key) => {
      expect.assertions(1);
      using app = mounted();
      app.add("a", "b", "c");
      const field = app.edit("b");
      field.value = "にほんご";
      press(field, key, true);
      expect(app.row("b").classList.contains("editing")).toBe(true);
    });

    test("an empty title moves the focus on to the next todo", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a", "b", "c");
      const field = app.edit("b");
      field.value = "";
      press(field, "Enter");
      expect(app.focused()).toBe("toggle: c");
    });

    test("a todo that leaves the route saves its edit", () => {
      expect.assertions(1);
      using app = mounted("#/active");
      app.add("a", "b", "c");
      const field = app.edit("b");
      field.value = "x";
      app.go("#/completed");
      app.go("#/");
      expect(app.titles()).toStrictEqual(["a", "x", "c"]);
    });
  });

  describe("the count", () => {
    test.each([
      [0, "0 items left"],
      [1, "1 item left"],
      [2, "2 items left"],
    ])("of %p open todos says %p", (open, text) => {
      expect.assertions(1);
      using app = mounted();
      app.add("done", ...Array.from({ length: open }, (_, index) => `open ${index}`));
      app.checkbox("done").click();
      expect(app.count()).toBe(text);
    });
  });

  describe("Clear completed", () => {
    test("is hidden while no todo is completed", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a", "b");
      expect(app.clearButton.hidden).toBe(true);
    });

    test("shows once a todo is completed, as Clear completed", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a", "b");
      app.checkbox("a").click();
      expect([app.clearButton.hidden, app.clearButton.textContent]).toEqual([
        false,
        "Clear completed",
      ]);
    });

    test("removes the completed todos", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("buy some cheese", "feed the cat", "book a doctors appointment");
      app.checkbox("feed the cat").click();
      app.clearButton.click();
      expect(app.titles()).toStrictEqual(["buy some cheese", "book a doctors appointment"]);
    });

    test("hides once clicked", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a", "b");
      app.checkbox("a").click();
      app.clearButton.click();
      expect(app.clearButton.hidden).toBe(true);
    });

    test("gives the focus to the new todo's field", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a", "b");
      app.checkbox("a").click();
      app.clearButton.focus();
      app.clearButton.click();
      expect(app.focused()).toBe("new-todo: New todo");
    });
  });

  describe("routes", () => {
    test("#/active shows the open todos", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("buy some cheese", "feed the cat", "book a doctors appointment");
      app.checkbox("feed the cat").click();
      app.go("#/active");
      expect(app.titles()).toStrictEqual(["buy some cheese", "book a doctors appointment"]);
    });

    test("#/completed shows the completed todos", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("buy some cheese", "feed the cat", "book a doctors appointment");
      app.checkbox("feed the cat").click();
      app.go("#/completed");
      expect(app.titles()).toStrictEqual(["feed the cat"]);
    });

    test.each(["#/", "", "#/elsewhere"])("%p shows every todo", (at) => {
      expect.assertions(1);
      using app = mounted("#/active");
      app.add("a", "b", "c");
      app.checkbox("b").click();
      app.go(at);
      expect(app.titles()).toStrictEqual(["a", "b", "c"]);
    });

    test.each([
      ["#/", "All"],
      ["#/active", "Active"],
      ["#/completed", "Completed"],
    ])("%p marks its link, %p, as selected and current", (at, link) => {
      expect.assertions(1);
      using app = mounted("#/completed");
      app.add("a");
      app.go(at);
      expect(app.marked()).toStrictEqual([`${link}: selected, page`]);
    });

    test("a todo completed under #/active leaves it", () => {
      expect.assertions(1);
      using app = mounted("#/active");
      app.add("a", "b", "c");
      app.checkbox("b").click();
      expect(app.titles()).toStrictEqual(["a", "c"]);
    });

    test("a todo reopened under #/completed leaves it", () => {
      expect.assertions(1);
      using app = mounted("#/completed");
      app.add("a", "b", "c");
      app.toggleAll.click();
      app.checkbox("b").click();
      expect(app.titles()).toStrictEqual(["a", "c"]);
    });

    test("keep the rows of the todos they still show", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a", "b", "c");
      app.checkbox("b").click();
      app.row("c").dataset["kept"] = "yes";
      app.go("#/active");
      expect(app.row("c").dataset["kept"]).toBe("yes");
    });
  });

  describe("the focus", () => {
    test("on a todo that goes moves to the same control in the next todo", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a", "b", "c", "d");
      app.deleteButton("b").focus();
      app.deleteButton("b").click();
      expect(app.focused()).toBe("destroy: Delete c");
    });

    test("on the last todo, when it goes, moves to the one before", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a", "b", "c");
      app.deleteButton("c").focus();
      app.deleteButton("c").click();
      expect(app.focused()).toBe("destroy: Delete b");
    });

    test("on the only todo, when it goes, moves to the new todo's field", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a");
      app.deleteButton("a").focus();
      app.deleteButton("a").click();
      expect(app.focused()).toBe("new-todo: New todo");
    });

    test("on the only todo shown, when it leaves the route, moves to the new todo's field", () => {
      expect.assertions(1);
      using app = mounted("#/active");
      app.add("a", "b");
      app.checkbox("b").click();
      app.checkbox("a").focus();
      app.checkbox("a").click();
      expect(app.focused()).toBe("new-todo: New todo");
    });

    test("in the footer, when another tab empties the list, moves to the new todo's field", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a");
      app.parent.querySelector<HTMLElement>('[href="#/active"]')!.focus();
      app.store([]);
      otherTab();
      expect(app.focused()).toBe("new-todo: New todo");
    });

    test("outside a todo that goes stays where it is", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a", "b");
      app.checkbox("b").focus();
      app.deleteButton("a").click();
      expect(app.focused()).toBe("toggle: b");
    });
  });

  describe("storage", () => {
    test("holds each todo's id, title, and completed under todos-stage1", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a", "b");
      app.checkbox("b").click();
      expect(JSON.parse(app.stored()!)).toStrictEqual([
        { id: "1", title: "a", completed: false },
        { id: "2", title: "b", completed: true },
      ]);
    });

    test("is what the next visit shows", () => {
      expect.assertions(2);
      using visit = mounted();
      visit.add("a", "b");
      visit.checkbox("b").click();
      using next = mounted("#/", visit.storage);
      expect(next.titles()).toStrictEqual(["a", "b"]);
      expect(next.completed()).toStrictEqual(["b"]);
    });

    test("is not written before the first change, so data it cannot read stays", () => {
      expect.assertions(1);
      using app = mounted("#/", keeping("not JSON"));
      expect(app.stored()).toBe("not JSON");
    });

    test.each(["not JSON", "{}", "null", '"a"'])("holding %p, shows no todos", (stored) => {
      expect.assertions(1);
      using app = mounted("#/", keeping(stored));
      expect(app.titles()).toStrictEqual([]);
    });

    test("entries it cannot read are left out", () => {
      expect.assertions(1);
      using app = mounted(
        "#/",
        holding([
          { id: "1", title: "a", completed: false },
          { id: 2, title: "b", completed: false },
          { id: "3", title: "c" },
          null,
          { id: "4", title: "d", completed: true },
        ]),
      );
      expect(app.titles()).toStrictEqual(["a", "d"]);
    });

    test("a todo stored under an id taken before is kept under a new one", () => {
      expect.assertions(1);
      using app = mounted(
        "#/",
        holding([
          { id: "x", title: "a", completed: false },
          { id: "x", title: "b", completed: false },
        ]),
      );
      app.add("c");
      expect(JSON.parse(app.stored()!)).toStrictEqual([
        { id: "x", title: "a", completed: false },
        { id: "1", title: "b", completed: false },
        { id: "2", title: "c", completed: false },
      ]);
    });

    test("an edit saved unchanged writes nothing", () => {
      expect.assertions(1);
      const stored = JSON.stringify([{ id: "1", title: "a", completed: false }], null, 1);
      using app = mounted("#/", keeping(stored));
      press(app.edit("a"), "Enter");
      expect(app.stored()).toBe(stored);
    });

    test("full, still takes a new todo", () => {
      expect.assertions(1);
      const full = {
        getItem: () => null,
        setItem: () => {
          throw new window.DOMException("full", "QuotaExceededError");
        },
      };
      using app = mounted("#/", () => full);
      app.add("a");
      expect([app.titles(), app.newTodo.value]).toStrictEqual([["a"], ""]);
    });

    test("blocked, still takes a new todo", () => {
      expect.assertions(1);
      // As a browser blocking site data does: reading localStorage throws
      using app = mounted("#/", () => {
        throw new window.DOMException("blocked", "SecurityError");
      });
      app.add("a");
      expect([app.titles(), app.newTodo.value]).toStrictEqual([["a"], ""]);
    });
  });

  describe("another tab", () => {
    test("changing the todos shows its change", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a");
      app.store([
        { id: "1", title: "a", completed: false },
        { id: "9", title: "from the other tab", completed: false },
      ]);
      otherTab();
      expect(app.titles()).toStrictEqual(["a", "from the other tab"]);
    });

    test("Back from the page cache picks up changes missed while frozen", () => {
      expect.assertions(2);
      using app = mounted();
      app.add("a");
      app.store([{ id: "9", title: "b", completed: false }]);
      window.dispatchEvent(Object.assign(new window.Event("pageshow"), { persisted: false }));
      expect(app.titles()).toStrictEqual(["a"]);
      window.dispatchEvent(Object.assign(new window.Event("pageshow"), { persisted: true }));
      expect(app.titles()).toStrictEqual(["b"]);
    });

    test("writing another key repaints nothing", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a", "b");
      expect(
        app.repainted(() => {
          otherTab("elsewhere");
        }),
      ).toStrictEqual([]);
    });

    test("clearing the storage clears the todos", () => {
      expect.assertions(1);
      const storage = keeping();
      using app = mounted("#/", storage);
      app.add("a", "b");
      storage().clear();
      otherTab(null);
      expect(app.titles()).toStrictEqual([]);
    });

    test("does not get its change written back", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a");
      const stored = JSON.stringify([{ id: "9", title: "b", completed: false }], null, 1);
      app.storage().setItem(KEY, stored);
      otherTab();
      expect(app.stored()).toBe(stored);
    });

    test("completing the todo being edited under #/active saves the edit", () => {
      expect.assertions(1);
      using app = mounted("#/active");
      app.add("a", "b");
      app.edit("b").value = "typed";
      app.store([
        { id: "1", title: "a", completed: false },
        { id: "2", title: "b", completed: true },
      ]);
      otherTab();
      app.go("#/");
      expect(app.titles()).toStrictEqual(["a", "typed"]);
    });

    test("changing the todo being edited keeps the edit going", () => {
      expect.assertions(2);
      using app = mounted();
      app.add("a", "b");
      const field = app.edit("b");
      field.value = "typed";
      app.store([
        { id: "1", title: "a", completed: false },
        { id: "2", title: "b", completed: true },
      ]);
      otherTab();
      expect(app.row("b").classList.contains("editing")).toBe(true);
      expect(field.value).toBe("typed");
    });

    test("deleting the todo being edited ends the edit, without the todo", () => {
      expect.assertions(1);
      using app = mounted();
      app.add("a", "b", "c");
      app.edit("b").value = "typed";
      app.store([
        { id: "1", title: "a", completed: false },
        { id: "3", title: "c", completed: false },
      ]);
      otherTab();
      expect(app.titles()).toStrictEqual(["a", "c"]);
    });
  });

  describe("unmounting", () => {
    test("removes it", () => {
      expect.assertions(1);
      const app = mounted();
      app[Symbol.dispose]();
      expect(app.parent.childElementCount).toBe(0);
    });

    test("stops following the route", () => {
      expect.assertions(1);
      const app = mounted();
      app.add("a");
      const active = app.parent.querySelector('[href="#/active"]')!;
      app[Symbol.dispose]();
      app.go("#/active");
      expect(active.className).toBe("");
    });

    test("stops following the other tabs", () => {
      expect.assertions(1);
      const app = mounted();
      app.add("a");
      const todoList = app.parent.querySelector(".todo-list")!;
      app[Symbol.dispose]();
      app.store([]);
      otherTab();
      window.dispatchEvent(Object.assign(new window.Event("pageshow"), { persisted: true }));
      expect(todoList.childElementCount).toBe(1);
    });
  });
});
