// What the Pattern select offers: famous patterns, drawn with a "#" for each live cell, and Random.
//
//   pattern("Glider gun", 96, 56, Math.random); // 96 × 56 numbers, a 1 for each live cell

const DRAWINGS: Readonly<Record<string, readonly string[]>> = {
  // Bill Gosper's: a new glider every 30 generations
  "Glider gun": [
    "........................#...........",
    "......................#.#...........",
    "............##......##............##",
    "...........#...#....##............##",
    "##........#.....#...##..............",
    "##........#...#.##....#.#...........",
    "..........#.....#.......#...........",
    "...........#...#....................",
    "............##......................",
  ],
  // Beats: three shapes, over and over
  Pulsar: [
    "..###...###..",
    ".............",
    "#....#.#....#",
    "#....#.#....#",
    "#....#.#....#",
    "..###...###..",
    ".............",
    "..###...###..",
    "#....#.#....#",
    "#....#.#....#",
    "#....#.#....#",
    ".............",
    "..###...###..",
  ],
  // Light, middle, and heavy weight: each goes two cells left every four generations
  Spaceships: [
    ".#..#..",
    "#......",
    "#...#..",
    "####...",
    ".......",
    ".......",
    ".......",
    "...#...",
    ".#...#.",
    "#......",
    "#....#.",
    "#####..",
    ".......",
    ".......",
    ".......",
    "...##..",
    ".#....#",
    "#......",
    "#.....#",
    "######.",
  ],
  // Five cells that take 1103 generations to settle, where nothing is in their way
  "R-pentomino": [".##", "##.", ".#."],
  // Seven that take 5206
  Acorn: [".#.....", "...#...", "##..###"],
  // Seven that are gone after 130
  Diehard: ["......#.", "##......", ".#...###"],
  Empty: [],
};

/** The patterns' names, the one the game opens with first. */
export const NAMES: readonly string[] = [...Object.keys(DRAWINGS), "Random"];

/**
 * The pattern `name` in the middle of `width` by `height` cells: a 1 for each live cell and a 0 for
 * each dead one, row by row. Random brings to life each cell whose draw is under 0.25.
 */
export const pattern = (
  name: string,
  width: number,
  height: number,
  random: () => number,
): Uint8Array => {
  if (name === "Random") {
    return Uint8Array.from({ length: width * height }, () => Number(random() < 0.25));
  }
  const cells = new Uint8Array(width * height);
  const drawing = DRAWINGS[name];
  const top = Math.floor((height - drawing.length) / 2);
  for (const [row, line] of drawing.entries()) {
    const left = Math.floor((width - line.length) / 2);
    for (let column = 0; column < line.length; column++) {
      if (line[column] === "#") cells[(top + row) * width + left + column] = 1;
    }
  }
  return cells;
};
