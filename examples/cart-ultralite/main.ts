import { set, signal, sub } from "stage1/ultralite";

const notebookInput = document.querySelector<HTMLInputElement>("#notebooks")!;
const penInput = document.querySelector<HTMLInputElement>("#pens")!;
const items = document.querySelector<HTMLOutputElement>("#items")!;
const total = document.querySelector<HTMLOutputElement>("#total")!;
const reset = document.querySelector<HTMLButtonElement>("#reset")!;
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

function quantity(input: HTMLInputElement): number {
  const value = Math.trunc(input.valueAsNumber || 0);
  if (value < 0) return 0;
  return Math.min(99, value);
}

// One state replacement publishes both quantities without batching.
const cart = signal({ notebooks: 0, pens: 0 });
sub(cart, ({ notebooks, pens }) => {
  notebookInput.value = String(notebooks);
  penInput.value = String(pens);
  items.value = String(notebooks + pens);
  total.value = dollars.format((notebooks * 1200 + pens * 250) / 100);
});
notebookInput.onchange = () => {
  const value = quantity(notebookInput);
  notebookInput.value = String(value);
  set(cart, { ...cart.v, notebooks: value });
};
penInput.onchange = () => {
  const value = quantity(penInput);
  penInput.value = String(value);
  set(cart, { ...cart.v, pens: value });
};
reset.onclick = () => {
  set(cart, { notebooks: 0, pens: 0 });
};
