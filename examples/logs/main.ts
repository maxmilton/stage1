// The page wires the fake stream to a bounded tail and paints its fixed row pool on animation frames.
import { set, signal } from "stage1/lite";
import { createFake } from "./fake.ts";
import { Logs } from "./logs.ts";
import { createTail } from "./tail.ts";
import { ROW } from "./window.ts";

const rate = document.querySelector<HTMLSelectElement>("#rate")!;
// Read each time it sends: the select is the fake's own control, mirrored nowhere
const fake = createFake(20_261_208, () => Number(rate.value));
const received = document.querySelector("#received")!;
const painted = document.querySelector("#paints")!;
let batches = 0;
let paints = 1; // Logs paints as it mounts, before it asks for a frame
// A burst overruns the 2,000 lines the tail holds
const tail = createTail(2000, (onLine, onBatch) =>
  fake.connect(onLine, () => {
    batches++;
    onBatch();
  }),
);
const rows = signal(24);
Logs(
  document.querySelector("main")!,
  tail,
  (paint) =>
    requestAnimationFrame(() => {
      paint();
      received.textContent = batches.toLocaleString("en-US");
      painted.textContent = (++paints).toLocaleString("en-US");
    }),
  rows,
);
document.querySelector<HTMLButtonElement>("#burst")!.onclick = () => {
  fake.burst(5000);
};

const log = document.querySelector(".log")!;
/**
 * Gives the log the rows that fill the window, less 120 pixels: for the button under it, and the
 * gallery's bar at the bottom of a phone.
 */
const fit = (): void => {
  const top = log.getBoundingClientRect().top + window.scrollY;
  set(rows, Math.max(12, Math.floor((window.innerHeight - top - 120) / ROW)));
};
window.onresize = fit;
// What is above it changes height too: the filters wrap, and the note goes. The first call comes
// before the next paint
const above = new ResizeObserver(fit);
for (const element of document.querySelectorAll(".logs > :is(form, p)")) above.observe(element);
