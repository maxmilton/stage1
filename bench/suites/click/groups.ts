// The click suite's groups and case names (stable: records compare by them). The runner runs each
// group in a fresh page per column per round; cases.ts implements them, in this order (a case
// measures in the JIT state the cases before it leave).
//
// Names: `walk_*` the dispatcher called alone, `event_*` a constructed event dispatched through the
// page: `hit<N>` the handler N elements above the target, `miss<N>` no handler and N elements
// between <body> and the root; `outside` a click in no root; `list` 1000 rows of two handlers;
// `islands` 100 roots. `attach` and `replace` a handler set on an element that has none, or one;
// `rows` a list row with two handlers (`rows_shared`: two functions for all rows) made and shown;
// `unmount` that list taken down; `widget` and `island` a component of 1 and 20 handlers made and
// disposed; `cart`, `table` and `elements` (web components) whole, clicks included.

export type Handler = (event: Event) => unknown;

/** A click root: a component's own element, or a web component's shadow root. */
export type Root = Element | ShadowRoot;

/** What a column says about itself (variants/README.md). */
export interface Meta {
  /** Where its click listeners sit. */
  listens: "page" | "root" | "element";
  /**
   * `each`: an element has one handler, which `attach` replaces; `added`: `attach` adds one beside
   * it; `one`: the elements of a root share its last one.
   */
  handlers: "each" | "added" | "one";
  /** `dispatch` runs on a plain `{ target, currentTarget }`. */
  plain: boolean;
  /** Handles clicks inside a shadow root. */
  shadow: boolean;
}

/** The column's adapter (variants/README.md), bound by suite.ts's entry. */
export interface ClickApi {
  meta: Meta;
  /** Listens for the whole page, once, before anything is mounted. */
  start: () => void;
  /** Gives an element a click handler. */
  attach: (element: Element, handler: Handler) => void;
  /** Starts handling the clicks in `root`; returns the cleanup. */
  mount: (root: Root) => () => void;
  /** What its listener calls. */
  dispatch: (event: Event) => unknown;
}

/** Whether to run a case (run.ts --cases, less the cases the column cannot run). */
export type CaseFilter = (name: string) => boolean;

export const GROUPS = {
  walk: { cases: ["walk_hit0", "walk_hit3", "walk_hit16", "walk_miss8", "walk_miss40"] },
  event: {
    cases: [
      "event_hit0",
      "event_hit3",
      "event_hit16",
      "event_miss8",
      "event_outside",
      "event_list",
      "event_islands",
    ],
  },
  mount: {
    cases: ["attach", "replace", "rows", "rows_shared", "unmount", "widget", "island"],
  },
  app: { cases: ["cart", "table", "elements"] },
} as const satisfies Record<string, { cases: readonly string[] }>;

/** Cases that need a handler of each element's own. */
const EACH_CASES: readonly string[] = [
  "event_hit0",
  "event_hit3",
  "event_hit16",
  "event_miss8",
  "attach",
  "cart",
  "table",
  "elements",
];

/** The cases the column cannot run as the same work, from its meta. */
export const unrunnable = (meta: Meta): ReadonlySet<string> =>
  new Set([
    ...(meta.plain ? [] : GROUPS.walk.cases),
    ...(meta.handlers === "each" ? [] : ["replace"]),
    ...(meta.handlers === "one" ? EACH_CASES : []),
    ...(meta.shadow ? [] : ["elements"]),
  ]);
