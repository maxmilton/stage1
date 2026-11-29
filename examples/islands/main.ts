import { set, signal, sub } from "stage1/lite";

const cart = document.querySelector<HTMLElement>("#cart")!;
const input = cart.querySelector("input")!;
const output = cart.querySelector("output")!;
const quantity = signal(input.valueAsNumber);
sub(quantity, (value) => {
  output.value = `Cart total: $${value * 12 + 3}`;
});
input.oninput = () => {
  if (input.validity.valid && Number.isFinite(input.valueAsNumber))
    set(quantity, input.valueAsNumber);
};
cart.querySelector("label")!.hidden = false;
cart.querySelector("p")!.hidden = true;

const stock = document.querySelector<HTMLDetailsElement>("#stock")!;
let started = false;
async function activateStock(): Promise<void> {
  if (started || !stock.open) return;
  started = true;
  try {
    const { mountStock } = await import("./stock.ts");
    mountStock(stock);
  } catch {
    const message = stock.querySelector("output")!;
    message.value = "Live stock unavailable. Close and reopen to retry.";
    started = false;
  }
}
stock.ontoggle = () => {
  void activateStock();
};
void activateStock();
