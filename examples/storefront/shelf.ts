// Add to cart: an island over the products the server listed. It reads each one's id, name, and
// price from the markup, shows the button and the status the server wrote hidden, and says how many
// the cart holds.

import { dispose, handleClick, listen, ONCLICK, sub } from "stage1/lite";
import type { Cart, Product } from "./cart.ts";

/**
 * Adds Add to cart to each product in `list`, for `cart`. Returns its unmount, which leaves `list`
 * as it was sent.
 */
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
      // A status is read out at each write: only the product whose line changed
      if (status.textContent !== text) status.textContent = text;
    }
  });
  // On the server's HTML, which outlives the island, so the unmount removes it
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
