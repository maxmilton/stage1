// The islands over the pages as served: index.html's and cart.html's own <body>, read from the
// files, so the tests fail when the markup and the islands part ways. Each page mounts the islands
// its entries mount, on one cart, as storefront.ts makes it. happy-dom has no second tab, history,
// or script-less page: storefront.e2e.ts shows those in browsers.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { ONCLICK } from "stage1/lite";
import { type Cart, createCart, type Line, type StorageAccess } from "./cart.ts";
import { CartCount } from "./count.ts";
import { CartLines } from "./lines.ts";
import { Shelf } from "./shelf.ts";

const KEY = "storefront:cart";

/** A page's header and main, as served. */
const served = (file: string): string =>
  /<header>[^]*<\/main>/u.exec(readFileSync(`${import.meta.dir}/${file}`, "utf8"))![0];
const SHOP = served("index.html");
const CART = served("cart.html");

/** What `selector` finds in `page` as served, as HTML. */
const asServed = (page: string, selector: string): string => {
  const template = document.createElement("template");
  template.innerHTML = page;
  return template.content.querySelector(selector)!.outerHTML;
};

const TEA: Line = { id: "green-tea", name: "Green tea", price: 1250, quantity: 1 };
const HONEY: Line = { id: "honey", name: "Honey", price: 640, quantity: 1 };
const MUG: Line = { id: "mug", name: "Mug", price: 1400, quantity: 1 };
const TEAPOT: Line = { id: "teapot", name: "Teapot", price: 3400, quantity: 1 };

/** happy-dom's storage, keeping `lines` as the cart writes them. */
const holding = (...lines: Line[]): (() => Storage) => {
  const storage = new window.Storage();
  if (lines.length > 0) storage.setItem(KEY, JSON.stringify(lines));
  return () => storage;
};

/** Another tab stored `lines`. */
const otherTab = (storage: StorageAccess, ...lines: Line[]): void => {
  storage().setItem(KEY, JSON.stringify(lines));
  window.dispatchEvent(new window.StorageEvent("storage", { key: KEY }));
};

const find = <T extends HTMLElement = HTMLElement>(selector: string): T => {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`nothing matches ${selector}`);
  return found;
};
const labelled = <T extends HTMLElement = HTMLElement>(label: string) =>
  find<T>(`[aria-label="${label}"]`);
const field = (name: string) => labelled<HTMLInputElement>(`Quantity of ${name}`);

/** What the header's cart link reads, or undefined while its count is hidden. */
const count = (): string | undefined =>
  find(".count").hidden ? undefined : find(".cart-link").textContent;
/** What the cart page's summary says. */
const summary = (): string => find(".summary").textContent;
/** A product's status on the shop page. */
const status = (id: string): string => find(`#${id} [role=status]`).textContent;
/** Each line on the cart page as shown: its product, quantity, and total. */
const lines = (): string[][] =>
  Array.from(document.querySelectorAll(".lines > li"), (li) => [
    li.querySelector("a")!.textContent,
    li.querySelector("input")!.value,
    li.querySelector("span")!.textContent,
  ]);
/** The labels of what has the focus. */
const focused = (): string | null | undefined =>
  document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent;

/** Types `text` into a product's quantity field, as one input. */
const type = (name: string, text: string): void => {
  field(name).value = text;
  field(name).dispatchEvent(new window.Event("input", { bubbles: true }));
};

/**
 * The page `html` as served, its cart in `storage`, with `islands` mounted on it as its entries
 * mount them. Each unmount runs at most once; all left run at the end of the block (`using`).
 */
const visit = (
  html: string,
  storage: StorageAccess,
  ...islands: ((cart: Cart) => () => void)[]
) => {
  document.body.innerHTML = html;
  const cart = createCart(storage);
  const unmounts = islands.map((island) => island(cart));
  return {
    cart,
    /** Unmounts the `index`th island. */
    unmount: (index: number): void => {
      unmounts[index]();
      unmounts[index] = () => {};
    },
    [Symbol.dispose]: (): void => {
      for (const unmount of unmounts) unmount();
      // Also what a broken unmount left, which the next test would find first
      document.body.textContent = "";
    },
  };
};

// Each mounted as its entry mounts it
const countIsland = (cart: Cart) => CartCount(find(".cart-link .count"), cart);
const shelfIsland = (cart: Cart) => Shelf(find(".products"), cart);
const linesIsland = (cart: Cart) => CartLines(find("main"), cart);

/** The shop page: the header's count and the shelf. */
const shop = (storage: StorageAccess = holding()) => visit(SHOP, storage, countIsland, shelfIsland);
/** The cart page: the header's count and the lines. */
const cartPage = (storage: StorageAccess = holding()) =>
  visit(CART, storage, countIsland, linesIsland);

