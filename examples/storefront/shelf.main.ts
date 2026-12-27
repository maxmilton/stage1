// This island mounts the add buttons and cart counts over the server-rendered products.
import { Shelf } from "./shelf.ts";
import { cart } from "./storefront.ts";

Shelf(document.querySelector(".products")!, cart);
