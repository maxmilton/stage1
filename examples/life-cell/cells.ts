// Conway's Game of Life without the DOM: a signal per cell, and a computed per cell for its next
// state, which reads the cell and its eight neighbours (the edges wrap). A write marks only the nine
// computeds that read it, so a step works out only the cells next to a change: reading any other
// is one flag test. A step reads every next state first, then writes the flips in one batch, so
// every cell changes at once, as the rules require.
//
// Read next: life.ts (the page). patterns.ts and strokes.ts are its patterns and its drawing.
//
//   const cells = new Cells(96, 56);
//   cells.load(pattern);
//   cells.step();

import {
  batch,
  type Computed,
  computed,
  get,
  type ReadonlySignal,
  set,
  type Signal,
  signal,
} from "stage1/semilite";

export class Cells {
  public readonly width: number;
  public readonly height: number;
  /** Each cell, row by row from the top left. */
  public readonly alive: readonly ReadonlySignal<boolean>[];
  public readonly generation: ReadonlySignal<number>;
  public readonly population: ReadonlySignal<number>;
  /** Next states worked out since the page last zeroed it: a plain count for its stats, no state. */
  public recalculated = 0;
  readonly #alive: Signal<boolean>[];
  readonly #next: Computed<boolean>[];
  readonly #generation = signal(0);
  readonly #population = signal(0);
  /** The cells a step flips, kept between steps so that a step allocates nothing. */
  readonly #flips: number[] = [];

  public constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    const alive = Array.from({ length: width * height }, () => signal(false));
    this.#alive = alive;
    this.alive = alive;
    this.generation = this.#generation;
    this.population = this.#population;
    this.#next = alive.map((self, index) => {
      const column = index % width;
      const row = (index - column) / width;
      const around: Signal<boolean>[] = [];
      for (const down of [height - 1, 0, 1]) {
        for (const across of [width - 1, 0, 1]) {
          if (down !== 0 || across !== 0) {
            around.push(alive[((row + down) % height) * width + ((column + across) % width)]);
          }
        }
      }
      // The cell first, then its neighbours, in the same order every time
      return computed(() => {
        this.recalculated++;
        const on = get(self);
        let count = 0;
        for (const neighbour of around) if (get(neighbour)) count++;
        return count === 3 || (on && count === 2);
      });
    });
  }

  /** One generation. */
  public step(): void {
    const alive = this.#alive;
    const next = this.#next;
    const flips = this.#flips;
    flips.length = 0;
    // Every next state is read before any cell changes
    for (let index = 0; index < next.length; index++) {
      if (get(next[index]) !== alive[index].v) flips.push(index);
    }
    batch(() => {
      let population = this.#population.v;
      for (const index of flips) {
        const on = !alive[index].v;
        set(alive[index], on);
        population += on ? 1 : -1;
      }
      set(this.#population, population);
      set(this.#generation, this.#generation.v + 1);
    });
  }

  /** Brings the cell at `index` to life, or kills it. */
  public flip(index: number): void {
    const on = !this.#alive[index].v;
    batch(() => {
      set(this.#alive[index], on);
      set(this.#population, this.#population.v + (on ? 1 : -1));
    });
  }

  /** Starts again at generation 0 from `pattern`: a 1 for each live cell, a 0 for each dead one. */
  public load(pattern: ArrayLike<number>): void {
    batch(() => {
      let population = 0;
      for (const [index, cell] of this.#alive.entries()) {
        set(cell, pattern[index] === 1);
        population += pattern[index];
      }
      set(this.#population, population);
      set(this.#generation, 0);
    });
  }
}
