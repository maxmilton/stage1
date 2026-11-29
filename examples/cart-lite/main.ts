import { batch, list, set, signal, sub } from "stage1/lite";

const products = [...document.querySelectorAll<HTMLInputElement>("#products input")].map(
  (input, id) => ({
    id,
    input,
    name: input.dataset["name"],
    cents: Number(input.dataset["cents"]),
    quantity: signal(0),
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

const lines = signal<readonly Line[]>([]);
function publish(): void {
  set(
    lines,
    products.flatMap((product) => {
      const count = product.quantity.v;
      return count ? [{ ...product, count }] : [];
    }),
  );
}
function update(product: Product, count: number): void {
  product.input.value = String(count);
  batch(() => {
    set(product.quantity, count);
    publish();
  });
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

// Direct subscribers share the published cart snapshot.
sub(lines, rows);
sub(lines, (cart) => {
  items.value = String(cart.reduce((sum, line) => sum + line.count, 0));
  total.value = dollars.format(cart.reduce((sum, line) => sum + line.cents * line.count, 0) / 100);
});
for (const product of products) {
  sub(product.quantity, (count) => {
    product.input.value = String(count);
  });
  product.input.onchange = () => {
    update(product, readQuantity(product.input));
  };
}
reset.onclick = () => {
  batch(() => {
    for (const product of products) set(product.quantity, 0);
    publish();
  });
};
