// What a user of the grid sees, driven through its DOM. happy-dom has no layout: a scroll is the
// viewport's scrollTop and a scroll event.

import { describe, expect, test } from "bun:test";
import { dispose, handleClick } from "stage1";
import { Cells, ROW, SHOWN } from "./cells.ts";
import { Sheet } from "./sheet.ts";

/** The grid over a sheet holding `entries`, in the document, its grid focused; `using` unmounts it. */
const mount = (entries: Record<string, string> = {}) => {
  const sheet = new Sheet();
  for (const [name, text] of Object.entries(entries)) sheet.enter(name, text);
  const parent = document.body.appendChild(document.createElement("div"));
  const app = Cells(parent, sheet);
  const grid = parent.querySelector<HTMLElement>("[role=grid]")!;
  const viewport = grid.parentElement!;
  const editor = parent.querySelector("input")!;
  grid.focus();
  /** The cell at `name` while its row is in view. */
  const cell = (name: string) => grid.querySelector(`#${name}`);
  return {
    sheet,
    grid,
    editor,
    cell,
    /** The text of the cell at `name`, or undefined while its row is out of view. */
    text: (name: string) => cell(name)?.textContent,
    /** Presses `key` on what has the focus. */
    press: (key: string, init: KeyboardEventInit = {}): void => {
      (document.activeElement ?? grid).dispatchEvent(
        new window.KeyboardEvent("keydown", { ...init, key, bubbles: true, cancelable: true }),
      );
    },
    /** The aria-rowindex of each row in view, in order. */
    rows: () =>
      Array.from(grid.querySelectorAll("[role=rowgroup] > [role=row]"), (row) =>
        Number(row.getAttribute("aria-rowindex")),
      ),
    /** The selected cell, as the grid names it. */
    selected: () => grid.getAttribute("aria-activedescendant"),
    /** The formula bar: the selected address and its formula. */
    bar: () => Array.from(parent.querySelector(".bar")!.children, ({ textContent }) => textContent),
    status: () => parent.querySelector("[role=status]")!.textContent,
    /** Scrolls the grid to show row `index` (from 0) first. */
    scrollTo: (index: number): void => {
      viewport.scrollTop = index * ROW;
      viewport.dispatchEvent(new window.Event("scroll"));
    },
    [Symbol.dispose]: () => {
      dispose(app);
      dispose(sheet.root);
      parent.remove();
    },
  };
};

const range = (from: number, to: number): number[] =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index);

