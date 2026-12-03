// The click suite's cases: one exported function per group (groups.ts), run on a column's adapter
// through suite.ts's entry. Method:
// - The DOM is attached to the document and mixes element types, as a page does. Nothing reads
//   layout, so no case times style or layout.
// - A case counts its handlers' calls and stops with an error when the count is not what its clicks
//   must give: no column is timed doing other work. (The mount group makes no clicks.)
// - `seeShapes` first shows the dispatcher more element types than any engine's inline caches hold,
//   as an app does. Without it a walk that ends at its root stays within Firefox's 6 and JSC's 8
//   shapes and one that goes on to <body>, <html> and the document does not: a column that bounds
//   its walk then looked up to 11× faster at a miss, where with it it is 2–3×.
// - Each case has its own loop code, so no timed call site sees two cases' functions. Handlers are
//   closures made per element where the case says so (the column's cost, as in an app).
// - Events are untrusted (`dispatchEvent`): the browser's path and the listeners are a click's, the
//   hit test and the default actions are not timed.
// - Sizes aim at ~10 ms per sample on `document` (the base): `[bun, node, chromium]`, where Firefox
//   and WebKit take the first and no engine the second. Faster columns run shorter by design.

// A bench, not library code: loops and short names as the cases read best
// oxlint-disable no-bitwise id-length unicorn/number-literal-case no-loop-func
// oxlint-disable typescript/no-non-null-assertion oxclippy/similar-names prefer-destructuring

import { list } from "stage1/src/reconcile.ts";
import { defer, dispose, type Scope, scope, set, signal, sub } from "stage1/src/signal.ts";
import { measure, measureParts, n, SAMPLES, WARMUP } from "../../tool/hosts/common.ts";
import { bench, type Row } from "../../tool/hosts/globals.ts";
import type { CaseFilter } from "../../tool/suite.ts";
import type { ClickApi, Handler } from "./groups.ts";

let calls = 0;
const hit: Handler = () => {
  calls = (calls + 1) & 0xfffff;
};
const other: Handler = () => {
  calls = (calls + 2) & 0xfffff;
};

/** Throws unless `clicks` handled clicks per sample were counted since `calls` was set to 0. */
const counted = (name: string, clicks: number): void => {
  const want = (clicks * (WARMUP + SAMPLES)) & 0xfffff;
  if (calls !== want) throw new Error(`${name}: ${calls} handler calls, expected ${want}`);
};

const TAGS = ["div", "section", "ul", "li", "article", "main", "p", "span", "header", "nav"];

const el = (tag: string, ...children: Node[]): HTMLElement => {
  const element = document.createElement(tag);
  element.append(...children);
  return element;
};

/** `depth` nested elements of mixed types under `parent`, outermost first. */
const chain = (parent: Element, depth: number): HTMLElement[] => {
  const elements: HTMLElement[] = [];
  for (let i = 0; i < depth; i++) {
    const element = el(TAGS[i % TAGS.length]);
    (elements.at(-1) ?? parent).append(element);
    elements.push(element);
  }
  return elements;
};

const click = (): MouseEvent =>
  new MouseEvent("click", { bubbles: true, cancelable: true, composed: true });

/** A `template`'s row, to clone. */
const rowOf = (html: string): HTMLElement => {
  const template = document.createElement("template");
  template.innerHTML = html;
  return template.content.firstChild as HTMLElement;
};

const KINDS =
  "a button input label td tr img form h1 pre table select i code svg g path video".split(" ");

/** Starts the column, and has its dispatcher see every element type (the header says why). */
const seeShapes = (api: ClickApi): void => {
  api.start();
  const root = el("div");
  const targets = KINDS.map((tag, i) => {
    const target = ["svg", "g", "path"].includes(tag)
      ? document.createElementNS("http://www.w3.org/2000/svg", tag)
      : el(tag);
    root.append(el(TAGS[i % TAGS.length], target));
    return target;
  });
  document.body.append(root);
  const off = api.mount(root);
  const currentTarget = api.meta.listens === "page" ? document : root;
  for (let i = 0; i < 400; i++) {
    for (const target of targets) {
      target.dispatchEvent(click());
      if (api.meta.plain) api.dispatch({ target, currentTarget } as unknown as Event);
    }
  }
  off();
  root.remove();
};

/** Elements above the root, elements in it, and how far up the target's handler is (-1: none). */
interface Shape {
  above: number;
  inside: number;
  up: number;
}
const SHAPES = {
  hit0: { above: 6, inside: 8, up: 0 },
  hit3: { above: 6, inside: 8, up: 3 },
  hit16: { above: 6, inside: 20, up: 16 },
  miss8: { above: 8, inside: 8, up: -1 },
  miss40: { above: 40, inside: 8, up: -1 },
} as const satisfies Record<string, Shape>;

