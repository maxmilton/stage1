// oxlint-disable id-length node/no-process-env
// Size-oriented keyed list shared by the lite tiers. The parent owns its row children.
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
  let data: readonly T[] = [];
  let rows: (N | undefined)[] = [];
  const reconcile = (next: readonly T[]): void => {
    if (data.length === 0) parent.textContent = "";
    const result: N[] = [];
    let cursor = parent.firstChild;
    for (let i = 0; i < next.length; i++) {
      const item = next[i];
      const index =
        i < data.length && data[i][key] === item[key]
          ? i
          : data.findIndex((old) => old[key] === item[key]);
      let row = rows[index];
      if (row) {
        rows[index] = undefined;
        if (item !== data[index]) update(row, item);
      } else row = create(item);
      if (row === cursor) cursor = row.nextSibling;
      else parent.insertBefore(row, cursor);
      result.push(row);
    }
    for (const row of rows) {
      if (row) {
        drop?.(row);
        row.remove();
      }
    }
    rows = result;
    data = next;
  };

  return process.env.NODE_ENV === "production" ? reconcile : guardList(reconcile);
};
