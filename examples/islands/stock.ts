import { set, signal, sub } from "stage1/lite";

export function mountStock(stock: HTMLDetailsElement): void {
  const refresh = stock.querySelector("button");
  const output = stock.querySelector("output");
  if (!refresh || !output) throw new Error("Stock controls missing from the storefront shell");
  const remaining = signal(7);
  sub(remaining, (notebooks) => {
    output.value = `Current stock: ${notebooks} notebooks and 12 pens.`;
  });
  refresh.onclick = () => {
    set(remaining, (remaining.v + 6) % 8);
  };
  refresh.hidden = false;
  const snapshot = stock.querySelector("p");
  if (snapshot) snapshot.hidden = true;
}
