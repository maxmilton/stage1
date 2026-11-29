import { list, set, signal, sub, trigger } from "stage1/lite";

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

const measurements: number[] = [];
const arrayOutput = document.querySelector<HTMLOutputElement>("#array")!;
const arrayRevision = signal(0);
sub(arrayRevision, () => {
  arrayOutput.value = measurements.join(", ");
});
const items = signal<readonly { id: number; label: string }[]>([]);
const rows = list(
  document.querySelector<HTMLUListElement>("#rows")!,
  "id",
  (item: (typeof items.v)[number]) => {
    const row = document.createElement("li");
    row.textContent = item.label;
    return row;
  },
);
sub(items, rows);
document.querySelector<HTMLButtonElement>("#push")!.onclick = () => {
  const id = measurements.length + 1;
  measurements.push(id);
  set(arrayRevision, arrayRevision.v + 1);
  // A reconciler retains its previous input. Publish a fresh array instead of pushing into it.
  set(items, [...items.v, { id, label: `Sample ${id}` }]);
};

const tags = signal(new Set<string>());
const tagInput = document.querySelector<HTMLInputElement>("#tag")!;
const tagOutput = document.querySelector<HTMLOutputElement>("#tags")!;
sub(tags, (values) => {
  tagOutput.value = values.size > 0 ? [...values].join(", ") : "No tags";
});
tagInput.onchange = () => {
  if (tagInput.checked) tags.v.add("priority");
  else tags.v.delete("priority");
  trigger(tags);
};

const readings = new Map<string, number>();
for (const key of ["a", "b"]) {
  const version = signal(0);
  const output = document.querySelector<HTMLOutputElement>(`#map-${key}`)!;
  const button = document.querySelector<HTMLButtonElement>(`#bump-${key}`)!;
  const read = () => readings.get(key) ?? 0;
  sub(version, () => {
    output.value = `${key.toUpperCase()}: ${read()}`;
  });
  button.onclick = () => {
    readings.set(key, read() + 1);
    // One independent version per key avoids notifying unrelated observers.
    set(version, version.v + 1);
  };
}
