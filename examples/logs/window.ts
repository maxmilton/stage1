// Select the lines that pass the filters and fit in the visible row pool. At the log's end, new
// lines stay in view. When the reader scrolls up, keep the same line at the top as new lines arrive.
// This module calculates positions only. logs.ts calls `update` before painting the DOM.
//
//   const view = new LogWindow(tail, 24);
//   if (view.scroll(box.scrollTop)) view.update();
//   tail.texts[view.slot(0)]; // the line in its first row

import type { Tail } from "./tail.ts";

/** A row's height in pixels, as index.html's stylesheet sizes it. */
export const ROW = 20;

export class LogWindow {
  /** The rows its box has room for. */
  public rows: number;
  /** Hidden, not shown: an instance shows from its first line. */
  public readonly hiddenLevels = new Set<string>();
  public readonly hiddenInstances = new Set<string>();
  public following = true;
  /** How many lines the filters let through, and how many of them came since following stopped. */
  public shown = 0;
  public fresh = 0;
  /** The window's first row, among the lines shown. */
  public first = 0;

  readonly #tail: Tail;
  /** The numbers of the lines shown, oldest first. */
  readonly #order: Float64Array;
  /** The lines received by the last update. */
  #read = 0;
  // While not following: the line at the window's top, how far into its row the box is scrolled,
  // and the first line that came after following stopped
  #anchor = 0;
  #offset = 0;
  #since = 0;

  public constructor(tail: Tail, rows: number) {
    this.#tail = tail;
    this.rows = rows;
    this.#order = new Float64Array(tail.capacity);
  }

  /** Filters the tail's lines again, and moves the window to its end or to the anchor's row. */
  public update(): void {
    const { capacity, written, levels, instances } = this.#tail;
    let top = -1;
    this.shown = 0;
    this.fresh = 0;
    for (let line = Math.max(0, written - capacity); line < written; line++) {
      const slot = line % capacity;
      if (!this.hiddenLevels.has(levels[slot]) && !this.hiddenInstances.has(instances[slot])) {
        if (top === -1 && line >= this.#anchor) top = this.shown;
        if (line >= this.#since) this.fresh++;
        this.#order[this.shown++] = line;
      }
    }
    const last = this.shown - this.rows;
    this.first = this.following || top === -1 || top > last ? Math.max(0, last) : top;
    this.#read = written;
  }

  /** The tail's slot of the line in the window's row `index`, or -1 past the last line. */
  public slot(index: number): number {
    const row = this.first + index;
    return row < this.shown ? this.#order[row] % this.#tail.capacity : -1;
  }

  /** The scrollTop that shows the window. */
  public get scrollTop(): number {
    return this.first * ROW + (this.following ? 0 : this.#offset);
  }

  /** The box was scrolled to `scrollTop`: returns whether the window has to be painted again. */
  public scroll(scrollTop: number): boolean {
    const top = Math.floor(scrollTop / ROW);
    // At the end, give or take 2 pixels (a zoomed page rounds the paint's scrollTop), but no more:
    // the first frame of a smooth scroll up moves a few pixels, and must stop the following
    const end = scrollTop + 2 >= (this.shown - this.rows) * ROW;
    if (!end) {
      if (this.following) this.#since = this.#read;
      this.#anchor = this.#order[top];
      this.#offset = scrollTop - top * ROW;
    }
    // Within the window's first row (the paint's own scroll included), no line moves
    const moved = end !== this.following || top !== this.first;
    this.following = end;
    return moved;
  }
}
