// What this game shares with the twins (life.suite.ts, less wrapping and repaint counts), and its
// own: the view, which follows the population. happy-dom's canvas has no 2D context: each game's
// canvas gets a fake that keeps the squares filled since it was last cleared.
import { describe, expect, spyOn, test } from "bun:test";
import { dispose } from "stage1";
import {
  type Game,
  HEIGHT,
  lifeSuite,
  type Mount,
  mounted,
  opened,
  type Read,
  WIDTH,
} from "../_shared/life.suite.ts";
import { Life } from "./life.ts";

/** The squares on each game's canvas: left, top, and side, in canvas pixels. */
const squares = new WeakMap<Element, number[][]>();

const mount: Mount = (parent, options) => {
  const filled: number[][] = [];
  squares.set(parent, filled);
  const context: Partial<CanvasRenderingContext2D> = {
    fillStyle: "",
    clearRect() {
      filled.length = 0;
    },
    fillRect(left: number, top: number, side: number) {
      filled.push([left, top, side]);
    },
  };
  const life = (() => {
    using _ = spyOn(window.HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      context as CanvasRenderingContext2D,
    );
    return Life(parent, options);
  })();
  return () => {
    dispose(life);
  };
};
/** The cells of the first view, 10 canvas pixels each: a square anywhere else throws. */
const read: Read = (parent, width, height) => {
  const cells = Array.from({ length: width * height }, () => ".");
  for (const [left, top, side] of squares.get(parent)!) {
    if (side !== 10 || left % 10 !== 0 || top % 10 !== 0) throw new Error("not the first view");
    if (left >= 0 && top >= 0 && left < width * 10 && top < height * 10) {
      cells[(top / 10) * width + left / 10] = "#";
    }
  }
  return cells.join("");
};

/** Runs frames until none is asked for, and returns how many it ran. */
const settle = (life: Game): number => {
  let frames = 0;
  while (life.pending() > 0) {
    if (++frames > 500) throw new Error("never settles");
    life.frame();
  }
  return frames;
};
/** A glider drawn with its top left at `column`, `row`: it goes down and right. */
const glider = (life: Game, column: number, row: number): void => {
  life.draw([column + 1, row], [column + 2, row + 1]);
  life.draw([column, row + 2], [column + 1, row + 2], [column + 2, row + 2]);
};

