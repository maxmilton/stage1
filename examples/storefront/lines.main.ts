// This island mounts only the cart rows over the server-rendered page.
import { CartLines } from "./lines.ts";
import { cart } from "./storefront.ts";

CartLines(document.querySelector("main")!, cart);