describe("Cells", () => {
  describe("the grid", () => {
    test("counts every row and column, its header included", () => {
      expect.assertions(2);
      using cells = mount();
      expect(cells.grid.getAttribute("aria-rowcount")).toBe("101");
      expect(cells.grid.getAttribute("aria-colcount")).toBe("27");
    });

    test("makes only the rows in view, each with its row index", () => {
      expect.assertions(1);
      using cells = mount();
      expect(cells.rows()).toEqual(range(2, SHOWN + 3));
    });

    test("a scroll past the top, as Safari reports one, keeps the rows", () => {
      expect.assertions(1);
      using cells = mount();
      cells.scrollTo(-0.5);
      expect(cells.rows()).toEqual(range(2, SHOWN + 3));
    });

    test("shows a number to 15 digits", () => {
      expect.assertions(1);
      using cells = mount({ A1: "=0.1+0.2" });
      expect(cells.text("A1")).toBe("0.3");
    });

    test("shows a failed cell's error", () => {
      expect.assertions(1);
      using cells = mount({ A1: "=1/0", B1: "=A1" });
      expect(cells.text("B1")).toBe("#DIV/0!");
    });

    test("removes itself when unmounted", () => {
      expect.assertions(1);
      const sheet = new Sheet();
      const parent = document.createElement("div");
      dispose(Cells(parent, sheet));
      dispose(sheet.root);
      expect(parent.childNodes).toHaveLength(0);
    });
  });

  describe("the selection", () => {
    test("starts on A1", () => {
      expect.assertions(2);
      using cells = mount();
      expect(cells.selected()).toBe("A1");
      expect(cells.cell("A1")!.getAttribute("aria-selected")).toBe("true");
    });

    test("moves with the arrow keys", () => {
      expect.assertions(1);
      using cells = mount();
      for (const key of ["ArrowRight", "ArrowRight", "ArrowDown", "ArrowLeft"]) cells.press(key);
      expect(cells.selected()).toBe("B2");
    });

    test("stops at the top and left edges", () => {
      expect.assertions(1);
      using cells = mount();
      cells.press("ArrowUp");
      cells.press("ArrowLeft");
      expect(cells.selected()).toBe("A1");
    });

    test("stops at the bottom and right edges", () => {
      expect.assertions(1);
      using cells = mount();
      for (let step = 0; step < 30; step++) cells.press("ArrowRight");
      for (let step = 0; step < 110; step++) cells.press("ArrowDown");
      expect(cells.selected()).toBe("Z100");
    });

    test("a move repaints the two cells, not the grid", () => {
      expect.assertions(1);
      using cells = mount({ A1: "1", B1: "2" });
      const observer = new window.MutationObserver(() => {});
      observer.observe(cells.grid, {
        attributes: true,
        characterData: true,
        childList: true,
        subtree: true,
      });
      cells.press("ArrowRight");
      const changed = observer.takeRecords().map(({ target }) => (target as Element).id || "grid");
      observer.disconnect();
      expect(new Set(changed)).toEqual(new Set(["A1", "B1", "grid"]));
    });

    test("a cell first written repaints only itself", () => {
      expect.assertions(1);
      using cells = mount({ A1: "1" });
      const observer = new window.MutationObserver(() => {});
      observer.observe(cells.grid, {
        attributes: true,
        characterData: true,
        childList: true,
        subtree: true,
      });
      cells.sheet.enter("C3", "5");
      const changed = observer.takeRecords().map(({ target }) => (target as Element).id || "?");
      observer.disconnect();
      expect(new Set(changed)).toEqual(new Set(["C3"]));
    });

    test("is a click's cell, through the page's click root", () => {
      expect.assertions(1);
      using cells = mount();
      document.onclick = handleClick;
      cells.cell("C4")!.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
      document.onclick = null;
      expect(cells.selected()).toBe("C4");
    });

    test("shows its formula in the formula bar", () => {
      expect.assertions(1);
      using cells = mount({ A2: "3", B2: "=A2*2" });
      cells.press("ArrowDown");
      cells.press("ArrowRight");
      expect(cells.bar()).toEqual(["B2", "=A2*2"]);
    });

    test("scrolls its row into view when an arrow leaves the rows shown whole", () => {
      expect.assertions(2);
      using cells = mount();
      for (let step = 0; step < SHOWN; step++) cells.press("ArrowDown");
      expect(cells.rows()[0]).toBe(3);
      expect(cells.cell(`A${SHOWN + 1}`)!.getAttribute("aria-selected")).toBe("true");
    });

    test("is let go while its row is out of view", () => {
      expect.assertions(1);
      using cells = mount();
      cells.scrollTo(50);
      expect(cells.selected()).toBeNull();
    });

    test("comes back with its row", () => {
      expect.assertions(2);
      using cells = mount();
      cells.scrollTo(50);
      cells.scrollTo(0);
      expect(cells.selected()).toBe("A1");
      expect(cells.cell("A1")!.getAttribute("aria-selected")).toBe("true");
    });
  });

  describe("editing", () => {
    test("Enter opens the editor on the cell's formula", () => {
      expect.assertions(3);
      using cells = mount({ A1: "=1+1" });
      cells.press("Enter");
      expect(cells.editor.hidden).toBe(false);
      expect(cells.editor.value).toBe("=1+1");
      expect(document.activeElement?.getAttribute("aria-label")).toBe("Edit A1");
    });

    test("F2 opens the editor on the cell's formula", () => {
      expect.assertions(1);
      using cells = mount({ A1: "=1+1" });
      cells.press("F2");
      expect(cells.editor.value).toBe("=1+1");
    });

    test("a character starts an edit with it, in place of the formula", () => {
      expect.assertions(2);
      using cells = mount({ A1: "=1+1" });
      cells.press("7");
      expect(cells.editor.hidden).toBe(false);
      expect(cells.editor.value).toBe("7");
    });

    test("a double click edits the selected cell", () => {
      expect.assertions(1);
      using cells = mount({ A1: "5" });
      cells.cell("A1")!.dispatchEvent(new window.MouseEvent("dblclick", { bubbles: true }));
      expect(cells.editor.value).toBe("5");
    });

    test("Enter in the editor writes the cell", () => {
      expect.assertions(2);
      using cells = mount({ A1: "1", B1: "=A1*10" });
      cells.press("Enter");
      cells.editor.value = "4";
      cells.press("Enter");
      expect(cells.text("A1")).toBe("4");
      expect(cells.text("B1")).toBe("40");
    });

    test("Enter in the editor selects the cell below, back in the grid", () => {
      expect.assertions(3);
      using cells = mount();
      cells.press("Enter");
      cells.press("Enter");
      expect(cells.selected()).toBe("A2");
      expect(cells.editor.hidden).toBe(true);
      expect(document.activeElement?.getAttribute("role")).toBe("grid");
    });

    test("Escape puts the formula back, though the editor's blur follows", () => {
      expect.assertions(2);
      using cells = mount({ A1: "5" });
      cells.press("9");
      cells.press("Escape");
      expect(cells.text("A1")).toBe("5");
      expect(cells.bar()).toEqual(["A1", "5"]);
    });

    test("Escape gives the focus back to the grid", () => {
      expect.assertions(2);
      using cells = mount({ A1: "5" });
      cells.press("9");
      cells.press("Escape");
      expect(cells.editor.hidden).toBe(true);
      expect(document.activeElement?.getAttribute("role")).toBe("grid");
    });

    test("Enter while an input method composes leaves the editor open", () => {
      expect.assertions(1);
      using cells = mount();
      cells.press("8");
      cells.press("Enter", { isComposing: true });
      expect(cells.editor.hidden).toBe(false);
    });

    test("a key pressed with Ctrl starts no edit", () => {
      expect.assertions(1);
      using cells = mount();
      cells.press("c", { ctrlKey: true });
      expect(cells.editor.hidden).toBe(true);
    });

    test("leaving the editor writes the cell", () => {
      expect.assertions(1);
      using cells = mount();
      cells.press("8");
      cells.editor.blur();
      expect(cells.text("A1")).toBe("8");
    });

    test("leaving the editor shows the new formula in the formula bar", () => {
      expect.assertions(1);
      using cells = mount();
      cells.press("8");
      cells.editor.blur();
      expect(cells.bar()).toEqual(["A1", "8"]);
    });

    test("a formula that closes a loop shows #CYCLE! in the cells on it", () => {
      expect.assertions(1);
      using cells = mount({ A1: "=B1" });
      // Entered directly, not through a key: a listener's throw would not reach the test
      cells.sheet.enter("B1", "=A1");
      expect([cells.text("A1"), cells.text("B1")]).toEqual(["#CYCLE!", "#CYCLE!"]);
    });

    test("a double click on a row header opens no editor", () => {
      expect.assertions(1);
      using cells = mount({ A1: "5" });
      cells.grid
        .querySelector("[role=rowheader]")!
        .dispatchEvent(new window.MouseEvent("dblclick", { bubbles: true }));
      expect(cells.editor.hidden).toBe(true);
    });

    test("Delete on a written cell empties the formula bar", () => {
      expect.assertions(1);
      using cells = mount({ A1: "5" });
      cells.press("Delete");
      expect(cells.bar()).toEqual(["A1", ""]);
    });

    test("unmounting while editing writes the edit, as leaving the editor does", () => {
      expect.assertions(1);
      const sheet = new Sheet();
      const parent = document.body.appendChild(document.createElement("div"));
      const app = Cells(parent, sheet);
      const grid = parent.querySelector<HTMLElement>("[role=grid]")!;
      grid.focus();
      grid.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "8", bubbles: true, cancelable: true }),
      );
      dispose(app);
      parent.remove();
      const written = sheet.formula("A1");
      dispose(sheet.root);
      expect(written).toBe("8");
    });

    test("Delete clears the selected cell", () => {
      expect.assertions(1);
      using cells = mount({ A1: "5" });
      cells.press("Delete");
      expect(cells.text("A1")).toBe("");
    });

    test("the editor outlasts its cell's row scrolling out and back", () => {
      expect.assertions(1);
      using cells = mount();
      cells.press("8");
      cells.scrollTo(50);
      cells.scrollTo(0);
      cells.press("Enter");
      expect(cells.text("A1")).toBe("8");
    });

    test("says how many cells the last edit recalculated", () => {
      expect.assertions(1);
      using cells = mount({ A1: "1", B1: "=A1", C1: "=B1", D1: "7" });
      cells.press("2");
      cells.press("Enter");
      expect(cells.status()).toBe("The last edit recalculated 3 cells");
    });
  });

  describe("the rows", () => {
    test("a scroll keeps the rows that stayed in view", () => {
      expect.assertions(1);
      using cells = mount();
      const before = new Set(cells.grid.querySelectorAll("[role=rowgroup] > [role=row]"));
      cells.scrollTo(3);
      const after = [...cells.grid.querySelectorAll("[role=rowgroup] > [role=row]")];
      expect(after.map((row) => before.has(row))).toEqual([
        ...Array.from({ length: SHOWN - 1 }, () => true),
        false,
        false,
        false,
      ]);
    });

    test("a scroll shows the rows that came into view", () => {
      expect.assertions(1);
      using cells = mount();
      cells.scrollTo(40);
      expect(cells.rows()).toEqual(range(42, SHOWN + 43));
    });

    test("a row that left the view no longer paints", () => {
      expect.assertions(1);
      using cells = mount({ A1: "1" });
      const left = cells.cell("A1")!;
      cells.scrollTo(50);
      cells.sheet.enter("A1", "2");
      expect(left.textContent).toBe("1");
    });

    test("a row that comes into view shows what changed while it was out of it", () => {
      expect.assertions(1);
      using cells = mount({ A1: "1", A60: "=A1*2" });
      cells.press("3");
      cells.press("Enter");
      cells.scrollTo(55);
      expect(cells.text("A60")).toBe("6");
    });

    test("a cell out of view is not recalculated until it comes into view", () => {
      expect.assertions(1);
      using cells = mount({ A1: "1", A60: "=A1*2" });
      cells.press("3");
      cells.press("Enter");
      expect(cells.status()).toBe("The last edit recalculated 1 cell");
    });

    test("a cell first written while its row is in view paints", () => {
      expect.assertions(1);
      using cells = mount();
      cells.press("ArrowRight");
      cells.press("4");
      cells.press("Enter");
      expect(cells.text("B1")).toBe("4");
    });

    test("a cell a formula named, then written while its row is in view, paints", () => {
      expect.assertions(1);
      using cells = mount({ A1: "=C2" });
      cells.sheet.enter("C2", "3");
      expect(cells.text("C2")).toBe("3");
    });
  });
});
