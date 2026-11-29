import { set, signal, sub, trigger } from "stage1/lite";

const basket = signal({ quantity: 0 });
const quantity = document.querySelector<HTMLOutputElement>("#quantity")!;
sub(basket, (item) => {
  quantity.value = String(item.quantity);
});
document.querySelector<HTMLButtonElement>("#add")!.onclick = () => {
  basket.v.quantity++;
  trigger(basket);
};
document.querySelector<HTMLButtonElement>("#remove")!.onclick = () => {
  if (basket.v.quantity === 0) return;
  basket.v.quantity--;
  trigger(basket);
};

const fill = document.querySelector<HTMLInputElement>("#fill")!;
const buffer = document.querySelector<HTMLPreElement>("#buffer")!;
const samples = new Uint8Array(12);
const revision = signal(0);
sub(revision, () => {
  buffer.textContent = samples.join(" ");
});
fill.oninput = () => {
  samples.fill(0);
  samples.fill(1, 0, fill.valueAsNumber);
  set(revision, revision.v + 1);
};
