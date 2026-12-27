// The twins' behaviour (life.suite.ts), and what is this one's own: the step, word by word,
// against a plain loop; and many generations a frame, painted once.
// happy-dom's canvas has no 2D context: each game's canvas gets a fake whose putImageData copies
// the image into the picture the tests read.
import { describe, expect, spyOn, test } from "bun:test";
import { dispose } from "stage1";
import {
  HEIGHT,
  lifeSuite,
  type Mount,
  mounted,
  placed,
  type Read,
  WIDTH,
} from "../_shared/life.suite.ts";
import { Bits } from "./bits.ts";
import { Life } from "./life.ts";

interface Canvas {
  /** A number per pixel, as the canvas shows it. */
  readonly shown: Uint32Array;
  /** How many times putImageData was called. */
  puts: number;
}
const canvases = new WeakMap<Element, Canvas>();

const mount: Mount = (parent, options) => {
  const { width, height } = options;
  const canvas: Canvas = { shown: new Uint32Array(width * height), puts: 0 };
  canvases.set(parent, canvas);
  const context: Partial<CanvasRenderingContext2D> = {
    createImageData: () => new window.ImageData(width, height),
    putImageData(image: { data: Uint8ClampedArray }) {
      canvas.puts++;
      canvas.shown.set(new Uint32Array(image.data.buffer));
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
const read: Read = (parent) =>
  Array.from(canvases.get(parent)!.shown, (pixel) => (pixel === 0 ? "." : "#")).join("");

/** The generation after `cells` (a 1 or a 0 each, the edges wrap), by the rules as written. */
const reference = (cells: Uint8Array, width: number, height: number): Uint8Array =>
  cells.map((on, index) => {
    const column = index % width;
    const row = (index - column) / width;
    let around = -on;
    for (const down of [height - 1, 0, 1]) {
      for (const across of [width - 1, 0, 1]) {
        around += cells[((row + down) % height) * width + ((column + across) % width)];
      }
    }
    return Number(around === 3 || (on === 1 && around === 2));
  });

describe("signal per board", () => {
  lifeSuite(mount, read, { opens: "Random" });

  describe("step", () => {
    // Under a word, a word with its spare cells in the next, and rows of several words
    test.each([
      [1, 1],
      [3, 3],
      [30, 5],
      [31, 4],
      [32, 4],
      [33, 4],
      [62, 3],
      [64, 3],
      [70, 9],
    ])("a %d by %d board follows the rules for 12 generations", (width, height) => {
      expect.assertions(24);
      let seed = width * 7919 + height;
      let cells: Uint8Array = Uint8Array.from({ length: width * height }, () => {
        seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
        return Number(seed < 2_147_483_648 * 0.4);
      });
      const bits = new Bits(width, height);
      bits.load(cells);
      for (let generation = 0; generation < 12; generation++) {
        cells = reference(cells, width, height);
        bits.step();
        expect(Array.from(cells, (_, index) => Number(bits.has(index)))).toStrictEqual([...cells]);
        expect(bits.population).toBe(cells.reduce((sum, cell) => sum + cell, 0));
      }
    });
  });

  describe("cells recalculated", () => {
    test("none for a drawn cell", () => {
      expect.assertions(1);
      using life = mounted(mount, read);
      life.draw([3, 4]);
      expect(life.stat("Cells recalculated")).toBe("0");
    });

    test("every cell at each step", () => {
      expect.assertions(1);
      using life = mounted(mount, read);
      life.draw([5, 5], [6, 5], [7, 5]);
      life.click("Step", 2);
      expect(life.stat("Cells recalculated")).toBe(String(WIDTH * HEIGHT));
    });

    test("every cell ten times for Step ×10", () => {
      expect.assertions(1);
      using life = mounted(mount, read);
      life.click("Step ×10");
      expect(life.stat("Cells recalculated")).toBe(String(10 * WIDTH * HEIGHT));
    });
  });

  describe("generations a frame", () => {
    const choose = (parent: Element, value: string): void => {
      parent.querySelectorAll("select")[1].value = value;
    };

    test("offers 1, 10, and 100, and starts at 1", () => {
      expect.assertions(2);
      using life = mounted(mount, read);
      const [, select] = life.parent.querySelectorAll("select");
      expect(Array.from(select.options, (option) => option.value)).toStrictEqual([
        "1",
        "10",
        "100",
      ]);
      expect(select.value).toBe("1");
    });

    test("a frame takes as many steps as chosen, and paints once", () => {
      expect.assertions(3);
      using life = mounted(mount, read);
      life.draw([2, 1], [3, 2]);
      life.draw([1, 3], [2, 3], [3, 3]);
      const canvas = canvases.get(life.parent)!;
      const before = canvas.puts;
      choose(life.parent, "10");
      life.click("Play");
      life.frame();
      expect(life.stat("Generation")).toBe("10");
      expect(canvas.puts - before).toBe(1);
      // A glider after 8 generations is two cells down and right; after 2 more, its third shape
      expect(life.rows()).toStrictEqual(placed(["..#", "#.#", ".##"], 3, 4));
    });

    test("a choice made while it plays holds from the next frame", () => {
      expect.assertions(1);
      using life = mounted(mount, read);
      life.click("Play");
      life.frame();
      choose(life.parent, "100");
      life.frame();
      expect(life.stat("Generation")).toBe("101");
    });
  });

  describe("paint", () => {
    test("a step that changes nothing puts nothing on the canvas", () => {
      expect.assertions(1);
      using life = mounted(mount, read);
      life.draw([5, 5], [6, 5], [6, 6], [5, 6]);
      const canvas = canvases.get(life.parent)!;
      const before = canvas.puts;
      life.click("Step");
      expect(canvas.puts).toBe(before);
    });

    test("cells in a row's last word, and past its first, show where they are", () => {
      expect.assertions(1);
      using life = mounted(mount, read);
      life.draw([0, 0]);
      life.draw([30, 1]);
      life.draw([31, 2]);
      life.draw([39, 11]);
      const row = (column: number): string => `${".".repeat(column)}#`.padEnd(WIDTH, ".");
      const rows = placed([], 0, 0);
      rows[0] = row(0);
      rows[1] = row(30);
      rows[2] = row(31);
      rows[11] = row(39);
      expect(life.rows()).toStrictEqual(rows);
    });
  });
});