describe("signal per tile", () => {
  lifeSuite(mount, read, { wraps: false, repaints: false });

  describe("plane", () => {
    test("a glider that leaves the first view goes on: nothing comes back at the top left", () => {
      expect.assertions(2);
      using life = mounted(mount, read);
      glider(life, WIDTH - 3, HEIGHT - 3);
      life.click("Step ×10", 2);
      expect(life.stat("Population")).toBe("5");
      expect(squares.get(life.parent)!.every(([left, top]) => left >= 370 && top >= 90)).toBe(true);
    });
  });

  describe("patterns", () => {
    test("R-pentomino settles after 1103 generations: 116 cells", () => {
      expect.assertions(2);
      using life = mounted(mount, read, { width: 96, height: 56 });
      life.choose("R-pentomino");
      life.click("Step ×10", 110);
      life.click("Step", 3);
      expect(life.stat("Population")).toBe("116");
      life.click("Step ×10", 2);
      expect(life.stat("Population")).toBe("116");
    });
  });

  describe("view", () => {
    test("stays, and asks for no frame, while every live cell is in the first view", () => {
      expect.assertions(2);
      using life = mounted(mount, read);
      life.choose("Glider gun");
      life.click("Step ×10");
      expect(life.pending()).toBe(0);
      expect(life.stat("Zoom")).toBe("10 px a cell");
    });

    test("glides to a glider that has left it, over some frames, then asks for no more", () => {
      expect.assertions(4);
      using life = mounted(mount, read);
      glider(life, WIDTH - 3, HEIGHT - 3);
      // 16 generations: four cells down and right, so at WIDTH + 1, HEIGHT + 1
      life.click("Step", 16);
      expect(life.pending()).toBe(1);
      expect(settle(life)).toBeGreaterThan(3);
      // The whole glider, still 10 pixels a cell, well inside the canvas (400 by 120): the view
      // was centred on it at the step it left, and it has moved on a little since
      const filled = squares.get(life.parent)!;
      const left = Math.min(...filled.map((square) => square[0]));
      const top = Math.min(...filled.map((square) => square[1]));
      expect(filled.map(([x, y, side]) => [x - left, y - top, side])).toStrictEqual([
        [10, 0, 10],
        [20, 10, 10],
        [0, 20, 10],
        [10, 20, 10],
        [20, 20, 10],
      ]);
      expect([left > 150, left < 250, top > 30, top < 90]).toStrictEqual([true, true, true, true]);
    });

    test("zooms out to keep every live cell in sight", () => {
      expect.assertions(4);
      using life = mounted(mount, read);
      life.choose("Glider gun");
      life.click("Step ×10", 12);
      settle(life);
      const filled = squares.get(life.parent)!;
      expect(filled).toHaveLength(Number(life.stat("Population")));
      expect(filled.every(([left, top]) => left >= 0 && top >= 0 && left < 400 && top < 120)).toBe(
        true,
      );
      // A square is never under a pixel
      expect(filled.every(([, , side]) => side >= 1 && side < 10)).toBe(true);
      expect(life.stat("Zoom")).toMatch(/^\d(?:\.\d+)? px a cell$/u);
    });

    test("keeps the view it has while the population stays inside it", () => {
      expect.assertions(1);
      using life = mounted(mount, read);
      life.choose("Glider gun");
      life.click("Step ×10", 12);
      settle(life);
      const zoom = life.stat("Zoom");
      // The gun goes on, and its gliders have room
      life.click("Step", 8);
      expect([life.pending(), life.stat("Zoom")]).toStrictEqual([0, zoom]);
    });

    test("comes back to the first view when a pattern is loaded", () => {
      expect.assertions(2);
      using life = mounted(mount, read);
      life.choose("Glider gun");
      life.click("Step ×10", 12);
      settle(life);
      life.choose("Empty");
      settle(life);
      expect(life.stat("Zoom")).toBe("10 px a cell");
      life.draw([3, 4]);
      expect(squares.get(life.parent)).toStrictEqual([[30, 40, 10]]);
    });

    test("waits while a pointer is held on the board, and goes on at its release", () => {
      expect.assertions(2);
      using life = mounted(mount, read);
      glider(life, WIDTH - 3, HEIGHT - 3);
      life.pointer("pointerdown", [3, 4]);
      life.click("Step", 16);
      expect(life.pending()).toBe(0);
      life.pointer("pointerup", [3, 4], 0);
      expect(life.pending()).toBe(1);
    });

    test("zooms back in on what is left when the rest has gone, far out", () => {
      expect.assertions(5);
      using life = mounted(mount, read);
      glider(life, WIDTH - 3, HEIGHT - 3);
      life.click("Step", 16);
      settle(life);
      // A block beside the glider, off its way and outside the first view
      const filled = squares.get(life.parent)!;
      const column = Math.min(...filled.map((square) => square[0])) / 10 + 8;
      const row = Math.min(...filled.map((square) => square[1])) / 10;
      life.draw([column, row], [column + 1, row], [column + 1, row + 1], [column, row + 1]);
      // The glider goes: the view zooms out to keep both in sight
      life.click("Step ×10", 100);
      settle(life);
      expect(life.stat("Zoom")).toMatch(/^0\.\d+ px a cell$/u);
      // Under a pixel a cell, a square is still a pixel
      expect(filled.map((square) => square[2])).toStrictEqual([1, 1, 1, 1, 1, 1, 1, 1, 1]);
      // It reaches the plane's limit, 1024 cells out, and is removed
      life.click("Step ×10", 350);
      settle(life);
      expect(life.stat("Population")).toBe("4");
      expect(life.stat("Zoom")).toBe("10 px a cell");
      // In the middle of the canvas (400 by 120)
      expect(filled).toStrictEqual([
        [190, 50, 10],
        [200, 50, 10],
        [190, 60, 10],
        [200, 60, 10],
      ]);
    });

    test("a press finds its cell through the view shown", () => {
      expect.assertions(3);
      using life = mounted(mount, read);
      glider(life, WIDTH - 3, HEIGHT - 3);
      life.click("Step", 16);
      settle(life);
      // A press in the middle of the square painted for the glider's top cell kills that cell (the
      // pointer's cells are 10 pixels each, as the canvas's are here)
      const [[left, top]] = squares.get(life.parent)!;
      life.pointer("pointerdown", [left / 10, top / 10]);
      expect(life.stat("Population")).toBe("4");
      expect(squares.get(life.parent)).toContainEqual([left + 10, top + 10, 10]);
      expect(squares.get(life.parent)).not.toContainEqual([left, top, 10]);
    });
  });

  describe("stats", () => {
    test("show a dash for the work until the first update", () => {
      expect.assertions(1);
      using life = opened(mount, read);
      expect(["Tiles recalculated", "Time"].map((name) => life.stat(name))).toStrictEqual([
        "–",
        "–",
      ]);
    });

    test("count the tiles: a cell's own and the eight around it", () => {
      expect.assertions(2);
      using life = mounted(mount, read);
      expect(life.stat("Tiles")).toBe("0");
      life.draw([3, 4]);
      expect(life.stat("Tiles")).toBe("9");
    });

    test("count the tiles a step works out: none for a drawn cell, then those near a change", () => {
      expect.assertions(3);
      using life = mounted(mount, read);
      // A blinker in the first tile, and a block in the next: twelve tiles
      life.draw([5, 4], [5, 5], [5, 6]);
      life.draw([36, 5], [37, 5], [37, 6], [36, 6]);
      expect(life.stat("Tiles recalculated")).toBe("0");
      life.click("Step");
      expect(life.stat("Tiles recalculated")).toBe("12");
      // The blinker's tile changed: it and the eight around it, not the three beyond the block's
      life.click("Step");
      expect(life.stat("Tiles recalculated")).toBe("9");
    });
  });
});
