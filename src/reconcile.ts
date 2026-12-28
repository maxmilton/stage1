// Keyed reconciliation after ivi (https://github.com/localvoid/ivi). Track rows in an
// array so stray DOM nodes cannot be mistaken for rows. Match the ends first, moving a
// row directly if it crossed to the opposite end. If no old rows remain to match, insert
// new rows in order. For a mixed range, place rows right to left, leaving a longest
// increasing subsequence of retained rows in place.
//
// - Wire the returned function with `sub(items, rows)` from the chosen tier. The list owns
//   no reactive resources. In full, work created under the subscription survives row
//   removal unless the caller disposes it. See README "Selecting a row" for lookup.
// - The list retains the rendered array for the next diff. Pass a new array and replace
//   changed items. Mutating an item in place leaves its row unchanged.
// - Callbacks must neither throw nor re-enter reconciliation. Full, semilite, and lite
//   subscriptions defer delivery of writes until the callback returns. Ultralite or a
//   direct call outside a delivery hold can re-enter immediately.
// - Development builds guard against reentry and array mutation (./dev.ts) and restore
//   a detached parent if rebuilding fails. A failed reconcile can leave rows out of sync
//   with items, and in production the parent can remain detached.

// oxlint-disable id-length no-bitwise no-continue oxclippy/similar-names
// oxlint-disable node/no-process-env

import { guardList, watchRows } from "./dev.ts";
import { noop } from "./utils.ts";

/**
 * Marks with -1 the entries of `positions` in its longest increasing subsequence,
 * ignoring zeros. https://en.wikipedia.org/wiki/Longest_increasing_subsequence
 */
const markLIS = /*@__NOINLINE__*/ (positions: Int32Array): void => {
  const length = positions.length;
  const prev = new Int32Array(length);
  const tails = new Int32Array(length);
  let top = -1;
  for (let i = 0; i < length; i++) {
    const v = positions[i];
    if (!v) continue;
    // Values are distinct, so the search lands on a tail above v unless all are below
    let lo = 0;
    let hi = top;
    if (top < 0 || positions[tails[top]] < v) lo = top + 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (positions[tails[mid]] < v) lo = mid + 1;
      else hi = mid;
    }
    if (lo) prev[i] = tails[lo - 1];
    tails[lo] = i;
    if (lo > top) top = lo;
  }
  for (let j = tails[top]; top-- >= 0; j = prev[j]) positions[j] = -1;
};

/**
 * Returns a function that renders one row per item in a dedicated `parent`.
 * Item keys must be unique. `create` receives only the item. `update` runs when a
 * retained key gets a new item object.
 * `drop` runs before removal, including on clear and replacement. Use only its first
 * argument, the row. Any extra arguments are unspecified.
 *
 * For row-owned resources, create a scope in `create`, store its handle on the row, and
 * dispose it in `drop`.
 */
