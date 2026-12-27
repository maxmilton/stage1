// This island mounts only the header count over the server-rendered cart link.
import { CartCount } from "./count.ts";
import { cart } from "./storefront.ts";

CartCount(document.querySelector<HTMLElement>(".cart-link .count")!, cart);
