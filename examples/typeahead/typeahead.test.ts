// What a user of the typeahead sees, driven through its DOM. Searches are settled by hand; the pause
// runs on Bun's fake timers.

import { describe, expect, jest, test } from "bun:test";
import { dispose } from "stage1";
import type { Product, Search } from "./catalogue.ts";
import { PAUSE } from "./searches.ts";
import { Typeahead } from "./typeahead.ts";

const PEACHES: Product = { id: 56, name: "Peaches" };
const PEARS: Product = { id: 58, name: "Pears" };
const PEAS: Product = { id: 59, name: "Peas" };

const noop = (): void => {};

interface Call {
  readonly text: string;
  readonly abort: AbortSignal;
  /** Settles the search; returns once what the typeahead chained on it has run. */
  readonly resolve: (products: readonly Product[]) => Promise<void>;
  readonly reject: (error: unknown) => Promise<void>;
}

/**
 * A typeahead in the document, on Bun's fake timers, over `search` or else one settled by hand
 * (`calls`) which, with `honour`, an abort rejects as `fetch` does. Disposed at the end of the
 * block (`using`).
 */
const mount = ({ honour = true, search }: { honour?: boolean; search?: Search } = {}) => {
  jest.useFakeTimers();
  const calls: Call[] = [];
  const chosen: string[] = [];
  const parent = document.body.appendChild(document.createElement("div"));
  const typeahead = Typeahead(
    parent,
    search
      ?? ((text, abort) => {
        const { promise, resolve, reject } = Promise.withResolvers<readonly Product[]>();
        if (honour) {
          abort.addEventListener("abort", () => {
            reject(abort.reason);
          });
        }
        const settled = async (): Promise<void> => {
          await promise.then(noop, noop);
        };
        calls.push({
          text,
          abort,
          resolve: async (products) => {
            resolve(products);
            await settled();
          },
          reject: async (error) => {
            reject(error);
            await settled();
          },
        });
        return promise;
      }),
    (product) => {
      chosen.push(product.name);
    },
  );
  const [input] = parent.getElementsByTagName("input");
  const [listbox] = parent.getElementsByTagName("ul");
  const [status] = parent.getElementsByTagName("p");
  const [retry] = parent.getElementsByTagName("button");
  const type = (text: string): void => {
    input.value = text;
    input.dispatchEvent(new window.Event("input"));
  };
  return {
    parent,
    input,
    calls,
    /** The names of the products chosen, in order. */
    chosen,
    type,
    /** Types `text` and lets the pause end, which starts its search. */
    search: (text: string): void => {
      type(text);
      jest.advanceTimersByTime(PAUSE);
    },
    press: (key: string, isComposing = false): void => {
      input.dispatchEvent(
        new window.KeyboardEvent("keydown", { key, isComposing, cancelable: true }),
      );
    },
    options: (): string[] =>
      Array.from(listbox.querySelectorAll("[role=option]"), (li) => li.textContent),
    /** The option aria-activedescendant names, and the options marked selected. */
    active: (): [string | undefined, string[]] => {
      const id = input.getAttribute("aria-activedescendant");
      return [
        id === null ? undefined : (document.getElementById(id)?.textContent ?? `no #${id}`),
        Array.from(listbox.querySelectorAll("[aria-selected=true]"), (li) => li.textContent),
      ];
    },
    /** aria-expanded, and whether the listbox is hidden. */
    expanded: (): [string | null, HTMLElement["hidden"]] => [
      input.getAttribute("aria-expanded"),
      listbox.hidden,
    ],
    status: (): string => status.textContent,
    loading: (): boolean => (parent.firstElementChild as HTMLElement).classList.contains("loading"),
    retry,
    dispose: (): void => {
      dispose(typeahead);
    },
    [Symbol.dispose]: (): void => {
      dispose(typeahead);
      parent.remove();
      jest.useRealTimers();
    },
  };
};

