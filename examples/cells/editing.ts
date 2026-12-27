// Grid navigation writes the selected address to a signal. The editor keeps the draft in a text
// field until the user commits it. Only then does Sheet.enter change the cell's formula.
//
//   const { edit, leave } = createEditing(sheet, selected, grid, editor, status);
//   grid.ondblclick = (event) => {
//     if ((event.target as Element).closest("[role=gridcell]")) edit();
//   };

import { set, type Signal } from "stage1";
import { address, locate } from "./formula.ts";
import type { Sheet } from "./sheet.ts";

export interface Editing {
  /** Opens the editor on the selected cell's formula. */
  readonly edit: () => void;
  /** Keeps an edit under way, as a click elsewhere does. */
  readonly leave: () => void;
}

/**
 * Handles the keys of `grid` and `editor`: they move `selected`, and change its cell in `sheet`.
 * `status` says what each change recalculated.
 */
export const createEditing = (
  sheet: Sheet,
  selected: Signal<string>,
  grid: HTMLElement,
  editor: HTMLInputElement,
  status: Text,
): Editing => {
  const write = (text: string): void => {
    const before = sheet.runs;
    sheet.enter(selected.v, text);
    const count = sheet.runs - before;
    status.nodeValue = `The last edit recalculated ${count} ${count === 1 ? "cell" : "cells"}`;
  };
  /** Moves the selection `across` and `down`, unless that leaves the grid. */
  const step = (across: number, down: number): void => {
    const [column, index] = locate(selected.v)!;
    const name = address(column + across, index + down);
    if (locate(name) !== undefined) set(selected, name);
  };

  let editing = false;
  const open = (text: string): void => {
    const [column, index] = locate(selected.v)!;
    editing = true;
    editor.value = text;
    // Below the header row, and right of the row headers
    editor.style.top = `calc(var(--row) * ${index + 1})`;
    editor.style.left = `calc(var(--head) + var(--column) * ${column})`;
    editor.setAttribute("aria-label", `Edit ${selected.v}`);
    editor.hidden = false;
    editor.focus();
  };
  const finish = (save: boolean): void => {
    // First: hiding the editor blurs it, at once or a moment later, and that blur must not save
    editing = false;
    editor.hidden = true;
    if (save) write(editor.value);
  };
  const edit = (): void => {
    open(sheet.formula(selected.v));
  };
  const leave = (): void => {
    if (editing) finish(true);
  };

  editor.onblur = leave;
  editor.onkeydown = (event) => {
    if (event.isComposing) return;
    if (event.key === "Enter") {
      finish(true);
      step(0, 1);
    } else if (event.key === "Escape") {
      finish(false);
    } else {
      return;
    }
    event.preventDefault();
    grid.focus();
  };

  grid.onkeydown = (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const { key } = event;
    switch (key) {
      case "ArrowUp":
        step(0, -1);
        break;
      case "ArrowDown":
        step(0, 1);
        break;
      case "ArrowLeft":
        step(-1, 0);
        break;
      case "ArrowRight":
        step(1, 0);
        break;
      case "Enter":
      case "F2":
        edit();
        break;
      case "Delete":
      case "Backspace":
        write("");
        break;
      default:
        // A character starts an edit with it, in place of the formula
        if (key.length !== 1) return;
        open(key);
    }
    event.preventDefault();
  };

  return { edit, leave };
};
