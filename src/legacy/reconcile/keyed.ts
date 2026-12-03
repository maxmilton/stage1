// oxlint-disable complexity id-length no-continue no-labels no-multi-assign no-param-reassign typescript/no-non-null-assertion typescript/no-unsafe-member-access typescript/prefer-for-of

import { noop } from "../utils.ts";

// https://github.com/adamhaile/surplus/blob/master/src/runtime/content.ts#L396C10-L396C30
const floorIndex = (tails: readonly number[], v: number) => {
  // Invariant: lo indexes a tail <= v, hi a tail > v.
  // They start as out-of-range sentinels: (-1, last + 1).
  let lo = -1;
  let hi = tails.length;

  // fast path for simple increasing sequences
  if (hi > 0 && tails[hi - 1] <= v) return hi - 1;

  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (tails[mid] > v) {
      hi = mid;
    } else {
      lo = mid;
    }
  }

  return lo;
};

// Indices of the longest increasing subsequence of positions, ignoring negative sentinels.
// https://github.com/adamhaile/surplus/blob/master/src/runtime/content.ts#L368C10-L368C46
const findLIS = (positions: readonly number[], nextStart: number) => {
  const tails: number[] = [];
  const indices: number[] = [];
  const prev = new Array<number>(positions.length);
  const len = positions.length;
  let i = nextStart;
  let top = -1;

  for (; i < len; i++) {
    const v = positions[i];
    if (v < 0) continue;
    const j = floorIndex(tails, v);
    if (j !== -1) prev[i] = indices[j];
    if (j === top) {
      top++;
      tails[top] = v;
      indices[top] = i;
    } else if (v < tails[j + 1]) {
      tails[j + 1] = v;
      indices[j + 1] = i;
    }
  }

  // Reuse tails for the subsequence indices.
  for (i = indices[top]; top >= 0; i = prev[i], top--) {
    tails[top] = i;
  }

  return tails;
};

