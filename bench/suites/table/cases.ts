// The table suite's cases: js-framework-benchmark's app per column (one `items` signal, the tier's
// keyed list subscribed to it, rows cloned from a filled template), the same code on every tier.
// One op is one action on one table: `set(items, next)` with `next` precomputed. A sample mounts
// nothing: its start state is set untimed on every table (setup), then each table takes the case's
// steps in turn; two tables' rows (id, label, order) are checked after every sample, untimed.

// A bench, not library code: loops and short names as the cases read best
// oxlint-disable id-length no-bitwise oxclippy/similar-names typescript/no-non-null-assertion

import { collect, measure, n, random } from "../../tool/hosts/common.ts";
import { bench, type Row } from "../../tool/hosts/globals.ts";
import type { CaseFilter } from "../../tool/suite.ts";
import type { Handle, Source } from "../tiers/groups.ts";
import type { Item, TableApi } from "./groups.ts";

/** Rows in a table at rest. */
const ROWS = 1000;

// js-framework-benchmark's words and row markup
const ADJECTIVES = [
  "pretty",
  "large",
  "big",
  "small",
  "tall",
  "short",
  "long",
  "handsome",
  "plain",
  "quaint",
  "clean",
  "elegant",
  "easy",
  "angry",
  "crazy",
  "helpful",
  "mushy",
  "odd",
  "unsightly",
  "adorable",
  "important",
  "inexpensive",
  "cheap",
  "expensive",
  "fancy",
];
const COLOURS = [
  "red",
  "yellow",
  "blue",
  "green",
  "pink",
  "brown",
  "purple",
  "brown",
  "white",
  "black",
  "orange",
];
const NOUNS = [
  "table",
  "chair",
  "house",
  "bbq",
  "desk",
  "car",
  "pony",
  "cookie",
  "sandwich",
  "burger",
  "pizza",
  "mouse",
  "keyboard",
];
const ROW =
  '<tr><td class="col-md-1">0</td><td class="col-md-4"><a class="lbl">x</a></td>'
  + '<td class="col-md-1"><a class="remove"><span class="remove glyphicon glyphicon-remove" '
  + 'aria-hidden="true"></span></a></td><td class="col-md-6"></td></tr>';

/** The label cell's text node in a row cloned from ROW. */
const labelOf = (tr: Element): Text => tr.childNodes[1].firstChild!.firstChild as Text;

const update = (tr: HTMLTableRowElement, item: Item): void => {
  labelOf(tr).data = item.label;
};

const draw = random(7);
let nextId = 1;
/** `count` new rows' data, the same for every column. */
const build = (count: number): Item[] =>
  Array.from({ length: count }, () => ({
    id: nextId++,
    label: `${ADJECTIVES[draw() % ADJECTIVES.length]} ${COLOURS[draw() % COLOURS.length]} ${NOUNS[draw() % NOUNS.length]}`,
  }));

interface Table {
  node: HTMLTableElement;
  tbody: HTMLTableSectionElement;
  items: Source<readonly Item[]>;
  handle: Handle;
}

interface App {
  mount: () => Table;
  unmount: (table: Table) => void;
}

/** The app on `api` (called inside a group, so a DOM-less engine fails with the entry's message). */
const tableApp = (api: TableApi): App => {
  // What h() does (src/runtime.ts makes its template at import)
  const template = document.createElement("template");
  template.innerHTML = ROW;
  const view = template.content.firstChild as HTMLTableRowElement;
  // The template's own text nodes are filled per row, then the row is cloned: script never touches
  // the inside of a new row (the fork's stage1 app does the same)
  const idText = view.firstChild!.firstChild as Text;
  const labelText = labelOf(view);
  const create = (item: Item): HTMLTableRowElement => {
    idText.data = String(item.id);
    labelText.data = item.label;
    return view.cloneNode(true) as HTMLTableRowElement;
  };
  return {
    mount: () => {
      const node = document.createElement("table");
      const tbody = node.createTBody();
      document.body.append(node);
      const items = api.signal<readonly Item[]>([]);
      return { node, tbody, items, handle: api.sub(items, api.list(tbody, "id", create, update)) };
    },
    unmount: (table) => {
      api.dispose(table.handle);
      table.node.remove();
    },
  };
};

