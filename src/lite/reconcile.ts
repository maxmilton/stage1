// Size-oriented keyed list shared by the lite tiers. The parent contains only the list's rows.

// oxlint-disable id-length node/no-process-env

import { guardList, watchRows } from "../dev.ts";
import { noop } from "../utils.ts";

export const list = <T, K extends keyof T, N extends ChildNode>(
  parent: Element,
  key: K,
  create: (item: T) => N,
  update?: (row: N, item: T) => void,
  drop?: (row: N) => void,
): ((items: readonly T[]) => void) => {
  if (process.env.NODE_ENV !== "production") {
    // oxlint-disable-next-line no-param-reassign
    [create, update] = watchRows(create, update ?? noop, drop);
  }
  let rows = new Map<T[K], [T, N]>();
  const reconcile = (nextItems: readonly T[]): void => {
    if (rows.size === 0) parent.textContent = "";
    const prevRows = rows;
    rows = new Map();
    for (const item of nextItems) {
      const id = item[key];
      let entry = prevRows.get(id);
      if (entry) {
        prevRows.delete(id);
        if (entry[0] !== item) {
          update?.(entry[1], item);
          entry[0] = item;
        }
      } else entry = [item, create(item)];
      rows.set(id, entry);
    }
    // Remove stale rows first so a deletion never makes surviving siblings move.
    for (const [, row] of prevRows.values()) {
      drop?.(row);
      row.remove();
    }
    let cursor = parent.firstChild;
    for (const [, row] of rows.values()) {
      if (row !== cursor) parent.insertBefore(row, cursor);
      cursor = row.nextSibling;
    }
  };

  return process.env.NODE_ENV === "production" ? reconcile : guardList(reconcile);
};