// This is an almost straightforward implementation of the reconciliation algorithm
// based on ivi documentation:
// https://github.com/localvoid/ivi/blob/2c81ead934b9128e092cc2a5ef2d3cabc73cb5dd/packages/ivi/src/vdom/implementation.ts#L1366
// With some fast paths from Surplus implementation:
// https://github.com/adamhaile/surplus/blob/master/src/runtime/content.ts#L86
//
// Matches items directly, without retaining a rows array between calls. Uses DOM sibling
// and child pointers for the range boundaries, collecting rows only for the remaining diff.
export const reconcile = <T, N extends Node>(
  key: keyof T,
  parent: Element,
  items: readonly T[],
  next: readonly T[],
  create: (item: T) => N,
  update: (row: N, item: T) => void = noop,
  beforeNode?: Node,
  afterNode?: Node | null,
): void => {
  const length = next.length;

  // Fast path for clear
  if (length === 0) {
    if (beforeNode !== undefined || afterNode !== undefined) {
      let node = beforeNode === undefined ? parent.firstChild : beforeNode.nextSibling;
      let nextNode: ChildNode | null;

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

  // Fast path for create
  if (items.length === 0) {
    const willInsert = afterNode !== undefined;
    let index = 0;
    let row: Node;
    for (; index < length; index++) {
      row = create(next[index]);
      if (willInsert) {
        parent.insertBefore(row, afterNode!);
      } else {
        parent.appendChild(row);
      }
    }
    return;
  }

  let prevStart = 0;
  let nextStart = 0;
  let shouldLoop = true;
  let prevEnd = items.length - 1;
  let nextEnd = length - 1;
  let item: T;
  let nextItem: T;
  let prevStartNode: Node | null = beforeNode ? beforeNode.nextSibling : parent.firstChild;
  let nextStartNode = prevStartNode;
  let prevEndNode: Node | null = afterNode ? afterNode.previousSibling : parent.lastChild;

  fixes: while (shouldLoop) {
    shouldLoop = false;
    let sibling: ChildNode | null;

    // Skip prefix
    item = items[prevStart];
    nextItem = next[nextStart];
    while (item[key] === nextItem[key]) {
      // @ts-expect-error - FIXME: prevStartNode type
      update(prevStartNode, nextItem);
      prevStart++;
      nextStart++;
      nextStartNode = prevStartNode = prevStartNode!.nextSibling;
      if (prevEnd < prevStart || nextEnd < nextStart) break fixes;
      item = items[prevStart];
      nextItem = next[nextStart];
    }

    // Skip suffix
    item = items[prevEnd];
    nextItem = next[nextEnd];
    while (item[key] === nextItem[key]) {
      update(prevEndNode as N, nextItem);
      prevEnd--;
      nextEnd--;
      afterNode = prevEndNode;
      prevEndNode = prevEndNode!.previousSibling;
      if (prevEnd < prevStart || nextEnd < nextStart) break fixes;
      item = items[prevEnd];
      nextItem = next[nextEnd];
    }

    // Fast path to swap backward
    item = items[prevEnd];
    nextItem = next[nextStart];
    while (item[key] === nextItem[key]) {
      shouldLoop = true;
      update(prevEndNode as N, nextItem);
      sibling = prevEndNode!.previousSibling;
      parent.insertBefore(prevEndNode!, nextStartNode);
      prevEndNode = sibling;
      nextStart++;
      prevEnd--;
      if (prevEnd < prevStart || nextEnd < nextStart) break fixes;
      item = items[prevEnd];
      nextItem = next[nextStart];
    }

    // Fast path to swap forward
    item = items[prevStart];
    nextItem = next[nextEnd];
    while (item[key] === nextItem[key]) {
      shouldLoop = true;
      update(prevStartNode as N, nextItem);
      sibling = prevStartNode!.nextSibling;
      parent.insertBefore(prevStartNode!, afterNode!);
      prevStart++;
      afterNode = prevStartNode;
      prevStartNode = sibling;
      nextEnd--;
      if (prevEnd < prevStart || nextEnd < nextStart) break fixes;
      item = items[prevStart];
      nextItem = next[nextEnd];
    }
  }

  // Fast path for shrink
  if (nextEnd < nextStart) {
    if (prevStart <= prevEnd) {
      let prevNode: ChildNode | null;
      while (prevStart <= prevEnd) {
        if (prevEnd === 0) {
          (prevEndNode as ChildNode).remove();
        } else {
          prevNode = prevEndNode!.previousSibling;
          (prevEndNode as ChildNode).remove();
          prevEndNode = prevNode;
        }
        prevEnd--;
      }
    }
    return;
  }

  // Fast path for add
  if (prevEnd < prevStart) {
    if (nextStart <= nextEnd) {
      let row: Node;
      const mode = afterNode ? 1 : 0;
      while (nextStart <= nextEnd) {
        row = create(next[nextStart]);
        if (mode) {
          parent.insertBefore(row, afterNode!);
        } else {
          parent.appendChild(row);
        }
        nextStart++;
      }
    }
    return;
  }

  // Previous position per incoming position; -1 marks a new row
  const positions = new Array<number>(nextEnd + 1 - nextStart);
  for (let i = nextStart; i <= nextEnd; i++) positions[i] = -1;

  // Index of each incoming item key
  const index = new Map();
  for (let i = nextStart; i <= nextEnd; i++) index.set(next[i][key], i);

  let reused = nextStart + length - 1 - nextEnd;
  const toRemove: number[] = [];

  for (let i = prevStart; i <= prevEnd; i++) {
    if (index.has(items[i][key])) {
      positions[index.get(items[i][key])] = i;
      reused++;
    } else {
      toRemove.push(i);
    }
  }

  // Fast path for full replace
  if (reused === 0) {
    if (beforeNode !== undefined || afterNode !== undefined) {
      let node = beforeNode === undefined ? parent.firstChild : beforeNode.nextSibling;
      let nextNode: ChildNode | null;

      if (afterNode === undefined) afterNode = null;

      while (node !== afterNode) {
        nextNode = node!.nextSibling;
        node!.remove();
        node = nextNode;
        prevStart++;
      }
    } else {
      parent.textContent = "";
    }

    let row: Node;
    const mode = afterNode ? 1 : 0;
    for (let i = nextStart; i <= nextEnd; i++) {
      row = create(next[i]);
      if (mode) {
        parent.insertBefore(row, afterNode!);
      } else {
        parent.appendChild(row);
      }
    }

    return;
  }

  // Keep the longest increasing subsequence in place
  const lis = findLIS(positions, nextStart);

  // Collect the remaining rows from the DOM
  const rows: (Node | null)[] = [];
  let cursor = prevStartNode;
  for (let i = prevStart; i <= prevEnd; i++) {
    rows[i] = cursor;
    cursor = cursor!.nextSibling;
  }

  for (let i = 0; i < toRemove.length; i++) {
    (rows[toRemove[i]] as ChildNode).remove();
  }

  let lisIndex = lis.length - 1;
  let row: Node;
  for (let i = nextEnd; i >= nextStart; i--) {
    if (lis[lisIndex] === i) {
      afterNode = rows[positions[lis[lisIndex]]];
      update(afterNode as N, next[i]);
      lisIndex--;
    } else {
      if (positions[i] === -1) {
        row = create(next[i]);
      } else {
        row = rows[positions[i]]!;
        update(row as N, next[i]);
      }
      parent.insertBefore(row, afterNode!);
      afterNode = row;
    }
  }
};