// Serial: the tests share the document, its focus, and the window
describe.serial("storefront", () => {
  describe("the shop page", () => {
    test("shows Add to cart on each product", () => {
      expect.assertions(1);
      using _ = shop();
      expect(
        Array.from(document.querySelectorAll(".buy:not([hidden]) button"), (button) =>
          button.getAttribute("aria-label"),
        ),
      ).toStrictEqual([
        "Add to cart: Green tea",
        "Add to cart: Black tea",
        "Add to cart: Honey",
        "Add to cart: Mug",
        "Add to cart: Teapot",
      ]);
    });

    test("an Add shows in the product's status and in the header's count", () => {
      expect.assertions(1);
      using _ = shop();
      labelled("Add to cart: Honey").click();
      expect([status("honey"), count()]).toStrictEqual(["1 in your cart", "Cart (1 item)"]);
    });

    test("an Add puts the product in the cart with the name and price the page shows", () => {
      expect.assertions(1);
      using page = shop();
      labelled("Add to cart: Black tea").click();
      expect(page.cart.lines.v).toStrictEqual([
        { id: "black-tea", name: "Black tea", price: 975, quantity: 1 },
      ]);
    });

    test("a second Add of a product counts two of it", () => {
      expect.assertions(1);
      using _ = shop();
      labelled("Add to cart: Honey").click();
      labelled("Add to cart: Honey").click();
      expect(status("honey")).toBe("2 in your cart");
    });

    test("the header counts items, not lines", () => {
      expect.assertions(1);
      using _ = shop();
      labelled("Add to cart: Green tea").click();
      labelled("Add to cart: Honey").click();
      labelled("Add to cart: Green tea").click();
      expect(count()).toBe("Cart (3 items)");
    });

    test("an Add rewrites no other product's status", () => {
      expect.assertions(1);
      using _ = shop(holding({ ...TEA, quantity: 2 }, MUG));
      const observer = new window.MutationObserver(() => {});
      observer.observe(find(".products"), { characterData: true, childList: true, subtree: true });
      labelled("Add to cart: Honey").click();
      const records = observer.takeRecords();
      observer.disconnect();
      expect([
        ...new Set(
          records.map(
            ({ target }) =>
              (target.nodeType === 1 ? (target as Element) : target.parentElement!).closest("li")!
                .id,
          ),
        ),
      ]).toStrictEqual(["honey"]);
    });

    test("shows what the cart held when the page opened", () => {
      expect.assertions(1);
      using _ = shop(holding({ ...TEA, quantity: 2 }, MUG));
      expect([status("green-tea"), status("honey"), status("mug"), count()]).toStrictEqual([
        "2 in your cart",
        "",
        "1 in your cart",
        "Cart (3 items)",
      ]);
    });

    test("its islands adopt the served markup: they add and remove no element", () => {
      expect.assertions(1);
      const observer = new window.MutationObserver(() => {});
      // Mounted first: watches the page as served, before the islands
      const watch = () => {
        observer.observe(document.body, { childList: true, subtree: true });
        return () => {
          observer.disconnect();
        };
      };
      using _ = visit(SHOP, holding(TEA, MUG), watch, countIsland, shelfIsland);
      // Where an element came or went
      const places = observer
        .takeRecords()
        .filter(({ addedNodes, removedNodes }) =>
          [...addedNodes, ...removedNodes].some((node) => node.nodeType === 1),
        )
        .map(({ target }) => target.nodeName);
      expect(places).toStrictEqual([]);
    });

    test("an empty cart counts 0", () => {
      expect.assertions(1);
      using _ = shop();
      expect(count()).toBe("Cart (0 items)");
    });

    test("another tab removing a product's line clears its status", () => {
      expect.assertions(1);
      const storage = holding(TEA, HONEY);
      using _ = shop(storage);
      otherTab(storage, TEA);
      expect(status("honey")).toBe("");
    });
  });

  describe("the cart page", () => {
    test("shows the cart, and hides the note that it takes a script", () => {
      expect.assertions(1);
      using _ = cartPage(holding(TEA));
      expect([find(".needs-script").hidden, find(".cart").hidden]).toStrictEqual([true, false]);
    });

    test("lists each line in the order added: its product, quantity, and total", () => {
      expect.assertions(1);
      using _ = cartPage(holding({ ...TEA, quantity: 2 }, HONEY, { ...MUG, quantity: 3 }));
      expect(lines()).toStrictEqual([
        ["Green tea", "2", "$25.00"],
        ["Honey", "1", "$6.40"],
        ["Mug", "3", "$42.00"],
      ]);
    });

    test("totals the lines", () => {
      expect.assertions(1);
      using _ = cartPage(holding({ ...TEA, quantity: 2 }, HONEY));
      expect(summary()).toBe("Total: $31.40");
    });

    test("a product's name links to it on the shop page", () => {
      expect.assertions(1);
      using _ = cartPage(holding(TEA, HONEY));
      expect(
        Array.from(document.querySelectorAll(".lines a"), (link) => link.getAttribute("href")),
      ).toStrictEqual(["./#green-tea", "./#honey"]);
    });

    test("an empty cart says so", () => {
      expect.assertions(1);
      using _ = cartPage();
      expect(summary()).toBe("Your cart is empty.");
    });

    test("typing a quantity repaints its line, the total, and the header's count", () => {
      expect.assertions(1);
      using _ = cartPage(holding(TEA, HONEY, MUG));
      type("Honey", "4");
      expect([lines()[1], summary(), count()]).toStrictEqual([
        ["Honey", "4", "$25.60"],
        "Total: $52.10",
        "Cart (6 items)",
      ]);
    });

    test.each(["", "0", "-2", "2.5", "two"])("typing %p changes nothing", (text) => {
      expect.assertions(1);
      using _ = cartPage(holding(TEA, { ...HONEY, quantity: 2 }, MUG));
      type("Honey", text);
      expect([lines()[1][2], count()]).toStrictEqual(["$12.80", "Cart (4 items)"]);
    });

    test("more than 99 counts 99", () => {
      expect.assertions(1);
      using _ = cartPage(holding(TEA, HONEY, MUG));
      type("Honey", "150");
      expect(count()).toBe("Cart (101 items)");
    });

    test("a field left asking for no quantity shows its line's again", () => {
      expect.assertions(1);
      using _ = cartPage(holding(TEA, { ...HONEY, quantity: 2 }, MUG));
      type("Honey", "");
      field("Honey").dispatchEvent(new window.Event("change", { bubbles: true }));
      expect(field("Honey").value).toBe("2");
    });

    test("Remove takes its line", () => {
      expect.assertions(1);
      using _ = cartPage(holding(TEA, HONEY, MUG));
      labelled("Remove Honey").click();
      expect(lines().map(([name]) => name)).toStrictEqual(["Green tea", "Mug"]);
    });

    test("Remove of the only line says the cart is empty", () => {
      expect.assertions(1);
      using _ = cartPage(holding(HONEY));
      labelled("Remove Honey").click();
      expect(summary()).toBe("Your cart is empty.");
    });

    test("a click on a line's total is ignored", () => {
      expect.assertions(1);
      using _ = cartPage(holding(TEA, HONEY));
      // happy-dom reports a listener's throw as the window's error event, not to click()
      const errors: string[] = [];
      const caught = (event: ErrorEvent): void => {
        errors.push(event.message);
      };
      window.addEventListener("error", caught);
      find(".lines li > span").click();
      window.removeEventListener("error", caught);
      expect([lines().map(([name]) => name), errors]).toStrictEqual([["Green tea", "Honey"], []]);
    });

    test("Remove moves the focus to the next line's Remove", () => {
      expect.assertions(1);
      // Not the last line after it: "the next" and "the last" would pass alike
      using _ = cartPage(holding(TEA, HONEY, MUG, TEAPOT));
      labelled("Remove Honey").focus();
      labelled("Remove Honey").click();
      expect(focused()).toBe("Remove Mug");
    });

    test("Remove of the last line moves the focus to the line before's Remove", () => {
      expect.assertions(1);
      using _ = cartPage(holding(TEA, HONEY, MUG));
      labelled("Remove Mug").focus();
      labelled("Remove Mug").click();
      expect(focused()).toBe("Remove Honey");
    });

    test("Remove of the only line moves the focus to the heading", () => {
      expect.assertions(1);
      using _ = cartPage(holding(HONEY));
      labelled("Remove Honey").focus();
      labelled("Remove Honey").click();
      expect(focused()).toBe("Your cart");
    });

    test("another tab removing the line being typed in moves the focus to the next line's field", () => {
      expect.assertions(1);
      const storage = holding(TEA, HONEY, MUG, TEAPOT);
      using _ = cartPage(storage);
      field("Honey").focus();
      otherTab(storage, TEA, MUG, TEAPOT);
      expect(focused()).toBe("Quantity of Mug");
    });

    test("shown again from the back/forward cache, an unchanged cart's total is not said again", () => {
      expect.assertions(1);
      using _ = cartPage(holding(TEA, HONEY));
      const observer = new window.MutationObserver(() => {});
      observer.observe(find(".summary"), { characterData: true, childList: true, subtree: true });
      // happy-dom 21's PageTransitionEvent is an Event without persisted
      window.dispatchEvent(Object.assign(new window.Event("pageshow"), { persisted: true }));
      const records = observer.takeRecords();
      observer.disconnect();
      expect(records).toHaveLength(0);
    });

    test("another tab's change to another line leaves a field being typed in as typed", () => {
      expect.assertions(1);
      const storage = holding(TEA, HONEY, MUG);
      using _ = cartPage(storage);
      field("Honey").value = "3"; // typed, with no input yet
      otherTab(storage, { ...TEA, quantity: 5 }, HONEY, MUG);
      expect(field("Honey").value).toBe("3");
    });
  });

  describe("each island on its own", () => {
    test("the count follows another tab", () => {
      expect.assertions(1);
      const storage = holding(TEA);
      using _ = visit(SHOP, storage, countIsland);
      otherTab(storage, { ...TEA, quantity: 4 });
      expect(count()).toBe("Cart (4 items)");
    });

    test("the shelf follows another tab", () => {
      expect.assertions(1);
      const storage = holding(TEA);
      using _ = visit(SHOP, storage, shelfIsland);
      otherTab(storage, { ...TEA, quantity: 4 });
      expect(status("green-tea")).toBe("4 in your cart");
    });

    test("a renamed product keeps its row and updates both control labels", () => {
      expect.assertions(3);
      const storage = holding(TEA);
      using _ = visit(CART, storage, linesIsland);
      const input = field(TEA.name);
      const remove = labelled("Remove Green tea");
      otherTab(storage, { ...TEA, name: "Sencha", price: 1400 });
      expect(lines()).toStrictEqual([["Sencha", "1", "$14.00"]]);
      expect(field("Sencha")).toBe(input);
      expect(labelled("Remove Sencha")).toBe(remove);
    });

    test("the lines follow another tab", () => {
      expect.assertions(1);
      const storage = holding(TEA);
      using _ = visit(CART, storage, linesIsland);
      otherTab(storage, { ...TEA, quantity: 4 });
      expect(lines()).toStrictEqual([["Green tea", "4", "$50.00"]]);
    });
  });

  test.each([
    { name: "shop", open: () => shop() },
    { name: "cart", open: () => cartPage() },
  ])("the $name page's islands call no [ONCLICK] outside them", ({ open }) => {
    expect.assertions(1);
    using _ = open();
    let calls = 0;
    find("h1")[ONCLICK] = () => {
      calls++;
    };
    find("h1").click();
    expect(calls).toBe(0);
  });

  describe("unmounting", () => {
    test("after an Add, the count is as served", () => {
      expect.assertions(1);
      using page = shop();
      labelled("Add to cart: Honey").click();
      page.unmount(0);
      expect(find(".count").outerHTML).toBe(asServed(SHOP, ".count"));
    });

    test("the count stops following the cart", () => {
      expect.assertions(1);
      using page = shop();
      page.unmount(0);
      page.cart.add(TEA);
      expect(find(".count").outerHTML).toBe(asServed(SHOP, ".count"));
    });

    test("after an Add, the shelf is as served", () => {
      expect.assertions(1);
      using page = shop();
      labelled("Add to cart: Honey").click();
      page.unmount(1);
      expect(find(".products").outerHTML).toBe(asServed(SHOP, ".products"));
    });

    test("the shelf stops answering Add", () => {
      expect.assertions(1);
      using page = shop();
      page.unmount(1);
      labelled("Add to cart: Honey").click();
      expect(page.cart.lines.v).toStrictEqual([]);
    });

    test("the shelf stops following the cart", () => {
      expect.assertions(1);
      using page = shop();
      page.unmount(1);
      page.cart.add(HONEY);
      expect(status("honey")).toBe("");
    });

    test("the lines leave the cart page as served", () => {
      expect.assertions(1);
      using page = cartPage(holding(TEA, HONEY));
      page.unmount(1);
      expect(find("main").outerHTML).toBe(asServed(CART, "main"));
    });

    test("the lines stop following the cart", () => {
      expect.assertions(1);
      using page = cartPage(holding(TEA));
      page.unmount(1);
      page.cart.add(HONEY);
      expect(lines()).toStrictEqual([]);
    });

    test.each([
      ["shop", SHOP, shelfIsland],
      ["cart", CART, linesIsland],
    ] as const)("the %s page's islands stop following the other tabs", (_, html, island) => {
      expect.assertions(1);
      const storage = holding(TEA);
      using page = visit(html, storage, countIsland, island);
      page.unmount(0);
      page.unmount(1);
      otherTab(storage, MUG);
      expect(page.cart.lines.v.map(({ id }) => id)).toStrictEqual(["green-tea"]);
    });
  });
});
