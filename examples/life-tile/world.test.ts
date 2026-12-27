// The world by itself: the rules across tiles, against a plain set of live cells; which tiles a
// step works out; the tiles made and dropped as the population moves; the limit; and the bounds.
import { describe, expect, test } from "bun:test";
import { batch, dispose, ownerOf, type Scope, scope } from "stage1";
import { SIZE, World } from "./world.ts";

const GLIDER = [
  [1, 0],
  [2, 1],
  [0, 2],
  [1, 2],
  [2, 2],
];

/** A world of `limit` with `cells` alive, each moved by `column`, `row`; and the scope it is in. */
const made = (limit: number, cells: number[][], column = 0, row = 0): [World, Scope] => {
  let world!: World;
  const owner = scope(() => {
    world = new World(limit);
  });
  for (const [x, y] of cells) world.flip(x + column, y + row);
  return [world, owner];
};

/** The live cells of `world` from -80 to 239 each way, as "column,row", in order. */
const alive = (world: World): string[] => {
  const found = [];
  for (let row = -80; row < 240; row++) {
    for (let column = -80; column < 240; column++) {
      if (world.has(column, row)) found.push(`${column},${row}`);
    }
  }
  return found;
};

/** The generation after `cells` ("column,row" each) on a plane with no edges, by the rules. */
const reference = (cells: Set<string>): Set<string> => {
  const around = new Map<string, number>();
  for (const cell of cells) {
    const [column, row] = cell.split(",").map(Number);
    for (const down of [-1, 0, 1]) {
      for (const across of [-1, 0, 1]) {
        const key = `${column + across},${row + down}`;
        if (down !== 0 || across !== 0) around.set(key, (around.get(key) ?? 0) + 1);
      }
    }
  }
  const next = new Set<string>();
  for (const [key, count] of around) {
    if (count === 3 || (count === 2 && cells.has(key))) next.add(key);
  }
  return next;
};
const sorted = (cells: Iterable<string>): string[] => {
  const all = [...cells].map((cell) => cell.split(",").map(Number));
  return all.toSorted((a, b) => a[1] - b[1] || a[0] - b[0]).map((cell) => cell.join(","));
};

describe("rules", () => {
  // Over the corner where four tiles meet, and over one between tiles below zero
  test.each([
    [20, 20],
    [-12, -12],
  ])("a soup at %d, %d follows them for 60 generations, across tiles", (column, row) => {
    expect.assertions(60);
    let seed = 7;
    const soup = [];
    for (let y = 0; y < 24; y++) {
      for (let x = 0; x < 24; x++) {
        seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
        if (seed < 2_147_483_648 * 0.4) soup.push([x, y]);
      }
    }
    const [world] = made(8, soup, column, row);
    let cells = new Set(alive(world));
    for (let generation = 0; generation < 60; generation++) {
      cells = reference(cells);
      world.step();
      expect(alive(world)).toStrictEqual(sorted(cells));
    }
  });

  test("ten steps in one batch are ten generations", () => {
    expect.assertions(2);
    const [once] = made(8, GLIDER, 28, 28);
    const [each] = made(8, GLIDER, 28, 28);
    batch(() => {
      for (let count = 0; count < 10; count++) once.step();
    });
    for (let count = 0; count < 10; count++) each.step();
    expect(alive(once)).toStrictEqual(alive(each));
    expect(once.generation).toBe(10);
  });

  test("count the generations and the population", () => {
    expect.assertions(2);
    const [world] = made(8, GLIDER);
    world.step();
    world.step();
    expect(world.generation).toBe(2);
    expect(world.population).toBe(5);
  });
});

