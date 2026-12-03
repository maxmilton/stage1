// oxlint-disable unicorn/no-new-array prefer-destructuring -- preserve baseline code
// Benchmark baseline from eb9a398.
// Keyed list rendering, after ivi's keyed list update (https://github.com/localvoid/ivi). Rows are
// tracked in an array rather than read back from the DOM, so other nodes in the parent (such as
// whitespace from markup) cannot be mistaken for rows. Rows matched at either end are kept, a row
// that crossed to the other end is moved there directly, and the rest are placed right to left
// around the longest run of rows that kept their order, so no row moves unless it has to. New rows
// with no others left to place go in in order.
//
// One module for every tier, and it imports no signal module: `list` returns the rows function, and
// the app wires it with its tier's `sub()`, `sub(items, rows)`. The list only reconciles: it keeps no
// state per row beyond the row itself and exposes none, so finding a row (to select it, say) is the
// app's, which already holds what it needs (README "Selecting a row"). The list never touches
// owners: what `create` and `update` make belongs to whatever calls the rows function (on the full
// tier, the subscription, until it is disposed). Rows that own effects opt in through `drop`, which runs for
// each row the list removes, clears or replaces, while the row is still in the DOM.
// The list keeps the items array it is given and diffs the next call's against it, so an array it
// has rendered must not change in place (pass a new one); if it did, a dev build throws at the
// list's next call (./dev.ts).
// An item changed in place keeps its row as rendered: `update` runs only for a new object.
// `create`, `update` and `drop` must not throw (unsupported: the rows no longer match the items,
// though a connected parent is put back); a dev build says so, wrapping the error. Calling the rows
// function again while it reconciles is unsupported; a dev build throws. When a stage1 or
// stage1/lite subscription runs the reconcile, a create, update or drop callback that writes the items
// reconciles again after it (those subscriptions deliver a write made in a callback after that callback
// returns). A write delivered at once re-enters: under stage1/ultralite's subscription (it has no batch), or
// on any tier when the rows function was called outside every callback and batch. Dev builds also
// tell a full core when a create or update runs (`watchRows` in ./dev.ts), so it can warn about
// what rows make outside a scope.
// Unspecified: duplicate keys; `drop`'s extra arguments on clear and replace.

// oxlint-disable id-length no-bitwise no-continue oxclippy/similar-names
// oxlint-disable node/no-process-env no-negated-condition unicorn/no-negated-condition

import { checkItems, recheckItems, report, watchRows } from "stage1/src/dev.ts";
import { noop } from "stage1/src/utils.ts";

/**
 * Marks with -1 the entries of `a` in its longest increasing subsequence,
 * ignoring zeros. https://en.wikipedia.org/wiki/Longest_increasing_subsequence
 */
