// The behaviour every Game of Life twin promises, whatever its model: driven only through the DOM
// and checked after each action. How to read the board is each twin's (cells' classes, or what a
// canvas was painted), as a "#" for each live cell and a "." for each dead one, row by row. The
// cells repainted are the same on every twin; what a twin recalculates is its own (its tests).
// life-unbounded is no twin in two things, which it leaves out: its plane has no edges to wrap, and
// it paints every live cell again, so it counts none.

import { describe, expect, test } from "bun:test";

interface Options {
  readonly width: number;
  readonly height: number;
  readonly frame: (run: () => void) => number;
  readonly cancel: (id: number) => void;
  readonly now: () => number;
  readonly random: () => number;
}

/** Mounts a game in `parent` and returns its unmount. */
export type Mount = (parent: Element, options: Options) => () => void;
/** The board `parent` shows, `width` cells wide: "#" or "." per cell, row by row, in one string. */
export type Read = (parent: Element, width: number, height: number) => string;

export const WIDTH = 40;
export const HEIGHT = 12;

/** Gosper's glider gun. */
const GUN = [
  "........................#...........",
  "......................#.#...........",
  "............##......##............##",
  "...........#...#....##............##",
  "##........#.....#...##..............",
  "##........#...#.##....#.#...........",
  "..........#.....#.......#...........",
  "...........#...#....................",
  "............##......................",
];
const GLIDER = [".#.", "..#", "###"];

/** An empty board's rows with `pattern`'s live cells at `column`, `row` (the edges wrap). */
export const placed = (pattern: string[], column: number, row: number): string[] => {
  const grid = Array.from({ length: HEIGHT }, () => Array.from({ length: WIDTH }, () => "."));
  for (const [down, line] of pattern.entries()) {
    for (let across = 0; across < line.length; across++) {
      if (line[across] === "#") grid[(row + down) % HEIGHT][(column + across) % WIDTH] = "#";
    }
  }
  return grid.map((cells) => cells.join(""));
};

/** A mounted game, driven through its DOM. */
export interface Game extends Disposable {
  readonly parent: HTMLElement;
  /** A pointer event at the middle of the cell at `cell`, the main button held unless `held` says. */
  readonly pointer: (type: string, cell: number[], held?: number) => void;
  /** The board's rows. */
  readonly rows: () => string[];
  /** Chooses the pattern `name`. */
  readonly choose: (name: string) => void;
  /** The pattern chosen. */
  readonly chosen: () => string;
  /** Clicks the button named `name`, `times` times. */
  readonly click: (name: string, times?: number) => void;
  /** The text of the Play button. */
  readonly playText: () => string | null;
  /** Presses the first cell, drags through the others, and lets go on the last. */
  readonly draw: (...cells: number[][]) => void;
  /** Runs the frames asked for so far. */
  readonly frame: () => void;
  /** How many frames are asked for and not yet run. */
  readonly pending: () => number;
  /** The value the stats show for `name`. */
  readonly stat: (name: string) => string | null;
}

interface Setup {
  readonly width?: number;
  readonly height?: number;
  /** Draws for Random. */
  readonly random?: () => number;
}

/**
 * A game in the document as it opens, its board 10 CSS pixels a cell at (100, 50) (happy-dom has no
 * layout). Frames run by hand, and the clock says 1.5 ms have passed at each update. Unmounted at
 * the end of the block (`using`).
 */
