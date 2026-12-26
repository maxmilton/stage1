// The cart without a page: its operations, what it keeps in storage, and how it follows the other
// tabs and pages. Each test keeps its cart in a happy-dom Storage of its own; another tab is one
// that writes there and fires the storage event. A cart is followed before it is used, as each
// island follows it as it mounts.

import { describe, expect, test } from "bun:test";
import { createCart, type Line, type Product, type StorageAccess } from "./cart.ts";

const KEY = "storefront:cart";
const TEA: Product = { id: "green-tea", name: "Green tea", price: 1250 };
const HONEY: Product = { id: "honey", name: "Honey", price: 640 };
const MUG: Product = { id: "mug", name: "Mug", price: 1400 };

/** happy-dom's storage, keeping `text` under the cart's key, as an earlier page left it. */
const keeping = (text?: string): (() => Storage) => {
  const storage = new window.Storage();
  if (text !== undefined) storage.setItem(KEY, text);
  return () => storage;
};

/** happy-dom's storage, keeping `lines` as the cart writes them. */
const holding = (...lines: Line[]) => keeping(JSON.stringify(lines));

/** Another tab changed the cart, or cleared the storage (`key` null). */
const otherTab = (key: string | null = KEY): void => {
  window.dispatchEvent(new window.StorageEvent("storage", { key }));
};

/** Back brought the page out of the back/forward cache, where it heard no storage event. */
const shownAgain = (persisted = true): void => {
  // happy-dom 21's PageTransitionEvent is an Event without persisted
  window.dispatchEvent(Object.assign(new window.Event("pageshow"), { persisted }));
};

/** The cart `storage` keeps, followed until the end of the block (`using`). */
const followed = (storage: StorageAccess) => {
  const cart = createCart(storage);
  const release = cart.follow();
  return { cart, [Symbol.dispose]: release };
};

/** Each line as `[id, quantity]`. */
const shown = (lines: readonly Line[]): [string, number][] =>
  lines.map(({ id, quantity }) => [id, quantity]);

