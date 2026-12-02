// Keyed list rendering, after ivi's keyed list update (https://github.com/localvoid/ivi). Rows are
// tracked in an array rather than read back from the DOM, so other nodes in the parent (such as
// whitespace from markup) cannot be mistaken for rows. Rows matched at either end are kept, a row
// that crossed to the other end is moved there directly, and the rest are placed right to left
// around the longest run of rows that kept their order, so no row moves unless it has to. New rows
// with no others left to place go in in order.
//
// The full tier imports no signal module here: `list` returns the rows function, and
// the app wires it with its tier's sub, `sub(items, rows)`. The list only reconciles: it keeps no
// state per row beyond the row itself and exposes none, so finding a row (to select it, say) is the
// app's, which already holds what it needs (README "Selecting a row"). The list never touches
// owners: what `create` and `update` make belongs to whatever calls the rows function (on the full
// tier, the sub, until it is disposed). Rows that own effects opt in through `drop`, which runs for
// each row the list removes, clears or replaces, while the row is still in the DOM.
// The list keeps the items array it is given and diffs the next call's against it, so an array it
// has rendered must not change in place (pass a new one); if it did, a dev build throws at the
// list's next call (./dev.ts).
// An item changed in place keeps its row as rendered: `update` runs only for a new object.
// `create`, `update` and `drop` must not throw (unsupported: the rows no longer match the items,
// a connected parent can remain detached in production); a dev build restores the parent and
// wraps the error. Calling the rows function again while it reconciles is unsupported; a dev build throws. When a stage1 or
// stage1/lite sub runs the reconcile, a create, update or drop callback that writes the items
// reconciles again after it (those subs deliver a write made in a callback after that callback
// returns). A write delivered at once re-enters: under stage1/ultralite's sub (it has no batch), or
// on any tier when the rows function was called outside every callback and batch. Dev builds also
// tell a full core when a create or update runs (`watchRows` in ./dev.ts), so it can warn about
// what rows make outside a scope.
// Unspecified: duplicate keys; `drop`'s extra arguments on clear and replace.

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
  const predecessors = new Int32Array(length);
  const tails = new Int32Array(length);
  let top = -1;
  for (let i = 0; i < length; i++) {
    const position = positions[i];
    if (!position) continue;
    // Values are distinct, so the search lands on a tail above position unless all are below
    let lo = 0;
    let hi = top;
    if (top < 0 || positions[tails[top]] < position) lo = top + 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (positions[tails[mid]] < position) lo = mid + 1;
      else hi = mid;
    }
    if (lo) predecessors[i] = tails[lo - 1];
    tails[lo] = i;
    if (lo > top) top = lo;
  }
  for (let j = tails[top]; top-- >= 0; j = predecessors[j]) positions[j] = -1;
};

