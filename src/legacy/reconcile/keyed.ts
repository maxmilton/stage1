// oxlint-disable complexity id-length no-continue no-labels no-multi-assign no-param-reassign typescript/no-non-null-assertion typescript/no-unsafe-member-access typescript/prefer-for-of

import { noop } from "../utils.ts";

// https://github.com/adamhaile/surplus/blob/master/src/runtime/content.ts#L396C10-L396C30
const findGreatestIndexLEQ = (seq: readonly number[], n: number) => {
  // Invariant: lo is guaranteed to be index of a value <= n, hi to be >
  // therefore, they actually start out of range: (-1, last + 1)
  let lo = -1;
  let hi = seq.length;

  // fast path for simple increasing sequences
  if (hi > 0 && seq[hi - 1] <= n) return hi - 1;

  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (seq[mid] > n) {
      hi = mid;
    } else {
      lo = mid;
    }
  }

  return lo;
};

// Return an array of the indices of ns that comprise the longest increasing subsequence within ns
// https://github.com/adamhaile/surplus/blob/master/src/runtime/content.ts#L368C10-L368C46
const longestPositiveIncreasingSubsequence = (ns: readonly number[], nextStart: number) => {
  const seq: number[] = [];
  const is: number[] = [];
  const predecessors = new Array<number>(ns.length);
  const len = ns.length;
  let i = nextStart;
  let l = -1;

  for (; i < len; i++) {
    const n = ns[i];
    if (n < 0) continue;
    const j = findGreatestIndexLEQ(seq, n);
    if (j !== -1) predecessors[i] = is[j];
    if (j === l) {
      l++;
      seq[l] = n;
      is[l] = i;
    } else if (n < seq[j + 1]) {
      seq[j + 1] = n;
      is[j + 1] = i;
    }
  }

  for (i = is[l]; l >= 0; i = predecessors[i], l--) {
    seq[l] = i;
  }

  return seq;
};

