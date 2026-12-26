// Conway's Game of Life without the DOM, on a plane with no edges: the cells are kept in tiles of
// 32 by 32, made where the population goes and dropped where it has left. Each tile has a tick,
// which counts its changes (README "Mutable data"), and a computed for its next cells, which reads
// its own tick and those of the tiles around it. So a step works out only the tiles in or next to
// which something changed: reading any other is one flag test. As in life-cells a step reads every
// next state first, then swaps the changed tiles in one batch, so every cell changes at once.
//
// The plane does end, far out: no tile is made beyond `limit` tiles from the origin, and what
// reaches the outermost tiles is removed, so a glider gun's work stays bounded.
//
// Read next: life.ts (the page). patterns.ts and strokes.ts are its patterns and its drawing.
//
//   const world = new World(32); // in an owner: the computeds are its
//   world.load(pattern, 96);
//   world.step();

import {
  batch,
  type Computed,
  computed,
  dispose,
  get,
  owner,
  type ReadonlySignal,
  set,
  type Signal,
  signal,
  within,
} from "stage1";

/** The cells along a tile's side. */
export const SIZE = 32;
/** The side of a tile with one more cell all round, from the tiles around it. */
const PADDED = SIZE + 2;

/** The first and last column and row of some cells. */
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface Tile {
  /** Its place among the tiles: the tile 1 east, 0 south holds columns 32 to 63 of rows 0 to 31. */
  readonly east: number;
  readonly south: number;
  /** A 1 for each live cell and a 0 for each dead one, row by row from the tile's top left. */
  cells: Uint8Array;
  /** How many of its cells are alive, and their bounds within the tile (if any are). */
  live: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
  /** The array its next cells are worked out into. */
  spare: Uint8Array;
  /** Counts its changes. */
  readonly tick: Signal<number>;
  /** Works out its next cells into `spare`: whether they differ from `cells`. */
  readonly next: Computed<boolean>;
}

/** Counts `tick` up. Wraps: stays a small integer. */
const bump = (tick: Signal<number>): void => {
  // oxlint-disable-next-line no-bitwise
  set(tick, (tick.v + 1) & 0x3fffffff);
};

/** Counts the live cells of `tile`, and finds their bounds. */
const measure = (tile: Tile): void => {
  tile.live = 0;
  tile.left = SIZE;
  tile.top = SIZE;
  tile.right = -1;
  tile.bottom = -1;
  for (let row = 0; row < SIZE; row++) {
    for (let column = 0; column < SIZE; column++) {
      if (tile.cells[row * SIZE + column] === 1) {
        tile.live++;
        tile.left = Math.min(tile.left, column);
        tile.top = Math.min(tile.top, row);
        tile.right = Math.max(tile.right, column);
        tile.bottom = row;
      }
    }
  }
};

/** From a tile to itself and the eight around it: tiles east, tiles south. */
const AROUND = [-1, 0, 1].flatMap((down) => [-1, 0, 1].map((across) => [across, down]));
/** A tile's cells with its neighbours' nearest ones around them, while a computed runs. */
const padded = new Uint8Array(PADDED * PADDED);

/**
 * Copies into `padded` what a tile lends the tile it is `across`, `down` tiles from: all its
 * `cells` to itself, its nearest row or column to a tile beside it, a corner cell to one
 * diagonally off.
 */
const lend = (cells: Uint8Array, across: number, down: number): void => {
  const left = across < 0 ? SIZE - 1 : 0;
  const right = across > 0 ? 0 : SIZE - 1;
  const top = down < 0 ? SIZE - 1 : 0;
  const bottom = down > 0 ? 0 : SIZE - 1;
  for (let row = top; row <= bottom; row++) {
    const to = (row + down * SIZE + 1) * PADDED + across * SIZE + 1;
    for (let column = left; column <= right; column++) {
      padded[to + column] = cells[row * SIZE + column];
    }
  }
};

