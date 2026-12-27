// Each page has server-rendered content that works without JavaScript. Small scripts add the cart
// count, product buttons or cart rows. They all import this module, which owns one cart per page.
//
// Each page must load these scripts as one shared module graph. Otherwise each script would create
// a separate cart. Bun's `--splitting` option makes the browser load one copy of the cart module.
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
