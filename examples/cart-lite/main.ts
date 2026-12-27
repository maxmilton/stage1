import { Cart, type Line, type Product } from "./cart.ts";

// The saved line uses a product from this array. Adding it again updates the same cart row.
const products: readonly Product[] = [
  { name: "Green tea", price: 1250 },
  { name: "Black tea", price: 975 },
  { name: "Honey", price: 640 },
  { name: "Mug", price: 1400 },
  { name: "Teapot", price: 3400 },
];
const saved: readonly Line[] = [{ product: products[0], quantity: 2 }];

Cart(document.querySelector("main")!, products, saved);
