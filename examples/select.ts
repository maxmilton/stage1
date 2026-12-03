// Selecting a row by key: `selected` holds an id, written from anywhere (a click, the keyboard, the
// URL), and its row is marked, the one before unmarked. The list only reconciles, so the selection
// is composed beside it and registers nothing per row: creating and clearing rows costs what the
// list alone does, and a change of selection scans the items the rows show (O(n): row i is child i
// of a parent that holds only the rows). A handler that already has the row marks it with two
// writes instead (README "Selecting a row").
//
//   const items = signal<readonly Item[]>([]);
//   const selected = signal(0);
//   const picker = Picker(ul, items, selected);
//   set(selected, 2); // row 2 gets "on", now or when it is made
//   dispose(picker);

import { list, type ReadonlySignal, type Scope, scope, sub } from "stage1";

export interface Item {
  readonly id: number;
  readonly label: string;
}

const paint = (li: HTMLLIElement, on: boolean): void => {
  li.className = on ? "on" : "";
};

export const Picker = (
  ul: HTMLUListElement,
  items: ReadonlySignal<readonly Item[]>,
  selected: ReadonlySignal<number>,
): Scope =>
  scope(() => {
    // The id last shown and its row. Its own copy, not `selected.v`: a batch that writes both
    // signals may run either subscription first, and `lit` must always be the row for `id`
    let id: number | undefined;
    let lit: HTMLLIElement | undefined;
    // The items the rows show, for the same reason not `items.v`
    let shown: readonly Item[] = [];
    const rows = list(
      ul,
      "id",
      (item: Item) => {
        const li = document.createElement("li");
        li.textContent = item.label;
        // A row made for the id shown starts marked: the selection may come before its row
        if (item.id === id) paint((lit = li), true);
        return li;
      },
      (li, item) => {
        li.textContent = item.label;
      },
    );
    sub(items, (next) => {
      rows(next);
      shown = next;
      // A removed row is let go, never unmarked: it is out of the DOM
      if (lit && !lit.parentNode) lit = undefined;
    });
    sub(selected, (next) => {
      id = next;
      // A loop over locals: measured as fast as findIndex or faster on every engine and tier but
      // V8 without a JIT, and up to 3× faster in JSC's interpreter. Past the last row,
      // `children[index]` is undefined
      const shownItems = shown;
      const { length } = shownItems;
      let index = 0;
      while (index < length && shownItems[index].id !== next) index++;
      const row = ul.children[index] as HTMLLIElement | undefined;
      if (row === lit) return;
      if (lit) paint(lit, false);
      lit = row;
      if (row) paint(row, true);
    });
  });