// Serial: the carts listen on the one window
describe.serial("cart", () => {
  describe("operations", () => {
    test("add puts a new product at the end, one of it", () => {
      expect.assertions(1);
      using page = followed(holding({ ...TEA, quantity: 2 }));
      page.cart.add(HONEY);
      expect(page.cart.lines.v).toStrictEqual([
        { ...TEA, quantity: 2 },
        { ...HONEY, quantity: 1 },
      ]);
    });

    test("add of a product in the cart adds one to its line, in its place", () => {
      expect.assertions(1);
      using page = followed(keeping());
      page.cart.add(TEA);
      page.cart.add(HONEY);
      page.cart.add(MUG);
      page.cart.add(HONEY);
      expect(shown(page.cart.lines.v)).toStrictEqual([
        ["green-tea", 1],
        ["honey", 2],
        ["mug", 1],
      ]);
    });

    test("add takes the name and price the product shows now", () => {
      expect.assertions(1);
      using page = followed(holding({ ...TEA, price: 1100, quantity: 1 }));
      page.cart.add(TEA);
      expect(page.cart.lines.v).toStrictEqual([{ ...TEA, quantity: 2 }]);
    });

    test("add stops at 99", () => {
      expect.assertions(1);
      using page = followed(holding({ ...TEA, quantity: 99 }));
      page.cart.add(TEA);
      expect(shown(page.cart.lines.v)).toStrictEqual([["green-tea", 99]]);
    });

    test("setQuantity changes its line alone", () => {
      expect.assertions(1);
      using page = followed(
        holding({ ...TEA, quantity: 1 }, { ...HONEY, quantity: 1 }, { ...MUG, quantity: 1 }),
      );
      page.cart.setQuantity("honey", 5);
      expect(shown(page.cart.lines.v)).toStrictEqual([
        ["green-tea", 1],
        ["honey", 5],
        ["mug", 1],
      ]);
    });

    test("setQuantity of a product not in the cart changes nothing", () => {
      expect.assertions(1);
      using page = followed(holding({ ...TEA, quantity: 1 }, { ...MUG, quantity: 1 }));
      page.cart.setQuantity("honey", 5);
      expect(shown(page.cart.lines.v)).toStrictEqual([
        ["green-tea", 1],
        ["mug", 1],
      ]);
    });

    test("remove takes its line alone", () => {
      expect.assertions(1);
      using page = followed(
        holding({ ...TEA, quantity: 1 }, { ...HONEY, quantity: 1 }, { ...MUG, quantity: 1 }),
      );
      page.cart.remove("honey");
      expect(shown(page.cart.lines.v)).toStrictEqual([
        ["green-tea", 1],
        ["mug", 1],
      ]);
    });
  });

  describe("storage", () => {
    test("holds each line's id, name, price, and quantity under storefront:cart", () => {
      expect.assertions(1);
      const storage = keeping();
      using page = followed(storage);
      page.cart.add(TEA);
      page.cart.add(HONEY);
      page.cart.add(HONEY);
      expect(JSON.parse(storage().getItem(KEY)!)).toStrictEqual([
        { id: "green-tea", name: "Green tea", price: 1250, quantity: 1 },
        { id: "honey", name: "Honey", price: 640, quantity: 2 },
      ]);
    });

    test("is what the next page's cart starts with", () => {
      expect.assertions(1);
      const storage = keeping();
      {
        using page = followed(storage);
        page.cart.add(TEA);
        page.cart.add(MUG);
        page.cart.setQuantity("mug", 3);
      }
      using next = followed(storage);
      expect(next.cart.lines.v).toStrictEqual([
        { ...TEA, quantity: 1 },
        { ...MUG, quantity: 3 },
      ]);
    });

    test("is not read before the first follow", () => {
      expect.assertions(1);
      let reads = 0;
      const storage = keeping();
      createCart(() => {
        reads++;
        return storage();
      });
      expect(reads).toBe(0);
    });

    test("is not written before the first change, so data it cannot read stays", () => {
      expect.assertions(1);
      const storage = keeping("not JSON");
      using _ = followed(storage);
      expect(storage().getItem(KEY)).toBe("not JSON");
    });

    test.each(["not JSON", "{}", "null", '"green-tea"'])(
      "holding %p, the cart is empty",
      (text) => {
        expect.assertions(1);
        using page = followed(keeping(text));
        expect(page.cart.lines.v).toStrictEqual([]);
      },
    );

    test("entries it cannot read are left out", () => {
      expect.assertions(1);
      using page = followed(
        keeping(
          JSON.stringify([
            { ...TEA, quantity: 1 },
            null,
            { ...HONEY, quantity: 0 },
            { ...HONEY, quantity: 1.5 },
            { ...HONEY, price: "6.40", quantity: 1 },
            { ...HONEY, price: -1, quantity: 1 },
            { id: 7, name: "Mug", price: 1400, quantity: 1 },
            { id: "mug", price: 1400, quantity: 1 },
            { ...MUG, quantity: 2 },
          ]),
        ),
      );
      expect(shown(page.cart.lines.v)).toStrictEqual([
        ["green-tea", 1],
        ["mug", 2],
      ]);
    });

    test("a product's second line is left out", () => {
      expect.assertions(1);
      using page = followed(holding({ ...TEA, quantity: 2 }, { ...TEA, quantity: 5 }));
      expect(shown(page.cart.lines.v)).toStrictEqual([["green-tea", 2]]);
    });

    test("a quantity over 99 counts 99", () => {
      expect.assertions(1);
      using page = followed(holding({ ...TEA, quantity: 150 }));
      expect(shown(page.cart.lines.v)).toStrictEqual([["green-tea", 99]]);
    });

    test("full, the cart still takes an Add", () => {
      expect.assertions(1);
      using page = followed(() => ({
        getItem: () => null,
        setItem: () => {
          throw new window.DOMException("full", "QuotaExceededError");
        },
      }));
      page.cart.add(TEA);
      expect(shown(page.cart.lines.v)).toStrictEqual([["green-tea", 1]]);
    });

    test("blocked, the cart still takes an Add", () => {
      expect.assertions(1);
      // As a browser blocking site data does: reading localStorage throws
      using page = followed(() => {
        throw new window.DOMException("blocked", "SecurityError");
      });
      page.cart.add(TEA);
      expect(shown(page.cart.lines.v)).toStrictEqual([["green-tea", 1]]);
    });
  });

  describe("another tab", () => {
    test("changing the cart changes it here", () => {
      expect.assertions(1);
      const storage = keeping();
      using page = followed(storage);
      page.cart.add(TEA);
      storage().setItem(
        KEY,
        JSON.stringify([
          { ...TEA, quantity: 1 },
          { ...MUG, quantity: 4 },
        ]),
      );
      otherTab();
      expect(shown(page.cart.lines.v)).toStrictEqual([
        ["green-tea", 1],
        ["mug", 4],
      ]);
    });

    test("clearing the storage empties the cart", () => {
      expect.assertions(1);
      const storage = keeping();
      using page = followed(storage);
      page.cart.add(TEA);
      storage().clear();
      otherTab(null);
      expect(page.cart.lines.v).toStrictEqual([]);
    });

    test("writing another key changes nothing", () => {
      expect.assertions(1);
      const storage = holding({ ...TEA, quantity: 1 });
      using page = followed(storage);
      const before = page.cart.lines.v;
      storage().setItem(KEY, "[]");
      otherTab("elsewhere");
      expect(page.cart.lines.v).toBe(before);
    });

    test("does not get its change written back", () => {
      expect.assertions(1);
      const storage = keeping();
      using page = followed(storage);
      page.cart.add(TEA);
      const text = JSON.stringify([{ ...MUG, quantity: 1 }], null, 1);
      storage().setItem(KEY, text);
      otherTab();
      expect(storage().getItem(KEY)).toBe(text);
    });

    test("is not followed before follow", () => {
      expect.assertions(1);
      const storage = keeping();
      const cart = createCart(storage);
      storage().setItem(KEY, JSON.stringify([{ ...MUG, quantity: 1 }]));
      otherTab();
      expect(cart.lines.v).toStrictEqual([]);
    });

    test.each([
      ["a storage event", otherTab],
      ["Back from the back/forward cache", shownAgain],
    ])("after the last release, %s reads nothing", (_, event) => {
      expect.assertions(1);
      const storage = holding({ ...TEA, quantity: 1 });
      const cart = createCart(storage);
      const first = cart.follow();
      const second = cart.follow();
      first();
      second();
      storage().setItem(KEY, JSON.stringify([{ ...MUG, quantity: 1 }]));
      event();
      expect(shown(cart.lines.v)).toStrictEqual([["green-tea", 1]]);
    });

    test("is followed while one follower is left", () => {
      expect.assertions(1);
      const storage = holding({ ...TEA, quantity: 1 });
      const cart = createCart(storage);
      const first = cart.follow();
      using _ = { [Symbol.dispose]: cart.follow() };
      first();
      storage().setItem(KEY, JSON.stringify([{ ...MUG, quantity: 1 }]));
      otherTab();
      expect(shown(cart.lines.v)).toStrictEqual([["mug", 1]]);
    });

    test("a change made while nothing followed shows when something follows again", () => {
      expect.assertions(1);
      const storage = holding({ ...TEA, quantity: 1 });
      const cart = createCart(storage);
      cart.follow()();
      storage().setItem(KEY, JSON.stringify([{ ...MUG, quantity: 1 }]));
      otherTab();
      using _ = { [Symbol.dispose]: cart.follow() };
      expect(shown(cart.lines.v)).toStrictEqual([["mug", 1]]);
    });

    test("its change is read once, however many islands follow", () => {
      expect.assertions(1);
      const storage = keeping();
      let reads = 0;
      const cart = createCart(() => ({
        getItem: (key) => {
          reads++;
          return storage().getItem(key);
        },
        setItem: (key, value) => {
          storage().setItem(key, value);
        },
      }));
      const releases = [cart.follow(), cart.follow()];
      using _ = {
        [Symbol.dispose]: () => {
          for (const release of releases) release();
        },
      };
      reads = 0;
      otherTab();
      expect(reads).toBe(1);
    });
  });

  describe("pageshow", () => {
    test("from the back/forward cache, reads what another tab changed meanwhile", () => {
      expect.assertions(1);
      const storage = holding({ ...TEA, quantity: 1 });
      using page = followed(storage);
      storage().setItem(KEY, JSON.stringify([{ ...MUG, quantity: 1 }]));
      shownAgain();
      expect(shown(page.cart.lines.v)).toStrictEqual([["mug", 1]]);
    });

    test("as the page loads, reads nothing again", () => {
      expect.assertions(1);
      using page = followed(holding({ ...TEA, quantity: 1 }));
      const before = page.cart.lines.v;
      shownAgain(false);
      expect(page.cart.lines.v).toBe(before);
    });
  });
});
