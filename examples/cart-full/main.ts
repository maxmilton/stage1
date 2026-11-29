import {
  batch,
  computed,
  defer,
  dispose,
  get,
  list,
  listen,
  scope,
  set,
  signal,
  sub,
} from "stage1";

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

function update(product: Product, count: number): void {
  product.input.value = String(count);
  set(product.quantity, count);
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
    const lifetime = scope(() => {
      defer(listen(remove, "click", removeLine));
    });
    row.append(document.createElement("span"), remove);
    paintLine(row, line);
    return Object.assign(row, { lifetime });
  },
  paintLine,
  (row) => {
    dispose(row.lifetime);
  },
);

const lines = computed(() =>
  products.flatMap((product) => {
    const count = get(product.quantity);
    return count ? [{ ...product, count }] : [];
  }),
);
sub(lines, rows);
sub(
  computed(() => get(lines).reduce((sum, line) => sum + line.count, 0)),
  (count) => {
    items.value = String(count);
  },
);
sub(
  computed(() => get(lines).reduce((sum, line) => sum + line.cents * line.count, 0)),
  (cents) => {
    total.value = dollars.format(cents / 100);
  },
);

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
  });
};
