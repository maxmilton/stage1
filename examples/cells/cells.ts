// This module connects the sheet model to an ARIA grid and formula bar. The list keeps DOM only for
// visible rows, and each row's scope is disposed when that row leaves the list. Focus stays on the
// grid while aria-activedescendant identifies the selected cell, so scrolling can remove its row
// without moving keyboard focus. The selection is an address; a move updates the old and new cells.
// Keyboard handling and formula editing live in editing.ts.
//
//   const cells = Cells(main, new Sheet());
//   dispose(cells); // removes it

import {
  clone,
  collect,
  dispose,
  effect,
  get,
  h,
  list,
  ONCLICK,
  type Scope,
  scope,
  set,
  signal,
  sub,
} from "stage1";
import { compile } from "stage1/macro" with { type: "macro" };
import { createEditing } from "./editing.ts";
import { address, COLUMNS, fails, locate, ROWS } from "./formula.ts";
import type { Sheet } from "./sheet.ts";

declare global {
  interface HTMLElement {
    [ONCLICK]?: (event: Event) => void;
  }
}

/** Row height, row header width, and column width, in pixels. */
export const ROW = 28;
const HEAD = 48;
const COLUMN = 88;
/** Rows the grid shows whole; it is a little taller, for a horizontal scrollbar. */
export const SHOWN = 15;

type Line = HTMLDivElement & { scope: Scope };
interface Item {
  readonly index: number;
}
const ITEMS: readonly Item[] = Array.from({ length: ROWS }, (_, index) => ({ index }));

const meta = compile(`
  <div class=cells>
    <p class=bar><b>@name</b><code>@formula</code></p>
    <div @viewport class=viewport tabindex=-1>
      <div @grid role=grid aria-label=Sheet aria-rowcount=101 aria-colcount=27 tabindex=0>
        <div @body role=rowgroup></div>
      </div>
      <input @editor class=editor autocomplete=off hidden>
    </div>
    <p role=status>@status</p>
  </div>
`);
const HEADER = `<div role=row aria-rowindex=1><span role=columnheader></span>${Array.from(
  { length: COLUMNS },
  (_, column) => `<span role=columnheader>${String.fromCodePoint(65 + column)}</span>`,
).join("")}</div>`;
const lineView = h(
  `<div role=row><span role=rowheader></span>${"<span role=gridcell></span>".repeat(COLUMNS)}</div>`,
);
const FLASH: Keyframe[] = [{ background: "var(--flash)" }, {}];

/** Shows `value` as a cell does: numbers to 15 digits, so 0.1 + 0.2 shows 0.3. */
const show = (value: number | string): string =>
  typeof value === "number" ? String(Number(value.toPrecision(15))) : value;

/** Paints `cell` from the sheet, with a brief mark on each change, until its owner goes. */
const paint = (sheet: Sheet, cell: Element, motion: MediaQueryList): void => {
  let first = true;
  effect(() => {
    try {
      const value = sheet.value(cell.id);
      cell.textContent = show(value);
      cell.className = typeof value;
    } catch (error) {
      if (!fails(error)) throw error;
      cell.textContent = error.message;
      cell.className = "error";
    }
    if (!first && motion.matches) cell.animate(FLASH, 600);
    first = false;
  });
};

/** Paints each cell of `line` the sheet has made, and each it makes later. */
const follow = (sheet: Sheet, line: Line, motion: MediaQueryList): void => {
  const painted: boolean[] = [];
  // A formula can name a cell before its row exists, so attach its painter when the sheet makes it
  sub(sheet.made, () => {
    for (let column = 0; column < COLUMNS; column++) {
      const cell = line.children[column + 1];
      if (!painted[column] && sheet.has(cell.id)) {
        painted[column] = true;
        paint(sheet, cell, motion);
      }
    }
  });
};

