import { createFake } from "./fake.ts";
import { Inventory } from "./inventory.ts";
import { StockRoom } from "./stock.ts";

const failNext = document.querySelector<HTMLInputElement>("#fail-next")!;

// What the room holds as the page opens, as a server would send it
const room = new StockRoom([
  { code: "GT-250", name: "Green tea, 250 g tin", shelf: 24, stock: 10, due: 12 },
  { code: "BT-250", name: "Black tea, 250 g tin", shelf: 24, stock: 20, due: 6 },
  { code: "HN-340", name: "Honey, 340 g jar", shelf: 12, stock: 4, due: 12 },
  { code: "MG-300", name: "Mug, 300 ml", shelf: 6, stock: 6, due: 0 },
  { code: "TP-900", name: "Teapot, 900 ml", shelf: 4, stock: 1, due: 2 },
]);

// The box fails the next lookup, and clears as that lookup arrives
Inventory(
  document.querySelector("main")!,
  room,
  createFake(600, () => {
    const failing = failNext.checked;
    if (failing) failNext.checked = false;
    return failing;
  }),
);
