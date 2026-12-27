import { describe } from "bun:test";
import { cartSuite } from "../_shared/cart.suite.ts";
import { Cart } from "./cart.ts";

describe("stage1/lite", () => {
  cartSuite(Cart);
});
