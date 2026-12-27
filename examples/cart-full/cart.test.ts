import { describe } from "bun:test";
import { dispose } from "stage1";
import { cartSuite } from "../_shared/cart.suite.ts";
import { Cart } from "./cart.ts";

describe("stage1", () => {
  cartSuite((parent, products, saved) => {
    const cart = Cart(parent, products, saved);
    return () => {
      dispose(cart);
    };
  });
});