export class World {
  /** The tiles there are, by `#key`: every tile with a live cell, and the tiles around those. */
  public readonly tiles = new Map<number, Tile>();
  public generation = 0;
  public population = 0;
  /** Counts the updates: whatever reads the world reads this first. */
  public readonly tick: ReadonlySignal<number>;
  /** The bounds of the live cells, a new object only when they change; none without live cells. */
  public readonly extent: ReadonlySignal<Box | undefined>;
  /** Tiles worked out since the page last zeroed it: a plain count for its stats, no state. */
  public recalculated = 0;
  readonly #limit: number;
  readonly #tick = signal(0);
  readonly #extent = signal<Box | undefined>(undefined);
  /** Who made the world: tiles are made later, from events and frames, and are its too. */
  readonly #owner = owner()!;
  /** The tiles a step changes, kept between steps so that a step allocates nothing. */
  readonly #changed: Tile[] = [];

  /** A world whose tiles go from `-limit` up to `limit` (not included) each way. */
  public constructor(limit: number) {
    this.#limit = limit;
    this.tick = this.#tick;
    this.extent = this.#extent;
  }

  /** Whether the cell at `column`, `row` is alive. */
  public has(column: number, row: number): boolean {
    const tile = this.#at(Math.floor(column / SIZE), Math.floor(row / SIZE));
    return tile?.cells[(row - tile.south * SIZE) * SIZE + column - tile.east * SIZE] === 1;
  }

  /** One generation. */
  public step(): void {
    const changed = this.#changed;
    changed.length = 0;
    // Every next state is read before any tile changes
    for (const tile of this.tiles.values()) if (get(tile.next)) changed.push(tile);
    batch(() => {
      for (const tile of changed) {
        this.population -= tile.live;
        [tile.cells, tile.spare] = [tile.spare, tile.cells];
        measure(tile);
        // In an outermost tile, what has come clear of the tile's edges goes, whole: cut at an
        // edge, a glider would leave a block there for the next one to hit
        if (
          tile.live > 0
          && this.#isOutermost(tile)
          && tile.left > 1
          && tile.top > 1
          && tile.right < SIZE - 2
          && tile.bottom < SIZE - 2
        ) {
          tile.cells.fill(0);
          measure(tile);
        }
        this.population += tile.live;
        bump(tile.tick);
      }
      for (const tile of changed) if (tile.live > 0) this.#surround(tile);
      this.generation++;
      if (this.generation % SIZE === 0) this.#sweep();
      this.#publish();
    });
  }

  /** Brings the cell at `column`, `row` to life, or kills it. Beyond the limit: nothing. */
  public flip(column: number, row: number): void {
    const east = Math.floor(column / SIZE);
    const south = Math.floor(row / SIZE);
    if (!this.#isInside(east, south)) return;
    batch(() => {
      const tile = this.#at(east, south) ?? this.#make(east, south);
      const at = (row - south * SIZE) * SIZE + column - east * SIZE;
      tile.cells[at] = 1 - tile.cells[at];
      this.population += tile.cells[at] === 1 ? 1 : -1;
      measure(tile);
      bump(tile.tick);
      if (tile.live > 0) this.#surround(tile);
      this.#publish();
    });
  }

  /**
   * Starts again at generation 0 from `pattern`, rows of `width` cells from the origin: a 1 for
   * each live cell, a 0 for each dead one. Cells beyond the limit are ignored.
   */
  public load(pattern: ArrayLike<number>, width: number): void {
    batch(() => {
      for (const tile of this.tiles.values()) dispose(tile.next);
      this.tiles.clear();
      this.population = 0;
      for (let index = 0; index < pattern.length; index++) {
        if (pattern[index] === 1) {
          const column = index % width;
          const row = (index - column) / width;
          const east = Math.floor(column / SIZE);
          const south = Math.floor(row / SIZE);
          if (this.#isInside(east, south)) {
            const tile = this.#at(east, south) ?? this.#make(east, south);
            tile.cells[(row - south * SIZE) * SIZE + column - east * SIZE] = 1;
            this.population++;
          }
        }
      }
      // The tiles made around a tile come later in the map: they are empty, and add none
      for (const tile of this.tiles.values()) {
        measure(tile);
        if (tile.live > 0) this.#surround(tile);
      }
      this.generation = 0;
      this.#publish();
    });
  }

  #isInside(east: number, south: number): boolean {
    const limit = this.#limit;
    return east >= -limit && south >= -limit && east < limit && south < limit;
  }

