// Each cell stores its formula in a signal and computes its value by reading the cells the formula
// names. An edit therefore invalidates the values that depend on that cell. Formulas create the
// cells they name when entered, because a computed getter must not create other reactive state.
//
// Formula errors flow through dependent cells until the formula changes. Before changing a
// formula, the sheet checks whether it would create a cycle and displays #CYCLE! instead. Long
// dependency chains can still exceed the JavaScript call stack.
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
  /** Counts computed values evaluated so far, for the status under the sheet. */
  public runs = 0;
  readonly #cells = new Map<string, Cell>();
  readonly #made = signal(0);
  /** Changes when a cell is created, so readers of missing cells can follow later formulas. */
  public readonly made: ReadonlySignal<number> = this.#made;
  // Keep the original formula here so breaking a cycle can restore it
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
    // An identical edit should not create cells or invalidate computed values
    if ((this.#cells.get(name)?.formula.v.text ?? "") === text) return;
    batch(() => {
      const cell = this.#cell(name);
      this.#held.delete(cell);
      set(
        cell.formula,
        parse(text, (other) => this.#cell(other)),
      );
      // Recheck formulas affected by this edit and restore any that no longer close a cycle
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
      // The sheet owns this computed, even when another cell's formula creates it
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