export const opened = (
  mount: Mount,
  read: Read,
  { width = WIDTH, height = HEIGHT, random = () => 0.5 }: Setup = {},
): Game => {
  const parent = document.body.appendChild(document.createElement("main"));
  const frames = new Map<number, () => void>();
  let ids = 0;
  let calls = 0;
  const unmount = mount(parent, {
    width,
    height,
    frame: (run) => {
      frames.set(++ids, run);
      return ids;
    },
    cancel: (id) => {
      frames.delete(id);
    },
    now: () => 1.5 * calls++,
    random,
  });
  const board = parent.querySelector<HTMLElement>('[aria-label="Board"]');
  if (!board) throw new Error("no board");
  board.getBoundingClientRect = () => new window.DOMRect(100, 50, width * 10, height * 10);
  const pointer = (type: string, [column, row]: number[], held = 1): void => {
    board.dispatchEvent(
      new window.PointerEvent(type, {
        pointerId: 1,
        button: 0,
        buttons: held,
        clientX: 105 + column * 10,
        clientY: 55 + row * 10,
        bubbles: true,
      }),
    );
  };
  const select = parent.querySelector("select")!; // the Pattern select is the first
  const buttonFor = (name: string): HTMLButtonElement => {
    const found = [...parent.querySelectorAll("button")].find((it) => it.textContent === name);
    if (!found) throw new Error(`no button ${name}`);
    return found;
  };
  return {
    parent,
    pointer,
    rows: () => read(parent, width, height).match(new RegExp(`.{${width}}`, "gu")) ?? [],
    choose: (name) => {
      select.value = name;
      if (select.value !== name) throw new Error(`no pattern ${name}`);
      select.dispatchEvent(new window.Event("change", { bubbles: true }));
    },
    chosen: () => select.value,
    click: (name, times = 1) => {
      for (let count = 0; count < times; count++) buttonFor(name).click();
    },
    playText: () => [...parent.querySelectorAll("button")][0].textContent,
    draw: (...cells) => {
      pointer("pointerdown", cells[0]);
      for (const cell of cells.slice(1)) pointer("pointermove", cell);
      pointer("pointerup", cells.at(-1)!, 0);
    },
    frame: () => {
      const due = [...frames.values()];
      frames.clear();
      for (const run of due) run();
    },
    pending: () => frames.size,
    stat: (name) => {
      const term = [...parent.querySelectorAll("dt")].find((dt) => dt.textContent === name);
      if (!term) throw new Error(`no stat ${name}`);
      return term.nextElementSibling!.textContent;
    },
    [Symbol.dispose]: () => {
      unmount();
      parent.remove();
    },
  };
};

/** A game as `opened` gives it, its board emptied. */
export const mounted: typeof opened = (...args) => {
  const life = opened(...args);
  life.choose("Empty");
  return life;
};

/** What not every game does: its edges wrap; it counts the cells it repaints. */
interface Does {
  /** The pattern it opens with. */
  readonly opens?: string;
  readonly wraps?: boolean;
  readonly repaints?: boolean;
}

