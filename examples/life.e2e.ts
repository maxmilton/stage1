// What only a browser shows of the Game of Life examples: the pointer mapped to a cell through the
// board's laid-out box (a grid of divs, or a canvas scaled to fit); a mouse released off the board,
// whose release the board still hears (pointer capture); and real frames, run one at a time on
// the page's paused clock. A canvas is read back at the middle of each cell.
import { expect, type Page } from "@playwright/test";
import { gallery, test } from "./e2e.ts";

// Tall enough for the whole board and the space under it: the mouse acts only inside the viewport
test.use({ viewport: { width: 1280, height: 1200 } });

// Each game's board in cells (life-unbounded's first view), and its canvas's pixels to a cell
for (const [name, WIDTH, HEIGHT, PIXELS] of [
  ["life-cells", 96, 56, 0],
  ["life-bits", 960, 540, 1],
  ["life-unbounded", 96, 56, 10],
] as const) {
  test.describe(name, () => {
    /** The game, its clock paused: frames run only with `frame`. */
    const open = async (page: Page) => {
      await page.clock.install({ time: 0 });
      await page.clock.pauseAt(0);
      await page.goto(gallery(`${name}/`));
      await page.getByRole("combobox", { name: "Pattern" }).selectOption("Empty");
      const board = page.getByRole("img", { name: "Board" });
      const box = (await board.boundingBox())!;
      return {
        /**
         * The middle of the cell at `column`, `row`, in the page's coordinates. In whole pixels,
         * all that Firefox reports: a cell little more than one wide holds one, maybe not the
         * middle's.
         */
        at: (column: number, row: number): [number, number] => {
          const across = box.width / WIDTH;
          const down = box.height / HEIGHT;
          return [
            Math.max(
              Math.ceil(box.x + column * across),
              Math.floor(box.x + (column + 0.5) * across),
            ),
            Math.max(Math.ceil(box.y + row * down), Math.floor(box.y + (row + 0.5) * down)),
          ];
        },
        /** Below the board, level with `column`. */
        below: (column: number): [number, number] => [
          box.x + ((column + 0.5) * box.width) / WIDTH,
          box.y + box.height + 40,
        ],
        /** The columns of the live cells in `row`. */
        live: (row: number) =>
          board.evaluate(
            (element, [top, width, pixels]) => {
              const found = [];
              if (element instanceof HTMLCanvasElement) {
                const middle = Math.floor(pixels / 2);
                const { data } = element
                  .getContext("2d")!
                  .getImageData(0, top * pixels + middle, width * pixels, 1);
                for (let column = 0; column < width; column++) {
                  if (data[(column * pixels + middle) * 4 + 3] > 0) found.push(column);
                }
              } else {
                for (let column = 0; column < width; column++) {
                  if (element.children[top * width + column].className === "on") {
                    found.push(column);
                  }
                }
              }
              return found;
            },
            [row, WIDTH, PIXELS],
          ),
        stat: (term: string) =>
          page
            .getByRole("term")
            .filter({ hasText: term })
            .locator("xpath=following-sibling::dd[1]")
            .textContent(),
        /** Runs one frame of the paused clock. */
        frame: () => page.clock.runFor(16),
      };
    };

    test("a mouse drag brings to life the cells it passes over", async ({ page }) => {
      const game = await open(page);
      await page.mouse.move(...game.at(10, 20));
      await page.mouse.down();
      await page.mouse.move(...game.at(20, 20), { steps: 10 });
      await page.mouse.up();
      expect(await game.live(20)).toStrictEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
    });

    test("a drag released off the board ends there: one pressed off it draws nothing", async ({
      page,
    }) => {
      const game = await open(page);
      await page.mouse.move(...game.at(30, 54));
      await page.mouse.down();
      await page.mouse.move(...game.below(30));
      await page.mouse.up();
      await page.mouse.move(...game.below(40));
      await page.mouse.down();
      await page.mouse.move(...game.at(40, 50), { steps: 4 });
      await page.mouse.up();
      expect(await game.stat("Population")).toBe("1");
    });

    test("Play takes a step at each frame until Pause", async ({ page }) => {
      const game = await open(page);
      await page.getByRole("combobox", { name: "Pattern" }).selectOption("Glider gun");
      await page.getByRole("button", { name: "Play" }).click();
      await game.frame();
      await game.frame();
      await game.frame();
      await page.getByRole("button", { name: "Pause" }).click();
      await game.frame();
      expect(await game.stat("Generation")).toBe("3");
    });
  });
}
