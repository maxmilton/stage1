// A spreadsheet without the DOM: a signal per cell's formula and a computed per cell's value, so an
// edit recalculates only the cells that depend on it. A cell is made in `enter`, when it is written
// or a formula names it, never when it is read: a computed's getter may not create.
//
// Failures are thrown: a cell over a failed cell fails too, and recovers with it. stage1 does not
// bound cycles in production, so the sheet does: a formula that would close one is held back, and
// fails. A chain of about a thousand cells overflows the stack, as each value reads the one before.
//
// Read next: formula.ts (the parser), cells.ts (the grid), and editing.ts (its keys).
//
//   const sheet = new Sheet(); // under the app's owner
//   sheet.enter("A1", "=SUM(B1:B3)*2");
//   sheet.value("A1"); // tracked; throws while A1 fails

import {
  batch,
  computed,
  get,
  noop,
  type ReadonlySignal,
  type Scope,
  scope,
  set,
  signal,
  within,
} from "stage1";
import { BLANK, type Cell, CYCLE, failing, type Formula, parse, type Value } from "./formula.ts";

/** Whether a walk along the cells' formulas from `from` arrives at `target`. */
const reaches = (from: Cell, target: Cell): boolean => {
  const seen = new Set<Cell>();
  const next = [...from.formula.v.refs];
  while (next.length > 0) {
    const cell = next.pop()!;
    if (cell === target) return true;
    if (!seen.has(cell)) {
      seen.add(cell);
      next.push(...cell.formula.v.refs);
    }
  }
  return false;
};

export class Sheet {
  /** Owns every cell's computed, whoever entered it: disposing it ends them. */
  public readonly root: Scope = scope(noop);
  /** Values computed so far: an edit adds only its dependants, and only those something reads. */
  public runs = 0;
  readonly #cells = new Map<string, Cell>();
  readonly #made = signal(0);
  /** The cells made so far: a reader of a cell not made yet follows this to learn of it. */
  public readonly made: ReadonlySignal<number> = this.#made;
  // Cells held back for closing a cycle, each with the formula it holds back
  readonly #held = new Map<Cell, Formula>();

  /** Whether the cell at `name` was made (written, or named by a formula). Reads nothing. */
  public has(name: string): boolean {
    return this.#cells.has(name);
  }

  /** The value at `name`, tracked: "" if never written. A failed cell throws its error (`fails`). */
  public value(name: string): Value {
    const cell = this.#cells.get(name);
    if (cell !== undefined) return get(cell.value);
    get(this.#made);
    return "";
  }

  /** The formula at `name` as entered, tracked: "" if never written. */
  public formula(name: string): string {
    const cell = this.#cells.get(name);
    if (cell !== undefined) return get(cell.formula).text;
    get(this.#made);
    return "";
  }

  /** Writes `text` into the cell at `name`, making it and the cells its formula names. */
  public enter(name: string, text: string): void {
    // Unchanged, or blank and never written: nothing to make or compute
    if ((this.#cells.get(name)?.formula.v.text ?? "") === text) return;
    batch(() => {
      const cell = this.#cell(name);
      this.#held.delete(cell);
      set(
        cell.formula,
        parse(text, (other) => this.#cell(other)),
      );
      // New loops all pass through `cell`; a held cell on none is given back
      for (const each of [cell, ...this.#held.keys()]) {
        const held = this.#held.get(each);
        if (reaches(each, each)) {
          if (held === undefined) {
            this.#held.set(each, each.formula.v);
            set(each.formula, { ...each.formula.v, run: failing(CYCLE) });
          }
        } else if (held !== undefined) {
          this.#held.delete(each);
          set(each.formula, held);
        }
      }
      set(this.#made, this.#cells.size);
    });
  }

  #cell(name: string): Cell {
    let cell = this.#cells.get(name);
    if (cell === undefined) {
      const formula = signal(BLANK);
      const value = within(this.root, () =>
        computed(() => {
          this.runs++;
          return get(formula).run();
        }),
      )!;
      this.#cells.set(name, (cell = { formula, value }));
    }
    return cell;
  }
}