/** A page with one root of that shape, mounted. */
const build = (api: ClickApi, { above, inside, up }: Shape) => {
  const outer = chain(document.body, above);
  const root = el("div");
  outer.at(-1)!.append(root);
  const elements = chain(root, inside);
  if (up >= 0) api.attach(elements[inside - 1 - up], hit);
  const off = api.mount(root);
  return {
    root,
    target: elements[inside - 1],
    remove: (): void => {
      off();
      outer[0].remove();
    },
  };
};

const walkCase = (api: ClickApi, name: string, shape: Shape, ops: number): Row => {
  const { root, target, remove } = build(api, shape);
  const currentTarget = api.meta.listens === "page" ? document : root;
  const events = Array.from({ length: 64 }, () => ({ target, currentTarget }) as unknown as Event);
  const { dispatch } = api;
  calls = 0;
  const samples = measure(() => {
    for (let i = 0; i < ops; i++) dispatch(events[i & 63]);
  });
  counted(name, shape.up < 0 ? 0 : ops);
  remove();
  return [name, ops, samples];
};

/** The dispatcher alone, on plain event-like objects: ops = calls. */
export const walkGroup = (api: ClickApi, want: CaseFilter): Row[] => {
  const rows: Row[] = [];
  seeShapes(api);
  const run = (name: string, shape: Shape, ops: number): void => {
    if (want(name)) rows.push(walkCase(api, name, shape, ops));
  };
  run("walk_hit0", SHAPES.hit0, n([1_500_000, 1, 1_300_000]));
  run("walk_hit3", SHAPES.hit3, n([120_000, 1, 180_000]));
  run("walk_hit16", SHAPES.hit16, n([24_000, 1, 36_000]));
  run("walk_miss8", SHAPES.miss8, n([18_000, 1, 30_000]));
  run("walk_miss40", SHAPES.miss40, n([7500, 1, 12_000]));
  bench.benchSink = calls;
  return rows;
};

const eventCase = (api: ClickApi, name: string, shape: Shape): Row => {
  const { target, remove } = build(api, shape);
  const ops = n([4000, 1, 4000]);
  calls = 0;
  const samples = measure(() => {
    for (let i = 0; i < ops; i++) target.dispatchEvent(click());
  });
  counted(name, shape.up < 0 ? 0 : ops);
  remove();
  return [name, ops, samples];
};

/** A click constructed and dispatched through the page: ops = clicks. */
export const eventGroup = (api: ClickApi, want: CaseFilter): Row[] => {
  const rows: Row[] = [];
  seeShapes(api);
  if (want("event_hit0")) rows.push(eventCase(api, "event_hit0", SHAPES.hit0));
  if (want("event_hit3")) rows.push(eventCase(api, "event_hit3", SHAPES.hit3));
  if (want("event_hit16")) rows.push(eventCase(api, "event_hit16", SHAPES.hit16));
  if (want("event_miss8")) rows.push(eventCase(api, "event_miss8", SHAPES.miss8));
  // A click elsewhere on the page, which the app has nothing to do with
  if (want("event_outside")) {
    const { remove } = build(api, SHAPES.hit3);
    const elsewhere = chain(document.body, 14);
    const target = elsewhere[13];
    const ops = n([4000, 1, 4000]);
    calls = 0;
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) target.dispatchEvent(click());
    });
    counted("event_outside", 0);
    remove();
    elsewhere[0].remove();
    rows.push(["event_outside", ops, samples]);
  }
  // 1000 rows of two handled buttons with an icon in each, the icons clicked in turn
  if (want("event_list")) {
    const outer = chain(document.body, 6);
    const ul = el("ul");
    outer[5].append(ul);
    const icons: HTMLElement[] = [];
    for (let i = 0; i < 1000; i++) {
      const buttons = [el("button", el("i")), el("button", el("i"))];
      for (const button of buttons) {
        api.attach(button, (event) => hit(event));
        icons.push(button.firstChild as HTMLElement);
      }
      ul.append(el("li", el("span", ...buttons)));
    }
    const off = api.mount(ul);
    const ops = n([4000, 1, 4000]);
    calls = 0;
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) icons[i % 2000].dispatchEvent(click());
    });
    counted("event_list", ops);
    off();
    outer[0].remove();
    rows.push(["event_list", ops, samples]);
  }
  // 100 independently mounted roots of one handled button, clicked in turn
  if (want("event_islands")) {
    const outer = chain(document.body, 6);
    const icons: HTMLElement[] = [];
    const offs: (() => void)[] = [];
    for (let i = 0; i < 100; i++) {
      const button = el("button", el("i"));
      const root = el("div", el("p"), button);
      api.attach(button, (event) => hit(event));
      outer[5].append(root);
      offs.push(api.mount(root));
      icons.push(button.firstChild as HTMLElement);
    }
    const ops = n([4000, 1, 4000]);
    calls = 0;
    const samples = measure(() => {
      for (let i = 0; i < ops; i++) icons[i % 100].dispatchEvent(click());
    });
    counted("event_islands", ops);
    for (const off of offs) off();
    outer[0].remove();
    rows.push(["event_islands", ops, samples]);
  }
  bench.benchSink = calls;
  return rows;
};

