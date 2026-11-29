import { defer, listen, type Scope, scope, set, signal, sub } from "stage1";

const remaining = signal(7);

export function mountStock(stock: HTMLDetailsElement): Scope {
  const refresh = stock.querySelector("button");
  const output = stock.querySelector("output");
  const snapshot = stock.querySelector("p");
  if (!refresh || !output || !snapshot)
    throw new Error("Stock controls missing from the storefront shell");

  return scope(() => {
    sub(remaining, (notebooks) => {
      output.value = `Current stock: ${notebooks} notebooks and 12 pens.`;
    });
    defer(
      listen(refresh, "click", () => {
        set(remaining, (remaining.v + 6) % 8);
      }),
    );
    refresh.hidden = false;
    snapshot.hidden = true;
    defer(() => {
      output.value = "";
      refresh.hidden = true;
      snapshot.hidden = false;
    });
  });
}