/**
 * Returns the rows function of a list in `parent`: called with items, it renders a row per item
 * and keeps the rows in step with them, matching them by `key`. `create` gets only the item.
 * `update` runs on a kept row whose item is a new object. `drop` runs on each row the list removes
 * (also when it clears or replaces them), before the row leaves the DOM; it must use only its first
 * parameter (on clear and replace it is called as `rows.forEach(drop)`, so it also gets
 * `(index, rows)`). A row that owns an effect keeps its handle (`tr.fx = effect(…)` in create,
 * `(tr) => dispose(tr.fx)` as drop); one that owns several makes them in a scope of its own
 * (`tr.s = scope(() => …)`) and drop disposes that.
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
  const insert = parent.insertBefore.bind(parent) as (node: N, before?: N) => N;
  let prevItems: readonly T[] = [];
  let rows: N[] = [];

  // Every row goes, each dropped first, and the new rows are built off-document (measured
  // faster: no per-insert work)
  const rebuild = /*@__NOINLINE__*/ (nextItems: readonly T[]): N[] => {
    // drop gets (row, index, rows) here (documented in list's JSDoc)
    // oxlint-disable-next-line unicorn/no-array-for-each unicorn/no-array-callback-reference
    if (drop) rows.forEach(drop);
    parent.textContent = "";
    const host = nextItems.length > 0 && parent.isConnected ? parent.parentNode : null;
    const after = parent.nextSibling;
    if (host) parent.remove();
    // Restore the parent on a failed rebuild in development only; the production loop is direct.
    // The small duplicate loop avoids a production closure or call.
    if (process.env.NODE_ENV !== "production") {
      try {
        const length = nextItems.length;
        const built = new Array<N>(length);
        for (let i = 0; i < length; i++) parent.appendChild((built[i] = create(nextItems[i])));
        return built;
      } finally {
        if (host) host.insertBefore(parent, after);
      }
    }
    // A loop, not `nextItems.map(create)`: map would also pass create the index and the array, and
    // measured 1.2× slower in JSC and in V8's optimising tier. Preallocated, as map's result is.
    const length = nextItems.length;
    const built = new Array<N>(length);
    for (let i = 0; i < length; i++) parent.appendChild((built[i] = create(nextItems[i])));
    if (host) host.insertBefore(parent, after);
    return built;
  };

  // oxlint-disable-next-line complexity
  const reconcile = /*@__NOINLINE__*/ (nextItems: readonly T[]): N[] => {
    const length = nextItems.length;
    let prevEnd = prevItems.length - 1;
    if (!length || prevEnd < 0) return rebuild(nextItems);

    let prevStart = 0;
    let nextEnd = length - 1;

    // Rows kept in place at the start, identity first so unchanged items skip the key reads
    const min = length <= prevEnd ? length : prevEnd + 1;
    for (; prevStart < min; prevStart++) {
      const prevItem = prevItems[prevStart];
      const nextItem = nextItems[prevStart];
      if (prevItem !== nextItem) {
        if (prevItem[key] !== nextItem[key]) break;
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
      const prevFirst = prevItems[prevStart];
      const nextFirst = nextItems[nextStart];
      if (prevFirst === nextFirst || prevFirst[key] === nextFirst[key]) {
        if (prevFirst !== nextFirst) update(rows[prevStart], nextFirst);
        result[nextStart++] = rows[prevStart++];
        continue;
      }
      const prevLast = prevItems[prevEnd];
      const nextLast = nextItems[nextEnd];
      if (prevLast === nextLast || prevLast[key] === nextLast[key]) {
        if (prevLast !== nextLast) update(rows[prevEnd], nextLast);
        result[nextEnd--] = rows[prevEnd--];
      } else if (prevLast[key] === nextFirst[key]) {
        if (prevLast !== nextFirst) update(rows[prevEnd], nextFirst);
        insert((result[nextStart++] = rows[prevEnd--]), rows[prevStart]);
      } else if (prevFirst[key] === nextLast[key]) {
        if (prevFirst !== nextLast) update(rows[prevStart], nextLast);
        insert((result[nextEnd] = rows[prevStart++]), result[nextEnd-- + 1]);
      } else break;
    }

    if (prevStart > prevEnd) {
      // In order before one node, so an append inserts before no row: in Chromium,
      // inserting before a row makes `:nth-*` rules restyle every row
      for (let i = nextStart; i <= nextEnd; i++)
        insert((result[i] = create(nextItems[i])), result[nextEnd + 1]);
    } else {
      // Also when every new item matched at an end (the map is then empty, and the rows left are
      // removed below): one removal site, so a list pays for one drop guard here and one on clear
      const index = new Map<T[K], number>();
      for (let i = nextStart; i <= nextEnd; i++) index.set(nextItems[i][key], i);
      // Nothing matched at either end and no key survives: replace everything
      if (!prevStart && prevEnd === prevItems.length - 1) {
        let i = 0;
        while (i <= prevEnd && !index.has(prevItems[i][key])) i++;
        if (i > prevEnd) return rebuild(nextItems);
      }
      // Old position + 1 per new position; 0 marks a new row
      const oldPositions = new Int32Array(nextEnd - nextStart + 1);
      let lastIndex = 0;
      let moved = false;
      for (let i = prevStart; i <= prevEnd; i++) {
        const row = rows[i];
        const j = index.get(prevItems[i][key]);
        if (j === undefined) {
          if (drop) drop(row);
          row.remove();
        } else {
          if (j < lastIndex) moved = true;
          else lastIndex = j;
          oldPositions[j - nextStart] = i + 1;
          if (prevItems[i] !== nextItems[j]) update(row, nextItems[j]);
          result[j] = row;
        }
      }
      if (moved) markLIS(oldPositions);
      for (let i = nextEnd; i >= nextStart; i--) {
        const oldPosition = oldPositions[i - nextStart];
        if (!oldPosition) insert((result[i] = create(nextItems[i])), result[i + 1]);
        else if (oldPosition > 0 && moved) insert(result[i], result[i + 1]);
      }
    }
    return result;
  };

  const apply = (nextItems: readonly T[]): void => {
    rows = reconcile(nextItems);
    prevItems = nextItems;
  };
  return process.env.NODE_ENV === "production" ? apply : guardList(apply);
};
