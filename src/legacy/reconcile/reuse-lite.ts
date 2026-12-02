import { noop } from "../utils.ts";

export const reconcile = <T, N extends Node>(
  parent: Element,
  nextItems: readonly T[],
  create: (item: T) => N,
  update: (row: N, item: T) => void = noop,
): void => {
  let node: Node | null = parent.firstChild;
  let next: Node | null;
  // oxlint-disable-next-line typescript/prefer-for-of
  for (let index = 0; index < nextItems.length; index++) {
    if (node) {
      update(node as N, nextItems[index]);
      node = node.nextSibling;
    } else {
      parent.appendChild(create(nextItems[index]));
    }
  }
  while (node) {
    next = node.nextSibling;
    parent.removeChild(node);
    node = next;
  }
};