/** Throws unless `table` shows `items`: one row per item, in order, with its id and label. */
const check = (name: string, table: Table, items: readonly Item[]): void => {
  const { rows } = table.tbody;
  if (rows.length !== items.length)
    throw new Error(`${name}: ${rows.length} rows, expected ${items.length}`);
  for (let i = 0; i < items.length; i++) {
    const tr = rows[i];
    const item = items[i];
    if (tr.firstChild!.textContent !== String(item.id) || labelOf(tr).data !== item.label)
      throw new Error(
        `${name}: row ${i} shows ${tr.textContent}, expected ${item.id} ${item.label}`,
      );
  }
};

/** A case: every table set to `start` (untimed), then to each of `steps` in turn. */
interface Action {
  start: readonly Item[];
  steps: readonly (readonly Item[])[];
  /** Tables per sample: enough for ~2 ms or more on the fastest column. */
  tables: number;
}

const run = (api: TableApi, app: App, name: string, { start, steps, tables }: Action): Row => {
  const { set } = api;
  const all = Array.from({ length: tables }, app.mount);
  const end = steps.at(-1)!;
  const samples = measure(
    () => {
      for (const table of all) for (const step of steps) set(table.items, step);
    },
    () => {
      for (const table of all) set(table.items, start);
    },
    () => {
      check(name, all[0], end);
      check(name, all.at(-1)!, end);
    },
  );
  for (const table of all) app.unmount(table);
  return [name, tables * steps.length, samples];
};

/** Each step updates every 10th row's label, as js-framework-benchmark's does (labels grow). */
const updates = (base: readonly Item[], count: number): Item[][] => {
  const steps: Item[][] = [];
  let items = base;
  for (let s = 0; s < count; s++) {
    items = items.map((item, i) => (i % 10 ? item : { id: item.id, label: `${item.label} !!!` }));
    steps.push(items as Item[]);
  }
  return steps;
};

/** Each step removes one more row, at a seeded random place. */
const removes = (base: readonly Item[], count: number): Item[][] => {
  const steps: Item[][] = [];
  let items = base;
  for (let s = 0; s < count; s++) {
    items = items.toSpliced(draw() % items.length, 1);
    steps.push(items as Item[]);
  }
  return steps;
};

export const opsGroup = (api: TableApi, want: CaseFilter): Row[] => {
  const app = tableApp(api);
  const base = build(ROWS);
  const swapped = base.with(1, base[998]).with(998, base[1]);
  const actions: Record<string, () => Action> = {
    create1k: () => ({ start: [], steps: [build(ROWS)], tables: n(4) }),
    replace1k: () => ({ start: base, steps: [build(ROWS)], tables: n(4) }),
    update10th: () => ({ start: base, steps: updates(base, 8), tables: n(16) }),
    // Clicked again, swap rows swaps them back
    swap: () => ({
      start: base,
      steps: Array.from({ length: 16 }, (_, s) => (s & 1 ? base : swapped)),
      tables: n(16),
    }),
    remove: () => ({ start: base, steps: removes(base, 16), tables: n(16) }),
    append1k: () => ({ start: base, steps: [[...base, ...build(ROWS)]], tables: n(4) }),
    clear1k: () => ({ start: base, steps: [[]], tables: n(16) }),
  };
  const rows: Row[] = [];
  for (const [name, action] of Object.entries(actions))
    if (want(name)) rows.push(run(api, app, name, action()));
  return rows;
};

export const bigGroup = (api: TableApi, want: CaseFilter): Row[] =>
  want("create10k")
    ? [run(api, tableApp(api), "create10k", { start: [], steps: [build(ROWS * 10)], tables: 1 })]
    : [];

const heap = (): number => {
  collect();
  return bench.benchHeap();
};

/** JS heap bytes per row of 1000-row tables, retained. */
export const memGroup = (api: TableApi, want: CaseFilter): Row[] => {
  if (!want("mem_rows1k")) return [];
  const app = tableApp(api);
  const tables = n(8);
  const base = build(ROWS);
  const measureRows = (): number => {
    const all = Array.from({ length: tables }, app.mount);
    const before = heap();
    for (const table of all) api.set(table.items, base);
    bench.benchSink = all;
    const bytes = (heap() - before) / (tables * ROWS);
    bench.benchSink = undefined;
    check("mem_rows1k", all[0], base);
    for (const table of all) app.unmount(table);
    return bytes;
  };
  measureRows();
  return [["mem_rows1k", 1, [measureRows()]]];
};