const markLIS = /*@__NOINLINE__*/ (a: Int32Array): void => {
  const length = a.length;
  const parent = new Int32Array(length);
  const tails = new Int32Array(length);
  let top = -1;
  for (let i = 0; i < length; i++) {
    const k = a[i];
    if (!k) continue;
    // Values are distinct, so the search lands on a tail above k unless all are below
    let lo = 0;
    let hi = top;
    if (top < 0 || a[tails[top]] < k) lo = top + 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (a[tails[mid]] < k) lo = mid + 1;
      else hi = mid;
    }
    if (lo) parent[i] = tails[lo - 1];
    tails[lo] = i;
    if (lo > top) top = lo;
  }
  for (let j = tails[top]; top-- >= 0; j = parent[j]) a[j] = -1;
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
  update: (node: N, item: T) => void = noop,
  drop?: (node: N) => void,
): ((items: readonly T[]) => void) => {
  // Dev builds only: a reconcile is running (a write to the items delivered at once re-enters)
  let busy = false;
  if (process.env.NODE_ENV !== "production") {
    // oxlint-disable-next-line no-param-reassign
    [create, update] = watchRows(create, update, drop);
  }
  // An undefined reference node appends, as for null
  const insert = parent.insertBefore.bind(parent) as (node: N, before?: N) => N;
  let data: readonly T[] = [];
  let rows: N[] = [];

  // Every row goes, each dropped first, and the new rows are built off-document (measured
  // faster: no per-insert work)
  const rebuild = /*@__NOINLINE__*/ (next: readonly T[]): N[] => {
    // drop gets (row, index, rows) here (documented in list's JSDoc)
    // oxlint-disable-next-line unicorn/no-array-for-each unicorn/no-array-callback-reference
    if (drop) rows.forEach(drop);
    parent.textContent = "";
    const host = next.length > 0 && parent.isConnected ? parent.parentNode : null;
    const after = parent.nextSibling;
    if (host) parent.remove();
    // A throwing create (unsupported) still leaves the parent where it was
    try {
      // A loop, not `next.map(create)`: map would also pass create the index and the array, and
      // measured 1.2× slower in JSC and in V8's optimising tier. Preallocated, as map's result is
      const length = next.length;
      const built = new Array<N>(length);
      for (let i = 0; i < length; i++) parent.appendChild((built[i] = create(next[i])));
      return built;
    } finally {
      if (host) host.insertBefore(parent, after);
    }
  };

  // oxlint-disable-next-line complexity
  const reconcile = /*@__NOINLINE__*/ (next: readonly T[]): N[] => {
    const length = next.length;
    let aEnd = data.length - 1;
    if (!length || aEnd < 0) return rebuild(next);

    let aStart = 0;
    let bEnd = length - 1;

    // Rows kept in place at the start, identity first so unchanged items skip the key reads
    const min = length <= aEnd ? length : aEnd + 1;
    for (; aStart < min; aStart++) {
      const a = data[aStart];
      const b = next[aStart];
      if (a !== b) {
        if (a[key] !== b[key]) break;
        update(rows[aStart], b);
      }
    }
    // Every row kept in place: the list keeps its array
    if (aStart === length && aStart > aEnd) return rows;
    // Preallocated: rows are placed from both ends
    const result = new Array<N>(length);
    for (let i = 0; i < aStart; i++) result[i] = rows[i];
    let bStart = aStart;

    // Match rows at both ends, identity first so unchanged items skip the key reads; a row that
    // crossed to the other end is moved there directly. Each end's item is read once per pass
    while (aStart <= aEnd && bStart <= bEnd) {
      const first = data[aStart];
      const start = next[bStart];
      if (first === start || first[key] === start[key]) {
        if (first !== start) update(rows[aStart], start);
        result[bStart++] = rows[aStart++];
        continue;
      }
      const final = data[aEnd];
      const end = next[bEnd];
      if (final === end || final[key] === end[key]) {
        if (final !== end) update(rows[aEnd], end);
        result[bEnd--] = rows[aEnd--];
      } else if (final[key] === start[key]) {
        if (final !== start) update(rows[aEnd], start);
        insert((result[bStart++] = rows[aEnd--]), rows[aStart]);
      } else if (first[key] === end[key]) {
        if (first !== end) update(rows[aStart], end);
        insert((result[bEnd] = rows[aStart++]), result[bEnd-- + 1]);
      } else break;
    }

    if (aStart > aEnd) {
      // In order before one node, so an append inserts before no row: in Chromium,
      // inserting before a row makes `:nth-*` rules restyle every row
      for (let i = bStart; i <= bEnd; i++) insert((result[i] = create(next[i])), result[bEnd + 1]);
    } else {
      // Also when every new item matched at an end (the map is then empty, and the rows left are
      // removed below): one removal site, so a list pays for one drop guard here and one on clear
      const index = new Map<T[K], number>();
      for (let i = bStart; i <= bEnd; i++) index.set(next[i][key], i);
      // Nothing matched at either end and no key survives: replace everything
      if (!aStart && aEnd === data.length - 1) {
        let i = 0;
        while (i <= aEnd && !index.has(data[i][key])) i++;
        if (i > aEnd) return rebuild(next);
      }
      // Old position + 1 per new position; 0 marks a new row
      const sources = new Int32Array(bEnd - bStart + 1);
      let last = 0;
      let moved = false;
      for (let i = aStart; i <= aEnd; i++) {
        const row = rows[i];
        const j = index.get(data[i][key]);
        if (j === undefined) {
          if (drop) drop(row);
          row.remove();
        } else {
          if (j < last) moved = true;
          else last = j;
          sources[j - bStart] = i + 1;
          if (data[i] !== next[j]) update(row, next[j]);
          result[j] = row;
        }
      }
      if (moved) markLIS(sources);
      for (let i = bEnd; i >= bStart; i--) {
        const source = sources[i - bStart];
        if (!source) insert((result[i] = create(next[i])), result[i + 1]);
        else if (source > 0 && moved) insert(result[i], result[i + 1]);
      }
    }
    return result;
  };

  // Not returned directly: dev builds key the list guard's state by the rows function
  // oxlint-disable-next-line oxclippy/let-and-return
  const apply = (next: readonly T[]): void => {
    if (process.env.NODE_ENV !== "production") {
      if (busy) {
        report(
          "critical",
          "a list's rows were called again during their reconcile: a write to its items from a list callback was delivered at once (stage1/ultralite, or rows called outside every callback and batch)",
        );
      }
      // After the busy check: a call made during a reconcile must not check or replace the guard's
      // copy, which is of `next` until the reconcile ends
      const old = checkItems(apply, data, next);
      busy = true;
      try {
        rows = reconcile(next);
      } catch (error) {
        // The guard's error instead if an items array changed during the reconcile
        recheckItems(apply, data, next, old, error);
        report(
          "critical",
          "a list's create, update, or drop threw; its rows no longer match its items",
          { cause: error },
        );
      } finally {
        busy = false;
      }
    } else rows = reconcile(next);
    data = next;
  };
  return apply;
};
