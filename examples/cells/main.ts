import { handleClick } from "stage1";
import { Cells } from "./cells.ts";
import { Sheet } from "./sheet.ts";

// The page's click root: a click selects a cell through it (README "Delegated clicks")
document.onclick = handleClick;

const sheet = new Sheet();
const START: readonly (readonly [string, string])[] = [
  ["A1", "Item"],
  ["B1", "Price"],
  ["C1", "Quantity"],
  ["D1", "Total"],
  ["A2", "Tea"],
  ["B2", "4.5"],
  ["C2", "2"],
  ["D2", "=B2*C2"],
  ["A3", "Honey"],
  ["B3", "6.4"],
  ["C3", "1"],
  ["D3", "=B3*C3"],
  ["A4", "Mug"],
  ["B4", "14"],
  ["C4", "3"],
  ["D4", "=B4*C4"],
  ["A6", "Subtotal"],
  ["D6", "=SUM(D2:D4)"],
  ["A7", "Tax rate"],
  ["B7", "0.2"],
  ["A8", "With tax"],
  ["D8", "=D6*(1+B7)"],
  ["A100", "Far below"],
  ["B100", "=D8"],
];
for (const [name, text] of START) sheet.enter(name, text);
Cells(document.querySelector("main")!, sheet);
