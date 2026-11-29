import { set, signal } from "stage1";
import { Picker } from "./list-selection.ts";

const all = [{ id: 1, label: "Alpha" }, { id: 2, label: "Beta" }, { id: 3, label: "Gamma" }];
const items = signal<readonly (typeof all)[number][]>(all);
const selected = signal(1);
const select = document.querySelector<HTMLSelectElement>("#selected")!;
const ul = document.querySelector<HTMLUListElement>("#items")!;
Picker(ul, items, selected);
select.onchange = () => { set(selected, Number(select.value)); };
ul.onclick = (event) => {
  const row = (event.target as Element).closest("li");
  if (!row) return;
  const index = Array.prototype.indexOf.call(ul.children, row) as number;
  select.value = String(items.v[index].id);
  set(selected, items.v[index].id);
};
document.querySelector<HTMLButtonElement>("#reverse")!.onclick = () => {
  set(items, [...items.v].reverse());
};
document.querySelector<HTMLButtonElement>("#filter")!.onclick = () => {
  set(items, items.v.some((item) => item.id === 2) ? items.v.filter((item) => item.id !== 2) : all);
};
