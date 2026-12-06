// The table suite's groups and case names (stable: records compare by them); cases.ts runs each
// group's cases in this order. Units: ms per action on one table (README.md); `mem_*` bytes per row.

import type { Handle, Source } from "../tiers/groups.ts";

/** One table row's data, as js-framework-benchmark's app keeps it. */
export interface Item {
  readonly id: number;
  readonly label: string;
}

/** A tier's core and its keyed list (variants/*.ts). */
export interface TableApi {
  signal: <T>(value: T) => Source<T>;
  set: <T>(signal: Source<T>, value: T) => void;
  sub: <T>(source: Source<T>, fn: (value: T) => void) => Handle;
  dispose: (handle: Handle) => void;
  list: <RowNode extends ChildNode>(
    parent: Element,
    key: "id",
    create: (item: Item) => RowNode,
    update?: (row: RowNode, item: Item) => void,
  ) => (items: readonly Item[]) => void;
}

export const GROUPS = {
  ops: {
    cases: ["create1k", "replace1k", "update10th", "swap", "remove", "append1k", "clear1k"],
  },
  big: { cases: ["create10k"] },
  mem: { cases: ["mem_rows1k"] },
} as const;
