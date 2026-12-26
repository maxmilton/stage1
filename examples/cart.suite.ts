// The behaviour both carts promise, whatever their tier: driven only through the DOM, and
// checked only after each action has settled (the tiers differ in how often and in which order
// they repaint, never in what the page ends up showing).

import { describe, expect, test } from "bun:test";

interface Product {
  readonly name: string;
  readonly price: number;
}

interface Line {
  readonly product: Product;
  readonly quantity: number;
}

/** Mounts a shop of `products` in `parent`, its cart holding `saved`, and returns its unmount. */
type Mount = (parent: Element, products: readonly Product[], saved: readonly Line[]) => () => void;

const TEA: Product = { name: "Green tea", price: 1250 };
const MUG: Product = { name: "Mug", price: 1400 };
const POT: Product = { name: "Teapot", price: 3400 };

export const cartSuite = (mount: Mount): void => {
  /**
   * A shop whose cart holds `saved`, in the document (focus needs it), unmounted at the end of the
   * block (`using`).
   */
  const mounted = (...saved: Line[]) => {
    const parent = document.createElement("main");
    document.body.append(parent);
    const unmount = mount(parent, [TEA, MUG, POT], saved);
    const find = (selector: string): HTMLElement => {
      const element = parent.querySelector<HTMLElement>(selector);
      if (!element) throw new Error(`nothing matches ${selector}`);
      return element;
    };
    const removeButton = (product: Product) => find(`[aria-label="Remove one ${product.name}"]`);
    const empty = Array.prototype.find.call(
      parent.getElementsByTagName("p"),
      (paragraph: Element) => paragraph.textContent === "Your cart is empty.",
    ) as HTMLElement | undefined;
    if (!empty) throw new Error("no empty state");
    return {
      parent,
      add: (product: Product): void => {
        find(`[aria-label="Add ${product.name}"]`).click();
      },
      removeButton,
      /** The row of a product's line. */
      row: (product: Product) => removeButton(product).parentElement!,
      /** Each line as shown: its product, quantity, and total. */
      lines: (): string[][] =>
        Array.from(parent.querySelectorAll(".lines > li"), (li) => [
          li.children[0].textContent,
          li.children[1].textContent,
          li.children[2].textContent,
        ]),
      /** The item count and the total. */
      summary: (): string[] =>
        Array.from(parent.getElementsByTagName("dd"), (dd) => dd.textContent),
      note: () => find('[role="status"] dl + p').textContent,
      /** Which shows: the empty state, the count and the total, the note. */
      shown: (): boolean[] => [
        !empty.hidden,
        !find('[role="status"] dl').hidden,
        !find('[role="status"] dl + p').hidden,
      ],
      /** What has the focus: its label, or its text. */
      focused: () =>
        document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent,
      [Symbol.dispose]: () => {
        unmount();
        parent.remove();
      },
    };
  };

  describe("cart", () => {
    test("shows each saved line with its quantity and total", () => {
      expect.assertions(1);
      using cart = mounted({ product: TEA, quantity: 2 }, { product: MUG, quantity: 1 });
      expect(cart.lines()).toStrictEqual([
        ["Green tea", "2", "$25.00"],
        ["Mug", "1", "$14.00"],
      ]);
    });

    test("adds the saved lines up", () => {
      expect.assertions(1);
      using cart = mounted({ product: TEA, quantity: 2 }, { product: MUG, quantity: 1 });
      expect(cart.summary()).toStrictEqual(["3", "$39.00"]);
    });

    test("empty, says so instead of adding up", () => {
      expect.assertions(1);
      using cart = mounted();
      expect(cart.shown()).toStrictEqual([true, false, false]);
    });

    test("Add puts a product in the cart", () => {
      expect.assertions(1);
      using cart = mounted();
      cart.add(MUG);
      expect(cart.lines()).toStrictEqual([["Mug", "1", "$14.00"]]);
    });

    test("Add puts a new product after the lines there", () => {
      expect.assertions(1);
      using cart = mounted({ product: TEA, quantity: 2 });
      cart.add(MUG);
      expect(cart.lines()).toStrictEqual([
        ["Green tea", "2", "$25.00"],
        ["Mug", "1", "$14.00"],
      ]);
    });

    test("Add of a new product adds it to the count and the total", () => {
      expect.assertions(1);
      using cart = mounted({ product: TEA, quantity: 2 });
      cart.add(MUG);
      expect(cart.summary()).toStrictEqual(["3", "$39.00"]);
    });

    test("Add puts the totals and the note in place of the empty state", () => {
      expect.assertions(1);
      using cart = mounted();
      cart.add(MUG);
      expect(cart.shown()).toStrictEqual([false, true, true]);
    });

    test("Add of a product in the cart adds one more to its line", () => {
      expect.assertions(1);
      using cart = mounted({ product: TEA, quantity: 2 }, { product: MUG, quantity: 1 });
      cart.add(MUG);
      expect(cart.lines()).toStrictEqual([
        ["Green tea", "2", "$25.00"],
        ["Mug", "2", "$28.00"],
      ]);
    });

    test("Add of a product in the cart keeps its row", () => {
      expect.assertions(1);
      using cart = mounted({ product: TEA, quantity: 2 });
      cart.row(TEA).dataset["kept"] = "yes";
      cart.add(TEA);
      expect(cart.row(TEA).dataset["kept"]).toBe("yes");
    });

    test("under $50.00, the note says how much more delivers free", () => {
      expect.assertions(1);
      using cart = mounted({ product: TEA, quantity: 2 });
      expect(cart.note()).toBe("Free delivery from $50.00: $25.00 to go");
    });

    test("from $50.00, the note says delivery is free", () => {
      expect.assertions(1);
      using cart = mounted({ product: TEA, quantity: 3 });
      cart.add(TEA);
      expect(cart.note()).toBe("Free delivery");
    });

    test("Remove takes one off its line, which keeps its place", () => {
      expect.assertions(1);
      using cart = mounted({ product: TEA, quantity: 3 }, { product: MUG, quantity: 1 });
      cart.removeButton(TEA).click();
      expect(cart.lines()).toStrictEqual([
        ["Green tea", "2", "$25.00"],
        ["Mug", "1", "$14.00"],
      ]);
    });

    test("Remove of one of two keeps its row", () => {
      expect.assertions(1);
      using cart = mounted({ product: TEA, quantity: 2 });
      cart.row(TEA).dataset["kept"] = "yes";
      cart.removeButton(TEA).click();
      expect(cart.row(TEA).dataset["kept"]).toBe("yes");
    });

    test("Remove of the last of a product takes its line out", () => {
      expect.assertions(1);
      using cart = mounted({ product: TEA, quantity: 1 }, { product: MUG, quantity: 1 });
      cart.removeButton(TEA).click();
      expect(cart.lines()).toStrictEqual([["Mug", "1", "$14.00"]]);
    });

    test("Remove counts what an earlier Add put in", () => {
      expect.assertions(1);
      using cart = mounted({ product: TEA, quantity: 1 });
      cart.add(TEA);
      cart.removeButton(TEA).click();
      expect(cart.lines()).toStrictEqual([["Green tea", "1", "$12.50"]]);
    });

    test("Remove takes one out of the count and the total", () => {
      expect.assertions(1);
      using cart = mounted({ product: TEA, quantity: 2 }, { product: MUG, quantity: 1 });
      cart.removeButton(TEA).click();
      expect(cart.summary()).toStrictEqual(["2", "$26.50"]);
    });

    test("Remove keeps the other lines' rows", () => {
      expect.assertions(2);
      using cart = mounted(
        { product: TEA, quantity: 1 },
        { product: MUG, quantity: 1 },
        { product: POT, quantity: 1 },
      );
      cart.row(TEA).dataset["kept"] = "yes";
      cart.row(POT).dataset["kept"] = "yes";
      cart.removeButton(MUG).click();
      expect(cart.row(TEA).dataset["kept"]).toBe("yes");
      expect(cart.row(POT).dataset["kept"]).toBe("yes");
    });

    test("removing the last line shows the empty state", () => {
      expect.assertions(1);
      using cart = mounted({ product: TEA, quantity: 1 });
      cart.removeButton(TEA).click();
      expect(cart.shown()).toStrictEqual([true, false, false]);
    });

    test("removing a focused line hands the focus to the next line's Remove", () => {
      expect.assertions(1);
      using cart = mounted(
        { product: TEA, quantity: 1 },
        { product: MUG, quantity: 1 },
        { product: POT, quantity: 1 },
      );
      cart.removeButton(MUG).focus();
      cart.removeButton(MUG).click();
      expect(cart.focused()).toBe("Remove one Teapot");
    });

    test("removing a focused last line hands the focus to the line before", () => {
      expect.assertions(1);
      using cart = mounted({ product: TEA, quantity: 1 }, { product: MUG, quantity: 1 });
      cart.removeButton(MUG).focus();
      cart.removeButton(MUG).click();
      expect(cart.focused()).toBe("Remove one Green tea");
    });

    test("removing a focused only line hands the focus to the cart's heading", () => {
      expect.assertions(1);
      using cart = mounted({ product: TEA, quantity: 1 });
      cart.removeButton(TEA).focus();
      cart.removeButton(TEA).click();
      expect(cart.focused()).toBe("Your cart");
    });

    test("removing a line leaves the focus where it is outside it", () => {
      expect.assertions(1);
      using cart = mounted({ product: TEA, quantity: 1 }, { product: MUG, quantity: 1 });
      const add = cart.parent.querySelector<HTMLElement>('[aria-label="Add Teapot"]')!;
      add.focus();
      cart.removeButton(TEA).click();
      expect(cart.focused()).toBe("Add Teapot");
    });

    test("Remove of one of two keeps the focus on its button", () => {
      expect.assertions(1);
      using cart = mounted({ product: TEA, quantity: 2 }, { product: MUG, quantity: 1 });
      cart.removeButton(TEA).focus();
      cart.removeButton(TEA).click();
      expect(cart.focused()).toBe("Remove one Green tea");
    });

    test("unmounting removes it", () => {
      expect.assertions(1);
      const cart = mounted({ product: TEA, quantity: 1 });
      cart[Symbol.dispose]();
      expect(cart.parent.childElementCount).toBe(0);
    });
  });
};
