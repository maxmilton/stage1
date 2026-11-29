import { batch, computed, get, set, signal, sub } from "stage1";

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

const notebooks = signal(0);
const pens = signal(0);
sub(notebooks, (value) => {
  notebookInput.value = String(value);
});
sub(pens, (value) => {
  penInput.value = String(value);
});

const count = computed(() => get(notebooks) + get(pens));
const cents = computed(() => get(notebooks) * 1200 + get(pens) * 250);
sub(count, (value) => {
  items.value = String(value);
});
sub(cents, (value) => {
  total.value = dollars.format(value / 100);
});

notebookInput.onchange = () => {
  const value = quantity(notebookInput);
  notebookInput.value = String(value);
  set(notebooks, value);
};
penInput.onchange = () => {
  const value = quantity(penInput);
  penInput.value = String(value);
  set(pens, value);
};
reset.onclick = () => {
  batch(() => {
    set(notebooks, 0);
    set(pens, 0);
  });
};
