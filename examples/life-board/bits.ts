// Conway's Game of Life without the DOM, the whole board behind one signal: no signal holds a cell,
// one tick counts the updates (README "Mutable data"), and whatever shows the board follows the
// tick. So the loops below are plain ones over typed arrays, free to be fast: about a tenth of a
// millisecond for a generation of half a million cells. What makes it so, each marked where it is
// done:
//
// - A bit per cell, 32 cells to a word of one flat typed array: every operation on a word works
//   out 32 cells at once.
// - Two arrays that swap, and scratch arrays made once: a step allocates nothing.
// - Spare cells round the board, filled from the opposite edges before a step: the edges wrap,
//   and the loops never ask where they are.
// - No branch per cell: neighbours are counted by adding whole words, as binary digits.
//
// Read next: life.ts (the page). patterns.ts and strokes.ts are its patterns and its drawing.
//
//   const bits = new Bits(960, 540);
//   sub(bits.tick, () => paint(bits.cells));
//   bits.step();

// oxlint-disable no-bitwise -- the model is bits

import { type ReadonlySignal, set, signal } from "stage1";

/** How many bits of `word` are set: added up in pairs of bits, then fours, then bytes. */
const count = (word: number): number => {
  let sums = word - ((word >>> 1) & 0x55555555);
  sums = (sums & 0x33333333) + ((sums >>> 2) & 0x33333333);
  return Math.imul((sums + (sums >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
};

export class Bits {
  public readonly width: number;
  public readonly height: number;
  /** Words in a row: the cell at `column` is bit `column + 1` of its row, the lowest bit first. */
  public readonly stride: number;
  /** A row of `stride` words per board row, after one spare row. */
  public cells: Uint32Array;
  public generation = 0;
  /** Counts the updates: whatever reads the board reads this first. */
  public readonly tick: ReadonlySignal<number>;
  /** Cells worked out since the page last zeroed it: a plain count for its stats, no state. */
  public recalculated = 0;
  /** The array the next step writes. */
  #spare: Uint32Array;
  /** Each word of a row with only its cells' bits set, not the spare ones. */
  readonly #mask: Uint32Array;
  /** For each cell, itself and its left and right added up, as two binary digits. */
  readonly #ones: Uint32Array;
  readonly #twos: Uint32Array;
  readonly #tick = signal(0);

  public constructor(width: number, height: number) {
    const stride = (width + 2 + 31) >>> 5;
    this.width = width;
    this.height = height;
    this.stride = stride;
    this.cells = new Uint32Array(stride * (height + 2));
    this.#spare = new Uint32Array(this.cells.length);
    this.#ones = new Uint32Array(this.cells.length);
    this.#twos = new Uint32Array(this.cells.length);
    this.#mask = new Uint32Array(stride);
    for (let column = 1; column <= width; column++) this.#mask[column >>> 5] |= 1 << (column & 31);
    this.tick = this.#tick;
  }

  /** How many cells are alive: counted when asked, once a paint, not in every step. */
  public get population(): number {
    const { cells, stride } = this;
    let population = 0;
    for (let at = stride; at < cells.length - stride; at++) population += count(cells[at]);
    return population;
  }

  /** Whether the cell at `index`, counted row by row from the top left, is alive. */
  public has(index: number): boolean {
    return (this.cells[this.#word(index)] & this.#bit(index)) !== 0;
  }

  /** One generation. */
  public step(): void {
    const { width, height, stride } = this;
    const from = this.cells;
    const to = this.#spare;
    const ones = this.#ones;
    const twos = this.#twos;
    const mask = this.#mask;
    const { length } = from;

    // The spare cells: each row's ends from its other end, then the rows above and below
    for (let at = stride; at <= height * stride; at += stride) {
      from[at] |= (from[at + (width >>> 5)] >>> (width & 31)) & 1;
      from[at + ((width + 1) >>> 5)] |= ((from[at] >>> 1) & 1) << ((width + 1) & 31);
    }
    from.copyWithin(0, height * stride, (height + 1) * stride);
    from.copyWithin((height + 1) * stride, stride, 2 * stride);

    // First pass, every word: each cell with its left and right, 0 to 3, as two binary digits. The
    // neighbours are the word itself moved a bit each way, with the bit that falls off taken from
    // the word beside it. Rows are not told apart: a bit carried over a row's end lands on a spare
    // cell, which the mask clears below
    let before = 0;
    let [word] = from;
    for (let at = 0; at < length; at++) {
      const after = at + 1 < length ? from[at + 1] : 0;
      const left = (word << 1) | (before >>> 31);
      const right = (word >>> 1) | (after << 31);
      ones[at] = left ^ word ^ right;
      twos[at] = (left & word) | (right & (left ^ word));
      before = word;
      word = after;
    }

    // Second pass, the board's rows: the counts of the row above, this row, and the row below,
    // added as numbers are on paper, digit by digit with carries, for 32 cells at once
    for (let row = 1; row <= height; row++) {
      for (let index = 0; index < stride; index++) {
        const at = row * stride + index;
        const a0 = ones[at - stride];
        const b0 = ones[at];
        const c0 = ones[at + stride];
        const a1 = twos[at - stride];
        const b1 = twos[at];
        const c1 = twos[at + stride];
        // The total of the nine cells, 0 to 9. Its 1s digit, and a 2 carried when two rows had a 1
        const units = a0 ^ b0 ^ c0;
        const carry = (a0 & b0) | (c0 & (a0 ^ b0));
        // Its 2s digit, from the rows' 2s and that carry, and its 4s digit, from their carries
        const sum = a1 ^ b1 ^ c1;
        const pairs = sum ^ carry;
        const fours = ((a1 & b1) | (c1 & (a1 ^ b1))) ^ (sum & carry);
        // Alive next with a total of three (binary 011), or of four (100) when alive now: itself
        // and three others
        const totalThree = units & pairs & ~fours;
        const totalFour = ~units & ~pairs & fours;
        to[at] = (totalThree | (from[at] & totalFour)) & mask[index];
      }
    }

    // The arrays swap: nothing is copied, nothing made
    this.cells = to;
    this.#spare = from;
    this.recalculated += width * height;
    this.generation++;
    this.#publish();
  }

  /** Brings the cell at `index` to life, or kills it. */
  public flip(index: number): void {
    this.cells[this.#word(index)] ^= this.#bit(index);
    this.#publish();
  }

  /** Starts again at generation 0 from `pattern`: a 1 for each live cell, a 0 for each dead one. */
  public load(pattern: ArrayLike<number>): void {
    this.cells.fill(0);
    for (let index = 0; index < pattern.length; index++) {
      // Every cell is dead: a flip of its bit brings one to life
      if (pattern[index] === 1) this.cells[this.#word(index)] ^= this.#bit(index);
    }
    this.generation = 0;
    this.#publish();
  }

  /** Where in `cells` the word of the cell at `index` is. */
  #word(index: number): number {
    const column = index % this.width;
    return ((index - column) / this.width + 1) * this.stride + ((column + 1) >>> 5);
  }

  /** The bit of the cell at `index` in its word. */
  #bit(index: number): number {
    return 1 << (((index % this.width) + 1) & 31);
  }

  #publish(): void {
    // Wraps: stays a small integer
    set(this.#tick, (this.#tick.v + 1) & 0x3fffffff);
  }
}