  #isOutermost({ east, south }: Tile): boolean {
    return !(this.#isInside(east - 1, south - 1) && this.#isInside(east + 1, south + 1));
  }

  /** The tile `east`, `south` tiles from the origin, if there is one. */
  #at(east: number, south: number): Tile | undefined {
    // A place beyond the limit would have the key of one inside it
    return this.#isInside(east, south)
      ? this.tiles.get((south + this.#limit) * 2 * this.#limit + east + this.#limit)
      : undefined;
  }

  /** A new, empty tile, which must be inside the limit. */
  #make(east: number, south: number): Tile {
    const tile: Tile = {
      east,
      south,
      cells: new Uint8Array(SIZE * SIZE),
      live: 0,
      left: SIZE,
      top: SIZE,
      right: -1,
      bottom: -1,
      spare: new Uint8Array(SIZE * SIZE),
      tick: signal(0),
      next: within(this.#owner, () => computed(() => this.#next(tile)))!,
    };
    // The tiles around it worked out their next cells without it: a count up of their ticks has
    // their computeds run again, which then find it, and read its tick from then on
    for (const [across, down] of AROUND) {
      const near = this.#at(east + across, south + down);
      if (near) bump(near.tick);
    }
    this.tiles.set((south + this.#limit) * 2 * this.#limit + east + this.#limit, tile);
    return tile;
  }

  /** Makes the tiles around `tile` that are missing, so that its cells can spread to them. */
  #surround({ east, south }: Tile): void {
    for (const [across, down] of AROUND) {
      if (this.#isInside(east + across, south + down) && !this.#at(east + across, south + down)) {
        this.#make(east + across, south + down);
      }
    }
  }

  /** Drops each tile with no live cell in it or around it: its computed goes with it. */
  #sweep(): void {
    for (const [key, tile] of this.tiles) {
      const isUsed = AROUND.some(
        ([across, down]) => (this.#at(tile.east + across, tile.south + down)?.live ?? 0) > 0,
      );
      if (!isUsed) {
        dispose(tile.next);
        this.tiles.delete(key);
      }
    }
  }

  /** A tile's computed: works out the cells after `tile.cells` into `tile.spare`. */
  #next(tile: Tile): boolean {
    this.recalculated++;
    // The tile's cells in the middle, and around them the nearest row, column, or corner of each
    // tile there is next to it: dead where there is none. Plain loops, here and in `lend`: under
    // Bun the copy ran five times slower inside a `for…of` over AROUND
    padded.fill(0);
    for (let down = -1; down <= 1; down++) {
      for (let across = -1; across <= 1; across++) {
        const from = this.#at(tile.east + across, tile.south + down);
        if (from) {
          get(from.tick);
          lend(from.cells, across, down);
        }
      }
    }
    const { spare } = tile;
    let isChanged = false;
    for (let row = 0; row < SIZE; row++) {
      for (let column = 0; column < SIZE; column++) {
        const at = (row + 1) * PADDED + column + 1;
        const count =
          padded[at - PADDED - 1]
          + padded[at - PADDED]
          + padded[at - PADDED + 1]
          + padded[at - 1]
          + padded[at + 1]
          + padded[at + PADDED - 1]
          + padded[at + PADDED]
          + padded[at + PADDED + 1];
        const on = count === 3 || (count === 2 && padded[at] === 1) ? 1 : 0;
        spare[row * SIZE + column] = on;
        if (on !== padded[at]) isChanged = true;
      }
    }
    return isChanged;
  }

  #publish(): void {
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (const tile of this.tiles.values()) {
      if (tile.live > 0) {
        left = Math.min(left, tile.east * SIZE + tile.left);
        top = Math.min(top, tile.south * SIZE + tile.top);
        right = Math.max(right, tile.east * SIZE + tile.right);
        bottom = Math.max(bottom, tile.south * SIZE + tile.bottom);
      }
    }
    const old = this.#extent.v;
    if (left === Infinity) set(this.#extent, undefined);
    else if (
      !old
      || old.left !== left
      || old.top !== top
      || old.right !== right
      || old.bottom !== bottom
    ) {
      set(this.#extent, { left, top, right, bottom });
    }
    bump(this.#tick);
  }
}