// This is almost straightforward implementation of reconciliation algorithm
// based on ivi documentation:
// https://github.com/localvoid/ivi/blob/2c81ead934b9128e092cc2a5ef2d3cabc73cb5dd/packages/ivi/src/vdom/implementation.ts#L1366
// With some fast paths from Surplus implementation:
// https://github.com/adamhaile/surplus/blob/master/src/runtime/content.ts#L86
//
// How this implementation differs from others, is that it's working directly with items,
// without maintaining nodes arrays, and uses dom props firstChild/lastChild/nextSibling
// for markers moving.
export const reconcile = <T, N extends Node>(
  key: keyof T,
  parent: Element,
  prevItems: readonly T[],
  nextItems: readonly T[],
  create: (item: T) => N,
  update: (row: N, item: T) => void = noop,
  beforeNode?: Node,
  afterNode?: Node | null,
): void => {
  const nextLength = nextItems.length;

  // Fast path for clear
  if (nextLength === 0) {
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
  if (prevItems.length === 0) {
    const willInsert = afterNode !== undefined;
    let index = 0;
    let node: Node;
    for (; index < nextLength; index++) {
      node = create(nextItems[index]);
      if (willInsert) {
        parent.insertBefore(node, afterNode!);
      } else {
        parent.appendChild(node);
      }
    }
    return;
  }

  let prevStart = 0;
  let nextStart = 0;
  let shouldLoop = true;
  let prevEnd = prevItems.length - 1;
  let nextEnd = nextLength - 1;
  let a: T;
  let b: T;
  let prevStartNode: Node | null = beforeNode ? beforeNode.nextSibling : parent.firstChild;
  let nextStartNode = prevStartNode;
  let prevEndNode: Node | null = afterNode ? afterNode.previousSibling : parent.lastChild;

  fixes: while (shouldLoop) {
    shouldLoop = false;
    let tmpNode: ChildNode | null;

    // Skip prefix
    a = prevItems[prevStart];
    b = nextItems[nextStart];
    while (a[key] === b[key]) {
      // The matching prefix still has its existing row, as for the suffix below.
      update(prevStartNode as N, b);
      prevStart++;
      nextStart++;
      nextStartNode = prevStartNode = prevStartNode!.nextSibling;
      if (prevEnd < prevStart || nextEnd < nextStart) break fixes;
      a = prevItems[prevStart];
      b = nextItems[nextStart];
    }

    // Skip suffix
    a = prevItems[prevEnd];
    b = nextItems[nextEnd];
    while (a[key] === b[key]) {
      update(prevEndNode as N, b);
      prevEnd--;
      nextEnd--;
      afterNode = prevEndNode;
      prevEndNode = prevEndNode!.previousSibling;
      if (prevEnd < prevStart || nextEnd < nextStart) break fixes;
      a = prevItems[prevEnd];
      b = nextItems[nextEnd];
    }

    // Fast path to swap backward
    a = prevItems[prevEnd];
    b = nextItems[nextStart];
    while (a[key] === b[key]) {
      shouldLoop = true;
      update(prevEndNode as N, b);
      tmpNode = prevEndNode!.previousSibling;
      parent.insertBefore(prevEndNode!, nextStartNode);
      prevEndNode = tmpNode;
      nextStart++;
      prevEnd--;
      if (prevEnd < prevStart || nextEnd < nextStart) break fixes;
      a = prevItems[prevEnd];
      b = nextItems[nextStart];
    }

    // Fast path to swap forward
    a = prevItems[prevStart];
    b = nextItems[nextEnd];
    while (a[key] === b[key]) {
      shouldLoop = true;
      update(prevStartNode as N, b);
      tmpNode = prevStartNode!.nextSibling;
      parent.insertBefore(prevStartNode!, afterNode!);
      prevStart++;
      afterNode = prevStartNode;
      prevStartNode = tmpNode;
      nextEnd--;
      if (prevEnd < prevStart || nextEnd < nextStart) break fixes;
      a = prevItems[prevStart];
      b = nextItems[nextEnd];
    }
  }

  // Fast path for shrink
  if (nextEnd < nextStart) {
    if (prevStart <= prevEnd) {
      let next: ChildNode | null;
      while (prevStart <= prevEnd) {
        if (prevEnd === 0) {
          (prevEndNode as ChildNode).remove();
        } else {
          next = prevEndNode!.previousSibling;
          (prevEndNode as ChildNode).remove();
          prevEndNode = next;
        }
        prevEnd--;
      }
    }
    return;
  }

  // Fast path for add
  if (prevEnd < prevStart) {
    if (nextStart <= nextEnd) {
      let node: Node;
      const mode = afterNode ? 1 : 0;
      while (nextStart <= nextEnd) {
        node = create(nextItems[nextStart]);
        if (mode) {
          parent.insertBefore(node, afterNode!);
        } else {
          parent.appendChild(node);
        }
        nextStart++;
      }
    }
    return;
  }

  // Positions for reusing nodes from current DOM state
  const P = new Array<number>(nextEnd + 1 - nextStart);
  for (let i = nextStart; i <= nextEnd; i++) P[i] = -1;

  // Index to resolve position from current to new
  const I = new Map();
  for (let i = nextStart; i <= nextEnd; i++) I.set(nextItems[i][key], i);

  let reusingNodes = nextStart + nextLength - 1 - nextEnd;
  const toRemove: number[] = [];

  for (let i = prevStart; i <= prevEnd; i++) {
    if (I.has(prevItems[i][key])) {
      P[I.get(prevItems[i][key])] = i;
      reusingNodes++;
    } else {
      toRemove.push(i);
    }
  }

  // Fast path for full replace
  if (reusingNodes === 0) {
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

    let node: Node;
    const mode = afterNode ? 1 : 0;
    for (let i = nextStart; i <= nextEnd; i++) {
      node = create(nextItems[i]);
      if (mode) {
        parent.insertBefore(node, afterNode!);
      } else {
        parent.appendChild(node);
      }
    }

    return;
  }

  // What else?
  const longestSeq = longestPositiveIncreasingSubsequence(P, nextStart);

  // Collect nodes to work with them
  const nodes: (Node | null)[] = [];
  let tmpC = prevStartNode;
  for (let i = prevStart; i <= prevEnd; i++) {
    nodes[i] = tmpC;
    tmpC = tmpC!.nextSibling;
  }

  for (let i = 0; i < toRemove.length; i++) {
    (nodes[toRemove[i]] as ChildNode).remove();
  }

  let lisIdx = longestSeq.length - 1;
  let row: Node;
  for (let i = nextEnd; i >= nextStart; i--) {
    if (longestSeq[lisIdx] === i) {
      afterNode = nodes[P[longestSeq[lisIdx]]];
      update(afterNode as N, nextItems[i]);
      lisIdx--;
    } else {
      if (P[i] === -1) {
        row = create(nextItems[i]);
      } else {
        row = nodes[P[i]]!;
        update(row as N, nextItems[i]);
      }
      parent.insertBefore(row, afterNode!);
      afterNode = row;
    }
  }
};