const ROW =
  "<li><span>label</span><button type=button><i></i></button><button type=button><i></i></button></li>";

/** A list built and shown, then taken down untimed. */
const rowsCase = (api: ClickApi, name: string, shared: boolean): Row => {
  const view = rowOf(ROW);
  const count = n([4000, 1, 4000]);
  const host = el("section");
  document.body.append(host);
  const samples = measureParts(() => {
    const start = performance.now();
    const ul = el("ul");
    for (let i = 0; i < count; i++) {
      const row = view.cloneNode(true) as HTMLElement;
      const second = row.lastChild as HTMLElement;
      const first = second.previousSibling as HTMLElement;
      api.attach(first, shared ? hit : () => i);
      api.attach(second, shared ? other : () => i + 1);
      ul.append(row);
    }
    const off = api.mount(ul);
    host.append(ul);
    const ms = performance.now() - start;
    off();
    ul.remove();
    return ms;
  });
  host.remove();
  return [name, count, samples];
};

/** Components of `count` handled buttons, made in a scope and disposed. */
const componentCase = (api: ClickApi, name: string, count: number, ops: number): Row => {
  const host = el("section");
  document.body.append(host);
  const samples = measure(() => {
    for (let i = 0; i < ops; i++) {
      const root = el("div");
      const life = scope(() => {
        for (let j = 0; j < count; j++) {
          const button = document.createElement("button");
          root.append(button);
          api.attach(button, () => i + j);
        }
        defer(api.mount(root));
      });
      host.append(root);
      dispose(life);
      root.remove();
    }
  });
  host.remove();
  return [name, ops, samples];
};

/** Setting handlers, and what holds them made and taken down (no clicks). */
export const mountGroup = (api: ClickApi, want: CaseFilter): Row[] => {
  const rows: Row[] = [];
  seeShapes(api);
  // On elements that have none: ops = handlers
  if (want("attach")) {
    const ops = n([60_000, 1, 150_000]);
    let elements: HTMLElement[] = [];
    const samples = measure(
      () => {
        for (let i = 0; i < ops; i++) api.attach(elements[i], () => i);
      },
      () => {
        elements = Array.from({ length: ops }, () => document.createElement("button"));
      },
    );
    bench.benchSink = elements;
    rows.push(["attach", ops, samples]);
  }
  // On 1000 elements that have one: ops = handlers
  if (want("replace")) {
    const reps = n([400, 1, 2000]);
    const elements = Array.from({ length: 1000 }, () => document.createElement("button"));
    for (const element of elements) api.attach(element, other);
    const samples = measure(() => {
      for (let rep = 0; rep < reps; rep++) {
        const handler = (rep & 1) === 0 ? hit : other;
        for (let i = 0; i < 1000; i++) api.attach(elements[i], handler);
      }
    });
    bench.benchSink = elements;
    rows.push(["replace", reps * 1000, samples]);
  }
  if (want("rows")) rows.push(rowsCase(api, "rows", false));
  if (want("rows_shared")) rows.push(rowsCase(api, "rows_shared", true));
  // That list taken down: its owner disposed and its DOM dropped. ops = rows
  if (want("unmount")) {
    const view = rowOf(ROW);
    const count = n([12_000, 1, 12_000]);
    const host = el("section");
    document.body.append(host);
    let ul!: HTMLElement;
    let life!: Scope;
    const samples = measure(
      () => {
        dispose(life);
        ul.remove();
      },
      () => {
        ul = el("ul");
        life = scope(() => {
          for (let i = 0; i < count; i++) {
            const row = view.cloneNode(true) as HTMLElement;
            const second = row.lastChild as HTMLElement;
            api.attach(second.previousSibling as HTMLElement, () => i);
            api.attach(second, () => i + 1);
            ul.append(row);
          }
          defer(api.mount(ul));
        });
        host.append(ul);
      },
    );
    host.remove();
    rows.push(["unmount", count, samples]);
  }
  if (want("widget")) rows.push(componentCase(api, "widget", 1, n([4000, 1, 6000])));
  if (want("island")) rows.push(componentCase(api, "island", 20, n([600, 1, 1000])));
  return rows;
};