describe("tiles", () => {
  test("a live cell has its tile and the eight around it", () => {
    expect.assertions(1);
    const [world] = made(8, [[40, 40]]);
    expect(
      [...world.tiles.values()].map(({ east, south }) => `${east},${south}`).toSorted(),
    ).toStrictEqual(["0,0", "0,1", "0,2", "1,0", "1,1", "1,2", "2,0", "2,1", "2,2"]);
  });

  test("the first step works out every tile; a step of still lifes, none", () => {
    expect.assertions(2);
    const block = [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ];
    const [world] = made(8, block, 40, 40);
    world.step();
    expect(world.recalculated).toBe(9);
    world.recalculated = 0;
    world.step();
    expect(world.recalculated).toBe(0);
  });

  test("a step works out the tiles in or next to which something changed, no others", () => {
    expect.assertions(2);
    // A blinker in the tile at 0, 0, and a block four tiles away
    const [world] = made(8, [
      [5, 4],
      [5, 5],
      [5, 6],
      [140, 140],
      [141, 140],
      [140, 141],
      [141, 141],
    ]);
    world.step();
    expect(world.recalculated).toBe(18);
    world.recalculated = 0;
    world.step();
    expect(world.recalculated).toBe(9);
  });

  test("a drawn cell has its tile and those around it worked out again", () => {
    expect.assertions(1);
    const [world] = made(8, [
      [140, 140],
      [141, 140],
      [140, 141],
      [141, 141],
      [5, 5],
    ]);
    // The lone cell dies at the first step, and the second finds its tiles quiet
    world.step();
    world.step();
    world.recalculated = 0;
    world.flip(142, 142);
    world.step();
    expect(world.recalculated).toBe(9);
  });

  test("a tile made beside one already worked out is read by it from then on", () => {
    expect.assertions(2);
    // A block in the tile at 0, 0: the tile at 1, 0 is made around it, with none yet at 2, 0
    const [world] = made(8, [
      [5, 5],
      [6, 5],
      [5, 6],
      [6, 6],
    ]);
    world.step();
    world.step();
    // A blinker down the first column of the tile at 2, 0: it turns into the tile at 1, 0
    for (const row of [10, 11, 12]) world.flip(64, row);
    world.step();
    expect(world.has(63, 11)).toBe(true);
    expect(world.population).toBe(7);
  });

  test("a glider crosses from tile to tile whole, into tiles made for it", () => {
    expect.assertions(3);
    const [world] = made(8, GLIDER, 28, 28);
    expect(world.tiles.size).toBe(9);
    // 4 cells down and right every 16 generations: across the corner where four tiles meet
    for (let count = 0; count < 16; count++) world.step();
    expect(alive(world)).toStrictEqual(sorted(GLIDER.map(([x, y]) => `${x + 32},${y + 32}`)));
    expect(world.tiles.size).toBe(16);
  });

  test("the tiles a glider has left are dropped", () => {
    expect.assertions(3);
    const [world, owner] = made(8, GLIDER);
    const first = world.tiles.values().next().value!;
    expect(ownerOf(first.next)).toBe(owner);
    // 100 cells down and right: three tiles on
    for (let count = 0; count < 400; count++) world.step();
    expect(
      [...world.tiles.values()].map(({ east, south }) => `${east},${south}`).toSorted(),
    ).toStrictEqual(["2,2", "2,3", "2,4", "3,2", "3,3", "3,4", "4,2", "4,3", "4,4"]);
    // Its computed went with it
    expect(ownerOf(first.next)).toBeUndefined();
  });

  test("the tiles are their world's owner's: disposed with it", () => {
    expect.assertions(2);
    const [world, owner] = made(8, GLIDER);
    for (let count = 0; count < 140; count++) world.step();
    const tiles = [...world.tiles.values()];
    expect(tiles.map((tile) => ownerOf(tile.next))).toStrictEqual(tiles.map(() => owner));
    dispose(owner);
    expect(tiles.map((tile) => ownerOf(tile.next))).toStrictEqual(tiles.map(() => undefined));
  });
});