export const lifeSuite = (
  mount: Mount,
  read: Read,
  { opens = "Glider gun", wraps = true, repaints = true }: Does = {},
): void => {
  const game = (setup?: Setup) => mounted(mount, read, setup);
  const empty = placed([], 0, 0);

  describe("board", () => {
    test("a press on a dead cell brings it to life", () => {
      expect.assertions(2);
      using life = game();
      life.draw([3, 4]);
      expect(life.rows()).toStrictEqual(placed(["#"], 3, 4));
      expect(life.stat("Population")).toBe("1");
    });

    test("a drag brings every cell it crosses to life", () => {
      expect.assertions(1);
      using life = game();
      life.draw([3, 4], [4, 4], [4, 5]);
      expect(life.rows()).toStrictEqual(placed(["##", ".#"], 3, 4));
    });

    test("a drag that starts on a live cell kills the cells it crosses", () => {
      expect.assertions(2);
      using life = game();
      life.draw([3, 4], [4, 4], [5, 4]);
      life.draw([4, 4], [3, 4]);
      expect(life.rows()).toStrictEqual(placed(["#"], 5, 4));
      expect(life.stat("Population")).toBe("1");
    });

    test("a move with no button held ends the drag", () => {
      expect.assertions(1);
      using life = game();
      life.pointer("pointerdown", [3, 4]);
      life.pointer("pointermove", [4, 4], 0);
      life.pointer("pointermove", [5, 4]);
      expect(life.rows()).toStrictEqual(placed(["#"], 3, 4));
    });

    test("a move after the release draws nothing", () => {
      expect.assertions(1);
      using life = game();
      life.draw([3, 4]);
      life.pointer("pointermove", [4, 4]);
      expect(life.rows()).toStrictEqual(placed(["#"], 3, 4));
    });
  });

  describe("patterns", () => {
    /** The size of the pages' boards: every pattern has room. */
    const WIDE = { width: 96, height: 56 };
    const population = (life: Game): number => Number(life.stat("Population"));

    test(`opens with ${opens} on the board`, () => {
      expect.assertions(2);
      using asOpened = opened(mount, read, { random: () => 0 });
      using chosen = opened(mount, read, { random: () => 0 });
      chosen.choose(opens);
      expect(asOpened.chosen()).toBe(opens);
      expect(asOpened.rows()).toStrictEqual(chosen.rows());
    });

    test("Glider gun shows Gosper's gun, in the middle", () => {
      expect.assertions(2);
      using life = game();
      life.choose("Glider gun");
      expect(life.rows()).toStrictEqual(placed(GUN, 2, 1));
      expect(life.stat("Population")).toBe("36");
    });

    test("Glider gun is back every 30 generations, with a glider more", () => {
      expect.assertions(1);
      using life = game(WIDE);
      life.choose("Glider gun");
      const after = [30, 60].map(() => {
        life.click("Step ×10", 3);
        return population(life);
      });
      expect(after).toStrictEqual([36 + 5, 36 + 10]);
    });

    test("Pulsar repeats every 3 generations", () => {
      expect.assertions(3);
      using life = game(WIDE);
      life.choose("Pulsar");
      const start = life.rows();
      life.click("Step");
      expect(life.rows()).not.toStrictEqual(start);
      expect(population(life)).toBe(56);
      life.click("Step", 2);
      expect(life.rows()).toStrictEqual(start);
    });

    test("Spaceships are two cells further left every 4 generations", () => {
      expect.assertions(2);
      using life = game(WIDE);
      life.choose("Spaceships");
      const start = life.rows();
      life.click("Step", 4);
      expect(population(life)).toBe(9 + 11 + 13);
      expect(life.rows()).toStrictEqual(start.map((row) => `${row.slice(2)}..`));
    });

    test.each([
      ["R-pentomino", 5],
      ["Acorn", 7],
      ["Diehard", 7],
    ])("%s starts from %d cells", (name, cells) => {
      expect.assertions(1);
      using life = game(WIDE);
      life.choose(name);
      expect(population(life)).toBe(cells);
    });

    test("Diehard is gone after 130 generations, and not before", () => {
      expect.assertions(2);
      using life = game(WIDE);
      life.choose("Diehard");
      life.click("Step ×10", 12);
      life.click("Step", 9);
      expect(population(life)).toBeGreaterThan(0);
      life.click("Step");
      expect(population(life)).toBe(0);
    });

    test("Random brings to life each cell whose draw is under 0.25, row by row", () => {
      expect.assertions(1);
      let draws = 0;
      using life = game({ random: () => (draws++ % 2 === 0 ? 0.249 : 0.25) });
      draws = 0;
      life.choose("Random");
      expect(life.rows()).toStrictEqual(
        Array.from({ length: HEIGHT }, () => "#.".repeat(WIDTH / 2)),
      );
    });

    test("Empty kills every cell", () => {
      expect.assertions(2);
      using life = game();
      life.choose("Glider gun");
      life.choose("Empty");
      expect(life.rows()).toStrictEqual(empty);
      expect(life.stat("Population")).toBe("0");
    });

    test("Reset loads the pattern chosen again, at generation 0", () => {
      expect.assertions(2);
      using life = game();
      life.choose("Glider gun");
      life.draw([0, 11]);
      life.click("Step", 3);
      life.click("Reset");
      expect(life.rows()).toStrictEqual(placed(GUN, 2, 1));
      expect(life.stat("Generation")).toBe("0");
    });

    test("a pattern chosen starts again at generation 0", () => {
      expect.assertions(1);
      using life = game();
      life.click("Step", 3);
      life.choose("Glider gun");
      expect(life.stat("Generation")).toBe("0");
    });
  });

  describe("rules", () => {
    test("Step turns a blinker, each cell changing at once", () => {
      expect.assertions(2);
      using life = game();
      life.draw([5, 5], [6, 5], [7, 5]);
      life.click("Step");
      expect(life.rows()).toStrictEqual(placed(["#", "#", "#"], 6, 4));
      expect(life.stat("Generation")).toBe("1");
    });

    test("a block stays as it is", () => {
      expect.assertions(1);
      using life = game();
      life.draw([5, 5], [6, 5], [6, 6], [5, 6]);
      life.click("Step");
      expect(life.rows()).toStrictEqual(placed(["##", "##"], 5, 5));
    });

    test("a cell with four neighbours dies; a dead one with three comes alive", () => {
      expect.assertions(1);
      using life = game();
      life.draw([6, 5], [5, 6], [6, 6], [7, 6], [6, 7]);
      life.click("Step");
      expect(life.rows()).toStrictEqual(placed(["###", "#.#", "###"], 5, 5));
    });

    test("a glider moves a cell down and right every four steps", () => {
      expect.assertions(1);
      using life = game();
      life.draw([2, 1], [3, 2], [1, 3], [2, 3], [3, 3]);
      life.click("Step", 4);
      expect(life.rows()).toStrictEqual(placed(GLIDER, 2, 2));
    });

    test.if(wraps)("a glider leaving the bottom right corner comes back at the top left", () => {
      expect.assertions(1);
      using life = game();
      const start = placed(GLIDER, WIDTH - 2, HEIGHT - 2);
      for (const [row, line] of start.entries()) {
        for (let column = 0; column < line.length; column++) {
          if (line[column] === "#") life.draw([column, row]);
        }
      }
      life.click("Step", 8);
      expect(life.rows()).toStrictEqual(placed(GLIDER, 0, 0));
    });

    test("a cell drawn after some steps joins the next one", () => {
      expect.assertions(2);
      using life = game();
      life.click("Step", 2);
      life.draw([5, 5], [6, 5], [7, 5]);
      life.click("Step");
      expect(life.rows()).toStrictEqual(placed(["#", "#", "#"], 6, 4));
      expect(life.stat("Generation")).toBe("3");
    });

    test("Step ×10 shows what ten Steps show", () => {
      expect.assertions(1);
      using once = game();
      using each = game();
      once.choose("Glider gun");
      each.choose("Glider gun");
      once.click("Step ×10");
      each.click("Step", 10);
      expect(once.rows()).toStrictEqual(each.rows());
    });

    test("Step ×10 counts ten generations", () => {
      expect.assertions(1);
      using life = game();
      life.click("Step ×10");
      expect(life.stat("Generation")).toBe("10");
    });
  });

  describe("play", () => {
    test("starts paused", () => {
      expect.assertions(2);
      using life = game();
      expect(life.playText()).toBe("Play");
      expect(life.pending()).toBe(0);
    });

    test("Play takes a step at each frame", () => {
      expect.assertions(2);
      using life = game();
      life.draw([5, 5], [6, 5], [7, 5]);
      life.click("Play");
      life.frame();
      life.frame();
      expect(life.rows()).toStrictEqual(placed(["###"], 5, 5));
      expect(life.stat("Generation")).toBe("2");
    });

    test("Play becomes Pause while it plays", () => {
      expect.assertions(1);
      using life = game();
      life.click("Play");
      expect(life.playText()).toBe("Pause");
    });

    test("Pause asks for no more frames", () => {
      expect.assertions(3);
      using life = game();
      life.click("Play");
      life.frame();
      life.click("Pause");
      expect(life.pending()).toBe(0);
      expect(life.playText()).toBe("Play");
      expect(life.stat("Generation")).toBe("1");
    });

    test("pauses at the step that leaves no cell alive", () => {
      expect.assertions(4);
      using life = game();
      life.draw([5, 5]);
      life.click("Play");
      life.frame();
      expect(life.stat("Population")).toBe("0");
      expect(life.playText()).toBe("Play");
      expect(life.pending()).toBe(0);
      expect(life.stat("Generation")).toBe("1");
    });

    test("pauses when Empty is chosen while it plays", () => {
      expect.assertions(2);
      using life = game();
      life.choose("Glider gun");
      life.click("Play");
      life.choose("Empty");
      expect(life.playText()).toBe("Play");
      expect(life.pending()).toBe(0);
    });

    test("a cell drawn while it plays joins the next step", () => {
      expect.assertions(1);
      using life = game();
      life.click("Play");
      life.frame();
      life.draw([5, 5], [6, 5], [7, 5]);
      life.frame();
      expect(life.rows()).toStrictEqual(placed(["#", "#", "#"], 6, 4));
    });

    test("unmounting while it plays cancels its frame and removes its nodes", () => {
      expect.assertions(2);
      const life = game();
      life.click("Play");
      life[Symbol.dispose]();
      expect(life.pending()).toBe(0);
      expect(life.parent.childElementCount).toBe(0);
    });
  });

  describe("stats", () => {
    test.if(repaints)("show a dash for the work until the first update", () => {
      expect.assertions(1);
      using life = opened(mount, read);
      const work = ["Cells recalculated", "Cells repainted", "Time"];
      expect(work.map((name) => life.stat(name))).toStrictEqual(["–", "–", "–"]);
    });

    test("show how long the last update took", () => {
      expect.assertions(1);
      using life = game();
      life.click("Step");
      expect(life.stat("Time")).toBe("1.5 ms");
    });

    test.if(repaints)("a drawn cell repaints one cell", () => {
      expect.assertions(1);
      using life = game();
      life.draw([3, 4]);
      expect(life.stat("Cells repainted")).toBe("1");
    });

    test.if(repaints)("a step of a blinker repaints the four cells that changed", () => {
      expect.assertions(1);
      using life = game();
      life.draw([5, 5], [6, 5], [7, 5]);
      life.click("Step");
      expect(life.stat("Cells repainted")).toBe("4");
    });

    test.if(repaints)("Step ×10 of a blinker repaints nothing: it ends as it was", () => {
      expect.assertions(1);
      using life = game();
      life.draw([5, 5], [6, 5], [7, 5]);
      life.click("Step ×10");
      expect(life.stat("Cells repainted")).toBe("0");
    });
  });
};