// These tests replace the global clock.
describe.serial("Typeahead: searching", () => {
  test("starts no search before typing pauses", () => {
    expect.assertions(1);
    using app = mount();
    app.type("pe");
    jest.advanceTimersByTime(PAUSE - 1);
    expect(app.calls).toHaveLength(0);
  });

  test("searches only the last text when typing is faster than the pause", () => {
    expect.assertions(1);
    using app = mount();
    app.type("p");
    jest.advanceTimersByTime(PAUSE - 1);
    app.type("pe");
    jest.advanceTimersByTime(PAUSE - 1);
    app.search("pea");
    expect(app.calls.map((call) => call.text)).toEqual(["pea"]);
  });

  test("shows the hits when the search lands", async () => {
    expect.assertions(1);
    using app = mount();
    app.search("pe");
    await app.calls[0].resolve([PEACHES, PEARS]);
    expect(app.options()).toEqual(["Peaches", "Pears"]);
  });

  test("shows the new name of a product a later search returns again", async () => {
    expect.assertions(1);
    using app = mount();
    app.search("pe");
    await app.calls[0].resolve([PEARS]);
    app.search("pea");
    await app.calls[1].resolve([{ id: PEARS.id, name: "Conference pears" }]);
    expect(app.options()).toEqual(["Conference pears"]);
  });

  test("marks itself loading as soon as the text changes", () => {
    expect.assertions(1);
    using app = mount();
    app.type("pe");
    expect(app.loading()).toBe(true);
  });

  test("the loading mark goes when the hits land", async () => {
    expect.assertions(1);
    using app = mount();
    app.search("pe");
    await app.calls[0].resolve([PEARS]);
    expect(app.loading()).toBe(false);
  });

  test("keeps the hits while the next search runs", async () => {
    expect.assertions(1);
    using app = mount();
    app.search("pe");
    await app.calls[0].resolve([PEARS]);
    app.search("pea");
    expect(app.options()).toEqual(["Pears"]);
  });

  test("the latest search wins when an older one lands after it", async () => {
    expect.assertions(1);
    // Its searches ignore the abort: only the typeahead drops a late outcome
    using app = mount({ honour: false });
    app.search("pe");
    app.search("pea");
    await app.calls[1].resolve([PEAS]);
    await app.calls[0].resolve([PEARS]);
    expect(app.options()).toEqual(["Peas"]);
  });

  test("aborts a superseded search", () => {
    expect.assertions(1);
    using app = mount();
    app.search("pe");
    app.search("pea");
    expect(app.calls.map((call) => call.abort.aborted)).toEqual([true, false]);
  });

  test("never shows a superseded search's AbortError", async () => {
    expect.assertions(1);
    // Its searches ignore the abort: only the typeahead drops a late outcome
    using app = mount({ honour: false });
    app.search("pe");
    app.search("pea");
    await app.calls[0].reject(new DOMException("aborted", "AbortError"));
    expect(app.status()).toBe("");
  });

  test("tells why a search failed", async () => {
    expect.assertions(1);
    using app = mount();
    app.search("pe");
    await app.calls[0].reject(new Error("service unavailable"));
    expect(app.status()).toBe("Search failed: service unavailable");
  });

  test("keeps the hits when a search fails", async () => {
    expect.assertions(1);
    using app = mount();
    app.search("pe");
    await app.calls[0].resolve([PEARS]);
    app.search("pea");
    await app.calls[1].reject(new Error("service unavailable"));
    expect(app.options()).toEqual(["Pears"]);
  });

  test("offers a retry when a search fails", async () => {
    expect.assertions(1);
    using app = mount();
    app.search("pe");
    await app.calls[0].reject(new Error("service unavailable"));
    expect(app.retry.hidden).toBe(false);
  });

  test("typing after a failure takes the message and the retry away", async () => {
    expect.assertions(1);
    using app = mount();
    app.search("pe");
    await app.calls[0].reject(new Error("service unavailable"));
    app.type("pea");
    expect([app.status(), app.retry.hidden]).toEqual(["", true]);
  });

  test("a retry searches the same text again", async () => {
    expect.assertions(1);
    using app = mount();
    app.search("pe");
    await app.calls[0].reject(new Error("service unavailable"));
    app.retry.click();
    jest.advanceTimersByTime(PAUSE);
    expect(app.calls.map((call) => call.text)).toEqual(["pe", "pe"]);
  });

  test("a retry shows the hits it kept again, with the focus in the box", async () => {
    expect.assertions(1);
    using app = mount();
    app.search("pe");
    await app.calls[0].resolve([PEARS]);
    app.search("pea");
    await app.calls[1].reject(new Error("service unavailable"));
    app.retry.focus();
    app.retry.click();
    expect([app.expanded(), document.activeElement === app.input]).toEqual([["true", false], true]);
  });

  test("pressing Retry keeps the focus in the box", () => {
    expect.assertions(1);
    using app = mount();
    const press = new window.MouseEvent("mousedown", { cancelable: true });
    app.retry.dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
  });

  test("shows a search that throws at once as failed", () => {
    expect.assertions(1);
    using app = mount({
      search: () => {
        throw new Error("bad query");
      },
    });
    app.search("pe");
    expect(app.status()).toBe("Search failed: bad query");
  });

  test("clearing the box clears the hits at once", async () => {
    expect.assertions(1);
    using app = mount();
    app.search("pe");
    await app.calls[0].resolve([PEARS]);
    app.type("");
    expect(app.options()).toEqual([]);
  });

  test("a search in flight when the box is cleared never shows its hits", async () => {
    expect.assertions(1);
    // Its searches ignore the abort: only the typeahead drops a late outcome
    using app = mount({ honour: false });
    app.search("pe");
    app.type("");
    await app.calls[0].resolve([PEARS]);
    expect(app.options()).toEqual([]);
  });

  test("a search still pausing when the box is cleared never starts", () => {
    expect.assertions(1);
    using app = mount();
    app.type("pe");
    app.type("");
    jest.advanceTimersByTime(PAUSE);
    expect(app.calls).toHaveLength(0);
  });

  test("spaces around the text start no new search", () => {
    expect.assertions(1);
    using app = mount();
    app.search("pe");
    app.search(" pe ");
    expect(app.calls).toHaveLength(1);
  });

  test.each([
    ["1 product", [PEARS]],
    ["2 products", [PEARS, PEAS]],
    ["No products", []],
  ])("says %p for what a search found", async (text, products) => {
    expect.assertions(1);
    using app = mount();
    app.search("pe");
    await app.calls[0].resolve(products);
    expect(app.status()).toBe(text);
  });
});