interface Line {
  readonly id: number;
  readonly count: number;
}

const LINE =
  "<li><span>item</span><b>1</b><button>+</button><button>-</button><button>x</button></li>";

/** Components whole, their clicks included. */
export const appGroup = (api: ClickApi, want: CaseFilter): Row[] => {
  const rows: Row[] = [];
  seeShapes(api);
  // A shopping cart: a keyed list of 200 lines with three handlers each, 100 clicks that write the
  // items and reconcile (90 "+", 10 "x"), and its disposal. ops = carts
  if (want("cart")) {
    const view = rowOf(LINE);
    const lines: readonly Line[] = Array.from({ length: 200 }, (_, id) => ({ id, count: 1 }));
    const host = el("section");
    document.body.append(host);
    const ops = n([8, 1, 10]);
    calls = 0;
    const samples = measure(() => {
      for (let op = 0; op < ops; op++) {
        const items = signal(lines);
        const ul = el("ul");
        const change = (id: number, by: number): void => {
          calls = (calls + 1) & 0xfffff;
          const all = items.v;
          const at = all.findIndex((line) => line.id === id);
          set(
            items,
            by === 0 ? all.toSpliced(at, 1) : all.with(at, { id, count: all[at].count + by }),
          );
        };
        const life = scope(() => {
          const show = list(
            ul,
            "id",
            ({ id, count }: Line) => {
              const row = view.cloneNode(true) as HTMLElement;
              const drop = row.lastChild as HTMLElement;
              const minus = drop.previousSibling as HTMLElement;
              const plus = minus.previousSibling as HTMLElement;
              plus.previousSibling!.textContent = String(count);
              api.attach(plus, () => {
                change(id, 1);
              });
              api.attach(minus, () => {
                change(id, -1);
              });
              api.attach(drop, () => {
                change(id, 0);
              });
              return row;
            },
            (row, { count }) => {
              row.firstChild!.nextSibling!.textContent = String(count);
            },
          );
          sub(items, show);
          defer(api.mount(ul));
        });
        host.append(ul);
        for (let i = 0; i < 90; i++) ul.children[i * 2].children[2].dispatchEvent(click());
        for (let i = 0; i < 10; i++) ul.children[i * 7].lastChild!.dispatchEvent(click());
        dispose(life);
        ul.remove();
      }
    });
    counted("cart", ops * 100);
    host.remove();
    rows.push(["cart", ops, samples]);
  }
  // An interactive table: 100 rows of 10 handled cells, 200 clicks, and its disposal. ops = tables
  if (want("table")) {
    const host = el("section");
    document.body.append(host);
    const ops = n([8, 1, 10]);
    calls = 0;
    const samples = measure(() => {
      for (let op = 0; op < ops; op++) {
        const table = el("table");
        const life = scope(() => {
          for (let r = 0; r < 100; r++) {
            const tr = document.createElement("tr");
            for (let c = 0; c < 10; c++) {
              const td = document.createElement("td");
              api.attach(td, (event) => hit(event));
              tr.append(td);
            }
            table.append(tr);
          }
          defer(api.mount(table));
        });
        host.append(table);
        for (let i = 0; i < 200; i++)
          table.children[i >> 1].children[i % 10].dispatchEvent(click());
        dispose(life);
        table.remove();
      }
    });
    counted("table", ops * 200);
    host.remove();
    rows.push(["table", ops, samples]);
  }
  // Web components: a shadow root with three handled buttons, shown, clicked once and removed.
  // ops = elements
  if (want("elements")) {
    class ClickProbe extends HTMLElement {
      public readonly icon = el("i");
      private readonly root = this.attachShadow({ mode: "open" });
      private life: Scope | undefined;

      public constructor() {
        super();
        const buttons = [el("button", this.icon), el("button"), el("button")];
        for (const button of buttons) api.attach(button, (event) => hit(event));
        this.root.append(el("p"), ...buttons);
      }

      public connectedCallback(): void {
        this.life = scope(() => {
          defer(api.mount(this.root));
        });
      }

      public disconnectedCallback(): void {
        dispose(this.life!);
      }
    }
    customElements.define("click-probe", ClickProbe);
    const host = el("section");
    document.body.append(host);
    const ops = n([600, 1, 1000]);
    calls = 0;
    const samples = measure(() => {
      for (let op = 0; op < ops; op++) {
        const probe = new ClickProbe();
        host.append(probe);
        probe.icon.dispatchEvent(click());
        probe.remove();
      }
    });
    counted("elements", ops);
    host.remove();
    rows.push(["elements", ops, samples]);
  }
  bench.benchSink = calls;
  return rows;
};
