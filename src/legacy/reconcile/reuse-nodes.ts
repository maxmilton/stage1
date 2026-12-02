// oxlint-disable typescript/no-non-null-assertion

import { noop } from "../utils.ts";

export const reconcile = <T, N extends Node>(
  parent: Element,
  prevItems: readonly T[],
  nextItems: readonly T[],
  create: (item: T) => N,
  update: (row: N, item: T) => void = noop,
  beforeNode?: Node,
  afterNode?: Node | null,
): void => {
  const len = nextItems.length;
  if (len === 0) {
    if (beforeNode !== undefined || afterNode !== undefined) {
      let node = beforeNode === undefined ? parent.firstChild : beforeNode.nextSibling;
      let nextNode: ChildNode | null;

      // oxlint-disable-next-line no-param-reassign
      if (afterNode === undefined) afterNode = null;

      while (node !== afterNode) {
        nextNode = node!.nextSibling;
        node!.remove();
        node = nextNode;
      }
    } else {
      parent.textContent = "";
    }
    return;
  }
  if (prevItems.length > len) {
    let index = prevItems.length;
    // oxlint-disable-next-line no-eq-null
    let tail = afterNode == null ? parent.lastChild : afterNode.previousSibling;
    let prevNode: ChildNode | null;
    while (index > len) {
      prevNode = tail!.previousSibling;
      tail!.remove();
      tail = prevNode;
      index--;
    }
  }

  let head: Node | null = beforeNode ? beforeNode.nextSibling : parent.firstChild;
  if (head === afterNode) head = null;

  const mode = afterNode ? 1 : 0;
  let index = 0;
  let item: T;
  for (; index < len; index++) {
    item = nextItems[index];
    if (head) {
      update(head as N, item);
    } else {
      head = create(item);
      if (mode) {
        parent.insertBefore(head, afterNode!);
      } else {
        parent.appendChild(head);
      }
    }
    head = head.nextSibling;
    if (head === afterNode) head = null;
  }
};
