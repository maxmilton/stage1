// A tea shop whose pages work without JavaScript. Three islands, each its own script on the pages
// that need it, add to them: the header's count, Add to cart, and the cart page's lines. None owns
// the cart: each imports this module, which holds the page's one cart.
//
// That takes one copy of this module, and of stage1, per page, so Bun builds the pages together,
// with `--splitting`. Built one by one, each island would have a cart of its own.
//
// Read next: cart.ts (the cart), then the islands: shelf.ts, lines.ts, and count.ts.

import type { ONCLICK } from "stage1/lite";
import { createCart } from "./cart.ts";

// The islands' click handlers, which their roots' handleClick calls
declare global {
  interface HTMLElement {
    [ONCLICK]?: (event: Event) => void;
  }
}

export const cart = createCart(() => localStorage);