export const Cells = (parent: Element, sheet: Sheet): Scope =>
  scope(() => {
    const root = parent.appendChild(h(meta.html));
    const refs = collect(root, meta.p);
    const viewport = refs[meta.ref.viewport];
    const grid = refs[meta.ref.grid];
    const body = refs[meta.ref.body];
    const editor = refs[meta.ref.editor];
    const status = refs[meta.ref.status];
    grid.prepend(h(HEADER));
    root.style.cssText = `--row:${ROW}px;--head:${HEAD}px;--column:${COLUMN}px`;
    viewport.style.height = `${(SHOWN + 1) * ROW + 16}px`;
    body.style.height = `${ROWS * ROW}px`;
    const motion = window.matchMedia("(prefers-reduced-motion: no-preference)");

    const selected = signal("A1");
    // Keep the selected address even when its row is outside the rendered window
    let current = "";
    let lit: Element | undefined;
    const light = (cell: Element | undefined): void => {
      lit?.removeAttribute("aria-selected");
      lit = cell;
      if (cell === undefined) {
        grid.removeAttribute("aria-activedescendant");
      } else {
        cell.setAttribute("aria-selected", "true");
        grid.setAttribute("aria-activedescendant", cell.id);
      }
    };

    // The first row in view. The list's parent holds only rows: row `from + i` is child `i`
    const top = signal(0);
    let from = 0;
    const rows = list(
      body,
      "index",
      ({ index }: Item): Line => {
        const line = clone(lineView) as Line;
        const { children } = line;
        line.setAttribute("aria-rowindex", String(index + 2));
        children[0].textContent = String(index + 1);
        for (let column = 0; column < COLUMNS; column++) {
          children[column + 1].id = address(column, index);
        }
        // Disposing this row also disposes the cell painters created under its scope
        line.scope = scope(() => {
          follow(sheet, line, motion);
        });
        const cell = children.namedItem(current);
        if (cell !== null) light(cell);
        return line;
      },
      undefined,
      (line) => {
        dispose(line.scope);
        if (lit?.parentNode === line) light(undefined);
      },
    );

    /** Scrolls the cell at `column` and `index` whole into view, past the sticky headers. */
    const reveal = (column: number, index: number): void => {
      const above = index * ROW;
      if (above < viewport.scrollTop) viewport.scrollTop = above;
      else if (above + ROW > viewport.scrollTop + SHOWN * ROW) {
        viewport.scrollTop = above + ROW - SHOWN * ROW;
      }
      const before = column * COLUMN;
      const width = viewport.clientWidth - HEAD;
      if (before < viewport.scrollLeft) viewport.scrollLeft = before;
      else if (before + COLUMN > viewport.scrollLeft + width) {
        viewport.scrollLeft = before + COLUMN - width;
      }
      set(top, Math.floor(viewport.scrollTop / ROW)); // now, not at the scroll event
    };
    sub(selected, (name) => {
      current = name;
      const [column, index] = locate(name)!;
      reveal(column, index);
      const cell = body.children.item(index - from)?.children[column + 1];
      if (cell !== lit) light(cell);
    });
    sub(top, (first) => {
      from = first;
      rows(ITEMS.slice(first, first + SHOWN + 2));
      body.style.paddingTop = `${first * ROW}px`;
    });
    viewport.onscroll = () => {
      // Safari's bounce past the top reports a scrollTop below 0
      set(top, Math.max(0, Math.floor(viewport.scrollTop / ROW)));
    };
    effect(() => {
      const name = get(selected);
      refs[meta.ref.name].nodeValue = name;
      refs[meta.ref.formula].nodeValue = sheet.formula(name);
    });

    const editing = createEditing(sheet, selected, grid, editor, status);
    body[ONCLICK] = (event) => {
      const cell = (event.target as Element).closest("[role=gridcell]");
      if (cell) set(selected, cell.id);
    };
    // A double click's first click selected its cell; one on a row header edits nothing
    body.ondblclick = (event) => {
      if ((event.target as Element).closest("[role=gridcell]")) editing.edit();
    };

    return () => {
      editing.leave();
      root.remove();
    };
  });
