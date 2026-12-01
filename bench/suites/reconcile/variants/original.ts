// Lite baseline before removing stale rows ahead of placement.
// Size-oriented keyed list shared by the lite tiers. The parent owns its row children.

// oxlint-disable id-length node/no-process-env

import { guardList, watchRows } from "stage1/src/dev.ts";
import { noop } from "stage1/src/utils.ts";

export const list = <T, K extends keyof T, N extends ChildNode>(
  parent: Element,
  key: K,
  create: (item: T) => N,
  update: (node: N, item: T) => void = noop,
  drop?: (node: N) => void,
): ((items: readonly T[]) => void) => {
  if (process.env.NODE_ENV !== "production") {
    // oxlint-disable-next-line no-param-reassign
    [create, update] = watchRows(create, update, drop);
  }
  let rows = new Map<T[K], [T, N]>();
  const reconcile = (next: readonly T[]): void => {
    if (rows.size === 0) parent.textContent = "";
    const result = new Map<T[K], [T, N]>();
    let cursor = parent.firstChild;
    for (const item of next) {
      const id = item[key];
      let entry = rows.get(id);
      if (entry) {
        rows.delete(id);
        if (entry[0] !== item) update(entry[1], item);
        entry[0] = item;
      } else entry = [item, create(item)];
      // oxlint-disable-next-line prefer-destructuring
      const row = entry[1];
      if (row === cursor) cursor = row.nextSibling;
      else parent.insertBefore(row, cursor);
      result.set(id, entry);
    }
    for (const [, row] of rows.values()) {
      drop?.(row);
      row.remove();
    }
    rows = result;
  };

  return process.env.NODE_ENV === "production" ? reconcile : guardList(reconcile);
};
