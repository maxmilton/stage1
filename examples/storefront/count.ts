// Both pages include a cart link. Its count starts hidden because the server cannot read
// localStorage. Subscribe to the shared cart so every change updates the link too.

import { dispose, sub } from "stage1/lite";
import { type Cart, itemsIn } from "./cart.ts";

/**
 * Shows how many items `cart` holds in `count`, sent hidden and holding one text node. Returns its
 * unmount, which leaves `count` as it was sent.
 */
export const CartCount = (count: HTMLElement, cart: Cart): (() => void) => {
  const text = count.firstChild as Text;
  const sent = text.nodeValue;
  const release = cart.follow();
  const paint = sub(cart.lines, (lines) => {
    text.nodeValue = ` (${itemsIn(lines)})`;
  });
  count.hidden = false;
  return () => {
    dispose(paint);
    release();
    count.hidden = true;
    text.nodeValue = sent;
  };
};
