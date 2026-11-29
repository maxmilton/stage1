import { dispose, type Scope, set, signal, sub } from "stage1";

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
let loading = false;
let current: Scope | undefined;

async function activateStock(): Promise<void> {
  if (!stock.matches("[open]")) {
    if (current) dispose(current);
    current = undefined;
    return;
  }
  if (loading || current) return;

  loading = true;
  try {
    const { mountStock } = await import("./stock.ts");
    if (stock.open) current = mountStock(stock);
  } catch {
    stock.querySelector("output")!.value = "Live stock unavailable. Close and reopen to retry.";
  } finally {
    loading = false;
  }
}
stock.ontoggle = () => {
  void activateStock();
};
void activateStock();
