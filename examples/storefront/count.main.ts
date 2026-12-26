import { CartCount } from "./count.ts";
import { cart } from "./storefront.ts";

CartCount(document.querySelector<HTMLElement>(".cart-link .count")!, cart);
