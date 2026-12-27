// The server supplies each product's id, name and price in the HTML. Read them from the page
// once when the page loads, then follow the cart to show each product's quantity.

import { dispose, handleClick, listen, ONCLICK, sub } from "stage1/lite";
import type { Cart, Product } from "./cart.ts";

/** Connects each product's button to the cart. The returned function restores the original list. */
export const Shelf = (list: Element, cart: Cart): (() => void) => {
  const release = cart.follow();
  const offers: { id: string; buy: HTMLElement; status: Element }[] = [];
  for (const item of list.children) {
    const product: Product = {
      id: item.id,
      name: item.querySelector("h2")!.textContent,
      price: Number(item.querySelector("data")!.value),
    };
    const buy = item.querySelector<HTMLElement>(".buy")!;
    buy.querySelector("button")![ONCLICK] = () => {
      cart.add(product);
    };
    buy.hidden = false;
    offers.push({ id: product.id, buy, status: buy.querySelector("[role=status]")! });
  }

  const paint = sub(cart.lines, (lines) => {
    for (const { id, status } of offers) {
      const quantity = lines.find((each) => each.id === id)?.quantity;
      const text = quantity ? `${quantity} in your cart` : "";
      // Avoid announcing quantities for products whose lines didn't change.
      if (status.textContent !== text) status.textContent = text;
    }
  });
  // The list stays on the page after unmount, so we must remove the listener ourselves.
  // oxlint-disable-next-line typescript/strict-void-return -- listen ignores what it returns
  const unlisten = listen(list, "click", handleClick);
  return () => {
    unlisten();
    dispose(paint);
    for (const { buy, status } of offers) {
      buy.hidden = true;
      status.textContent = "";
    }
    release();
  };
};
