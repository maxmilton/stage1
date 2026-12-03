import { noop } from "../utils.ts";

export const reconcile = <T, N extends Node>(
  parent: Element,
  next: readonly T[],
  create: (item: T) => N,
  update: (row: N, item: T) => void = noop,
): void => {
  let row: Node | null = parent.firstChild;
  let nextRow: Node | null;
  // oxlint-disable-next-line typescript/prefer-for-of
  for (let index = 0; index < next.length; index++) {
    if (row) {
      update(row as N, next[index]);
      row = row.nextSibling;
    } else {
      parent.appendChild(create(next[index]));
    }
  }
  while (row) {
    nextRow = row.nextSibling;
    parent.removeChild(row);
    row = nextRow;
  }
};
