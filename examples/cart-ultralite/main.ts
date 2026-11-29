import { list, set, signal, sub } from "stage1/ultralite";

const products = [...document.querySelectorAll<HTMLInputElement>("#products input")].map(
  (input, id) => ({
    id,
    input,
    name: input.dataset["name"],
    cents: Number(input.dataset["cents"]),
  }),
);
type Product = (typeof products)[number];
type Line = Product & { count: number };

const items = document.querySelector<HTMLOutputElement>("#items")!;
const total = document.querySelector<HTMLOutputElement>("#total")!;
const reset = document.querySelector<HTMLButtonElement>("#reset")!;
const target = document.querySelector<HTMLUListElement>("#lines")!;
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

function readQuantity(input: HTMLInputElement): number {
  const value = Math.trunc(input.valueAsNumber || 0);
  if (value < 0) return 0;
  return Math.min(99, value);
}

function paintLine(row: HTMLLIElement, line: Line): void {
  row.firstElementChild!.textContent = `${line.name} × ${line.count} · ${dollars.format((line.cents * line.count) / 100)} `;
}

const empty = products.map(() => 0);
const quantities = signal<readonly number[]>(empty);
function update(product: Product, count: number): void {
  set(quantities, quantities.v.with(product.id, count));
}

const rows = list(
  target,
  "id",
  (line: Line) => {
    const row = document.createElement("li");
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = `Remove ${line.name}`;
    const removeLine = () => {
      update(line, 0);
      line.input.focus();
    };
    remove.onclick = removeLine;
    row.append(document.createElement("span"), remove);
    paintLine(row, line);
    return row;
  },
  paintLine,
);

// Replacing the whole snapshot publishes reset atomically through the only subscriber.
sub(quantities, (amounts) => {
  let quantity = 0;
  let cents = 0;
  const cart: Line[] = [];
  for (const product of products) {
    const count = amounts[product.id];
    product.input.value = String(count);
    if (count) cart.push({ ...product, count });
    quantity += count;
    cents += product.cents * count;
  }
  rows(cart);
  items.value = String(quantity);
  total.value = dollars.format(cents / 100);
});
for (const product of products) {
  product.input.onchange = () => {
    update(product, readQuantity(product.input));
  };
}
reset.onclick = () => {
  set(quantities, empty);
};