describe.serial("Typeahead: the active option", () => {
  test.each([
    [["ArrowDown"], "Peaches"],
    [["ArrowDown", "ArrowDown"], "Pears"],
    [["ArrowDown", "ArrowDown", "ArrowDown", "ArrowDown"], "Peaches"],
    [["ArrowUp"], "Peas"],
    [["ArrowDown", "ArrowUp"], "Peas"],
  ])("%p makes %s active", async (keys, name) => {
    expect.assertions(1);
    using app = mount();
    app.search("pe");
    await app.calls[0].resolve([PEACHES, PEARS, PEAS]);
    for (const key of keys) app.press(key);
    expect(app.active()).toEqual([name, [name]]);
  });

  test("with no hits, an arrow still moves the caret", () => {
    expect.assertions(1);
    using box = mount();
    const event = new window.KeyboardEvent("keydown", { key: "ArrowUp", cancelable: true });
    box.input.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  test("typing clears it", async () => {
    expect.assertions(1);
    using app = mount();
    app.search("pe");
    await app.calls[0].resolve([PEACHES, PEARS]);
    app.press("ArrowDown");
    app.type("pea");
    expect(app.active()).toEqual([undefined, []]);
  });

  // Chosen while the next search runs, over the hits it keeps
  test("stays on its row when the next hits still have its product", async () => {
    expect.assertions(1);
    using app = mount();
    app.search("pe");
    await app.calls[0].resolve([PEACHES, PEARS, PEAS]);
    app.search("pea");
    app.press("ArrowDown");
    app.press("ArrowDown");
    const row = document.querySelector("[aria-selected=true]");
    await app.calls[1].resolve([PEAS, PEARS]);
    expect([app.active(), document.querySelector("[aria-selected=true]") === row]).toEqual([
      ["Pears", ["Pears"]],
      true,
    ]);
  });

  test("goes when the next hits leave its product out", async () => {
    expect.assertions(1);
    using app = mount();
    app.search("pe");
    await app.calls[0].resolve([PEACHES, PEARS]);
    app.search("pea");
    app.press("ArrowDown");
    await app.calls[1].resolve([PEARS]);
    expect(app.active()).toEqual([undefined, []]);
  });
});

describe.serial("Typeahead: choosing", () => {
  test("Enter chooses the active product", async () => {
    expect.assertions(1);
    using app = mount();
    app.search("pe");
    await app.calls[0].resolve([PEACHES, PEARS]);
    app.press("ArrowDown");
    app.press("Enter");
    expect(app.chosen).toEqual(["Peaches"]);
  });

  test("clicking an option chooses its product", async () => {
    expect.assertions(1);
    using app = mount();
    app.search("pe");
    await app.calls[0].resolve([PEACHES, PEARS]);
    (app.parent.querySelectorAll("[role=option]")[1] as HTMLElement).click();
    expect(app.chosen).toEqual(["Pears"]);
  });

  test("chooses the product as the latest search returned it", async () => {
    expect.assertions(1);
    using box = mount();
    box.search("pea");
    await box.calls[0].resolve([PEACHES]);
    box.search("peac");
    await box.calls[1].resolve([{ ...PEACHES, name: "Peaches, sliced" }]);
    box.press("ArrowDown");
    box.press("Enter");
    expect(box.chosen).toStrictEqual(["Peaches, sliced"]);
  });

  test("Enter with no active option chooses nothing", async () => {
    expect.assertions(1);
    using app = mount();
    app.search("pe");
    await app.calls[0].resolve([PEACHES, PEARS]);
    app.press("Enter");
    expect(app.chosen).toEqual([]);
  });

  test("Enter that ends an IME composition chooses nothing", async () => {
    expect.assertions(1);
    using app = mount();
    app.search("pe");
    await app.calls[0].resolve([PEACHES, PEARS]);
    app.press("ArrowDown");
    app.press("Enter", true);
    expect(app.chosen).toEqual([]);
  });

  test("a choice empties the box and the listbox", async () => {
    expect.assertions(1);
    using app = mount();
    app.search("pe");
    await app.calls[0].resolve([PEACHES, PEARS]);
    app.press("ArrowDown");
    app.press("Enter");
    expect([app.input.value, app.options()]).toEqual(["", []]);
  });
});

describe.serial("Typeahead: the listbox", () => {
  test("shows once a search finds products", async () => {
    expect.assertions(1);
    using app = mount();
    app.search("pe");
    await app.calls[0].resolve([PEARS]);
    expect(app.expanded()).toEqual(["true", false]);
  });

  test("stays hidden while a search finds nothing", async () => {
    expect.assertions(1);
    using app = mount();
    app.search("pe");
    await app.calls[0].resolve([]);
    expect(app.expanded()).toEqual(["false", true]);
  });

  test("Escape hides it", async () => {
    expect.assertions(1);
    using app = mount();
    app.search("pe");
    await app.calls[0].resolve([PEARS]);
    app.press("Escape");
    expect(app.expanded()).toEqual(["false", true]);
  });

  test("hiding it clears the active option", async () => {
    expect.assertions(1);
    using app = mount();
    app.search("pe");
    await app.calls[0].resolve([PEARS]);
    app.press("ArrowDown");
    app.press("Escape");
    expect(app.active()).toEqual([undefined, []]);
  });

  test("Escape while it is hidden empties the box", async () => {
    expect.assertions(1);
    using app = mount();
    app.search("pe");
    await app.calls[0].resolve([PEARS]);
    app.press("Escape");
    app.press("Escape");
    expect([app.input.value, app.options()]).toEqual(["", []]);
  });

  test("ArrowDown shows it again", async () => {
    expect.assertions(1);
    using app = mount();
    app.search("pe");
    await app.calls[0].resolve([PEARS]);
    app.press("Escape");
    app.press("ArrowDown");
    expect(app.expanded()).toEqual(["true", false]);
  });

  test("leaving the box hides it", async () => {
    expect.assertions(1);
    using app = mount();
    app.input.focus();
    app.search("pe");
    await app.calls[0].resolve([PEARS]);
    app.input.blur();
    expect(app.expanded()).toEqual(["false", true]);
  });
});

describe.serial("Typeahead: in a list of its own", () => {
  test("a click on the listbox but on no option chooses nothing", async () => {
    expect.assertions(1);
    using app = mount();
    const item = document.createElement("li");
    app.parent.replaceWith(item);
    item.append(app.parent);
    app.search("pe");
    await app.calls[0].resolve([PEARS]);
    const [listbox] = app.parent.getElementsByTagName("ul");
    listbox.click();
    item.remove();
    expect([app.options(), app.input.value]).toEqual([["Pears"], "pe"]);
  });
});

describe.serial("Typeahead: disposal", () => {
  test("aborts the search in flight", () => {
    expect.assertions(1);
    using app = mount();
    app.search("pe");
    app.dispose();
    expect(app.calls[0].abort.aborted).toBe(true);
  });

  test("cancels a search still pausing", () => {
    expect.assertions(1);
    using app = mount();
    app.type("pe");
    app.dispose();
    jest.advanceTimersByTime(PAUSE);
    expect(app.calls).toHaveLength(0);
  });

  test("removes the typeahead and leaves the parent as it was", () => {
    expect.assertions(1);
    using app = mount();
    app.search("pe");
    app.dispose();
    expect(app.parent.outerHTML).toBe("<div></div>");
  });
});