export const list = <T, K extends keyof T, N extends ChildNode>(
  parent: Element,
  key: K,
  create: (item: T) => N,
  update: (row: N, item: T) => void = noop,
  drop?: (row: N) => void,
): ((items: readonly T[]) => void) => {
  if (process.env.NODE_ENV !== "production") {
    // oxlint-disable-next-line no-param-reassign
    [create, update] = watchRows(create, update, drop);
  }
  // An undefined reference node appends, as for null
  const insert = parent.insertBefore.bind(parent) as (row: N, before?: N) => N;
  let items: readonly T[] = [];
  let rows: N[] = [];

  // Every row goes, each dropped first, and the new rows are built off-document (measured
  // faster: no per-insert work)
  const rebuild = /*@__NOINLINE__*/ (next: readonly T[]): N[] => {
    // forEach also passes the index and array. Only the row is part of the API.
    // oxlint-disable-next-line unicorn/no-array-for-each unicorn/no-array-callback-reference
    if (drop) rows.forEach(drop);
    parent.textContent = "";
    const host = next.length > 0 && parent.isConnected ? parent.parentNode : null;
    const after = parent.nextSibling;
    if (host) parent.remove();
    // Restore the parent on a failed rebuild in development only; the production loop is direct.
    // The small duplicate loop avoids a production closure or call.
    if (process.env.NODE_ENV !== "production") {
      try {
        const length = next.length;
        const built = new Array<N>(length);
        for (let i = 0; i < length; i++) parent.appendChild((built[i] = create(next[i])));
        return built;
      } finally {
        if (host) host.insertBefore(parent, after);
      }
    }
    // A loop, not `next.map(create)`: map would also pass create the index and the array, and
    // measured 1.2× slower in JSC and in V8's optimising tier. Preallocated, as map's result is.
    const length = next.length;
    const built = new Array<N>(length);
    for (let i = 0; i < length; i++) parent.appendChild((built[i] = create(next[i])));
    if (host) host.insertBefore(parent, after);
    return built;
  };

  // oxlint-disable-next-line complexity
  const reconcile = /*@__NOINLINE__*/ (next: readonly T[]): N[] => {
    const length = next.length;
    let prevEnd = items.length - 1;
    if (!length || prevEnd < 0) return rebuild(next);

    let prevStart = 0;
    let nextEnd = length - 1;

    // Rows kept in place at the start, identity first so unchanged items skip the key reads
    const min = length <= prevEnd ? length : prevEnd + 1;
    for (; prevStart < min; prevStart++) {
      const item = items[prevStart];
      const nextItem = next[prevStart];
      if (item !== nextItem) {
        if (item[key] !== nextItem[key]) break;
        update(rows[prevStart], nextItem);
      }
    }
    // Every row kept in place: the list keeps its array
    if (prevStart === length && prevStart > prevEnd) return rows;
    // A pure append can extend rows in place. Otherwise keep the prefix with a native copy;
    // the remaining slots are overwritten as rows are placed from both ends.
    const result = prevStart > prevEnd ? rows : rows.slice(0, length);
    result.length = length;
    let nextStart = prevStart;

    // Match rows at both ends, identity first so unchanged items skip the key reads; a row that
    // crossed to the other end is moved there directly. Each end's item is read once per pass
    while (prevStart <= prevEnd && nextStart <= nextEnd) {
      const first = items[prevStart];
      const nextFirst = next[nextStart];
      if (first === nextFirst || first[key] === nextFirst[key]) {
        if (first !== nextFirst) update(rows[prevStart], nextFirst);
        result[nextStart++] = rows[prevStart++];
        continue;
      }
      const last = items[prevEnd];
      const nextLast = next[nextEnd];
      if (last === nextLast || last[key] === nextLast[key]) {
        if (last !== nextLast) update(rows[prevEnd], nextLast);
        result[nextEnd--] = rows[prevEnd--];
      } else if (last[key] === nextFirst[key]) {
        if (last !== nextFirst) update(rows[prevEnd], nextFirst);
        insert((result[nextStart++] = rows[prevEnd--]), rows[prevStart]);
      } else if (first[key] === nextLast[key]) {
        if (first !== nextLast) update(rows[prevStart], nextLast);
        insert((result[nextEnd] = rows[prevStart++]), result[nextEnd-- + 1]);
      } else break;
    }

    if (prevStart > prevEnd) {
      // In order before one node, so an append inserts before no row: in Chromium,
      // inserting before a row makes `:nth-*` rules restyle every row
      for (let i = nextStart; i <= nextEnd; i++)
        insert((result[i] = create(next[i])), result[nextEnd + 1]);
    } else {
      // Also when every new item matched at an end (the map is then empty, and the rows left are
      // removed below): one removal site, so a list pays for one drop guard here and one on clear
      const index = new Map<T[K], number>();
      for (let i = nextStart; i <= nextEnd; i++) index.set(next[i][key], i);
      // Nothing matched at either end and no key survives: replace everything
      if (!prevStart && prevEnd === items.length - 1) {
        let i = 0;
        while (i <= prevEnd && !index.has(items[i][key])) i++;
        if (i > prevEnd) return rebuild(next);
      }
      // Previous position + 1 per next position; 0 marks a new row
      const positions = new Int32Array(nextEnd - nextStart + 1);
      let lastIndex = 0;
      let moved = false;
      for (let i = prevStart; i <= prevEnd; i++) {
        const row = rows[i];
        const j = index.get(items[i][key]);
        if (j === undefined) {
          if (drop) drop(row);
          row.remove();
        } else {
          if (j < lastIndex) moved = true;
          else lastIndex = j;
          positions[j - nextStart] = i + 1;
          if (items[i] !== next[j]) update(row, next[j]);
          result[j] = row;
        }
      }
      if (moved) markLIS(positions);
      for (let i = nextEnd; i >= nextStart; i--) {
        const position = positions[i - nextStart];
        if (!position) insert((result[i] = create(next[i])), result[i + 1]);
        else if (position > 0 && moved) insert(result[i], result[i + 1]);
      }
    }
    return result;
  };

  const apply = (next: readonly T[]): void => {
    rows = reconcile(next);
    items = next;
  };
  return process.env.NODE_ENV === "production" ? apply : guardList(apply);
};
