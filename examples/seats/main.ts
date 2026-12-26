// The page: a hall of twelve rows of 24 seats, and other buyers simulated
import { otherBuyers } from "./buyers.ts";
import { Hall } from "./hall.ts";
import { booking } from "./seats.tsx";

const bands = [
  { rows: "ABCD", price: 60 },
  { rows: "EFGHIJKL", price: 35 },
];
const width = 24;
const rows = bands.map((band) => band.rows).join("");
const hall = new Hall(bands, width, otherBuyers(1500, 1, rows, width));
booking(document.querySelector("main")!, hall); // index.html has one