describe("limit", () => {
  test("a glider that reaches the outermost tiles is removed, and its tiles dropped", () => {
    expect.assertions(3);
    // Tiles from -2 to 1: the outermost ones start at cell 32
    const [world] = made(2, GLIDER, 20, 20);
    for (let count = 0; count < 40; count++) world.step();
    expect(world.population).toBe(5);
    for (let count = 0; count < 56; count++) world.step();
    expect(world.population).toBe(0);
    expect(world.tiles.size).toBe(0);
  });

  test("no tile is made beyond it", () => {
    expect.assertions(1);
    const [world] = made(2, [[SIZE * 2 - 1, SIZE * 2 - 1]]);
    expect(
      [...world.tiles.values()].map(({ east, south }) => `${east},${south}`).toSorted(),
    ).toStrictEqual(["0,0", "0,1", "1,0", "1,1"]);
  });

  test.each([
    [SIZE * 2, 0],
    [0, SIZE * 2],
    [-SIZE * 2 - 1, 0],
    [0, -SIZE * 2 - 1],
  ])("a cell drawn beyond it, at %d, %d, is not", (column, row) => {
    expect.assertions(3);
    const [world] = made(2, [[column, row]]);
    expect(world.has(column, row)).toBe(false);
    expect(world.population).toBe(0);
    expect(world.tiles.size).toBe(0);
  });

  test("the last cells inside it can be drawn", () => {
    expect.assertions(2);
    const [world] = made(2, [
      [-SIZE * 2, -SIZE * 2],
      [SIZE * 2 - 1, SIZE * 2 - 1],
    ]);
    expect(world.has(-SIZE * 2, -SIZE * 2)).toBe(true);
    expect(world.has(SIZE * 2 - 1, SIZE * 2 - 1)).toBe(true);
  });
});

describe("extent", () => {
  test("is the live cells' first and last column and row", () => {
    expect.assertions(1);
    const [world] = made(8, [
      [-3, 40],
      [70, -9],
      [5, 5],
    ]);
    expect(world.extent.v).toStrictEqual({ left: -3, top: -9, right: 70, bottom: 40 });
  });

  test.each([
    [-5, 10, { left: -5, top: 0, right: 21, bottom: 21 }],
    [10, -5, { left: 0, top: -5, right: 21, bottom: 21 }],
    [30, 10, { left: 0, top: 0, right: 30, bottom: 21 }],
    [10, 30, { left: 0, top: 0, right: 21, bottom: 30 }],
  ])("moves on the one side a cell is drawn beyond: at %d, %d", (column, row, box) => {
    expect.assertions(1);
    const [world] = made(8, [
      [0, 0],
      [21, 21],
    ]);
    world.flip(column, row);
    expect(world.extent.v).toStrictEqual(box);
  });

  test("is none without live cells", () => {
    expect.assertions(2);
    const [world] = made(8, [[5, 5]]);
    expect(world.extent.v).toBeDefined();
    world.step();
    expect(world.extent.v).toBeUndefined();
  });

  test("stays the same object while the bounds stand, and is a new one when they move", () => {
    expect.assertions(2);
    // A blinker turns inside the bounds of the block and cell around it
    const [world] = made(8, [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
      [10, 9],
      [10, 10],
      [10, 11],
      [20, 20],
      [21, 20],
      [20, 21],
      [21, 21],
    ]);
    const before = world.extent.v;
    world.step();
    expect(world.extent.v).toBe(before);
    world.flip(30, 30);
    expect(world.extent.v).toStrictEqual({ left: 0, top: 0, right: 30, bottom: 30 });
  });
});

describe("load", () => {
  test("ignores cells beyond either limit while keeping the last cell inside", () => {
    expect.assertions(3);
    const [world] = made(1, []);
    const width = SIZE + 1;
    const pattern = new Uint8Array(width * width);
    pattern[(SIZE - 1) * width + SIZE - 1] = 1;
    pattern[SIZE] = 1;
    pattern[SIZE * width] = 1;
    world.load(pattern, width);
    expect(world.population).toBe(1);
    expect(world.has(SIZE - 1, SIZE - 1)).toBe(true);
    expect(world.tiles.size).toBe(4);
  });

  test("replaces the cells with the pattern's, rows of the width given from the origin", () => {
    expect.assertions(4);
    const [world] = made(8, GLIDER, 100, 100);
    world.step();
    const [old] = world.tiles.values();
    world.load([0, 1, 0, 0, 0, 1], 3);
    // The tiles before are gone, their computeds with them
    expect(ownerOf(old.next)).toBeUndefined();
    expect(alive(world)).toStrictEqual(["1,0", "2,1"]);
    expect(world.population).toBe(2);
    expect(world.generation).toBe(0);
  });

  test("counts the tick up once", () => {
    expect.assertions(1);
    const [world] = made(8, []);
    const before = world.tick.v;
    world.load([1, 1, 1, 1], 2);
    expect(world.tick.v).toBe(before + 1);
  });
});
