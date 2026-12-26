// What only a browser shows of the pixel editor: a real canvas, read back pixel by pixel, painted
// at a frame (the page's clock is paused, and runs a frame at a time); the pointer mapped to a
// pixel through CSS scaling and the device's pixel ratio; a mouse released off the canvas; a touch;
// real keys; and the focus on Undo as it becomes unavailable.
import { expect, type Page } from "@playwright/test";
import { gallery, test } from "../e2e.ts";

const SIZE = 32;
const WHITE = "fff1e8";
const BLACK = "000000";

/** The editor, its clock paused: frames run only with `frame`. */
const open = async (page: Page) => {
  await page.clock.install({ time: 0 });
  await page.clock.pauseAt(0);
  await page.goto(gallery("pixels/"));
  const canvas = page.getByRole("application", { name: "Image" });
  const box = (await canvas.boundingBox())!;
  return {
    canvas,
    /** The middle of the pixel at `column`, `row`, in the page's coordinates. */
    at: (column: number, row: number): [number, number] => [
      box.x + ((column + 0.5) * box.width) / SIZE,
      box.y + ((row + 0.5) * box.height) / SIZE,
    ],
    /** Past the canvas's right edge, level with `row`. */
    offRight: (row: number): [number, number] => [
      box.x + box.width + 40,
      box.y + ((row + 0.5) * box.height) / SIZE,
    ],
    /** Runs one frame of the paused clock. */
    frame: () => page.clock.runFor(16),
    /** The colours painted at the pixels in `row` from `from` to `to`, as hex. */
    row: (row: number, from: number, to: number) =>
      canvas.evaluate(
        (element, [top, left, right]) => {
          const { data } = (element as HTMLCanvasElement)
            .getContext("2d")!
            .getImageData(left, top, right - left + 1, 1);
          const colours = [];
          for (let index = 0; index < data.length; index += 4) {
            colours.push(
              [...data.subarray(index, index + 3)]
                .map((value) => value.toString(16).padStart(2, "0"))
                .join(""),
            );
          }
          return colours;
        },
        [row, from, to],
      ),
  };
};

test.describe("pixels", () => {
  test("a mouse drag paints the pixels it passes over, at the next frame", async ({ page }) => {
    const editor = await open(page);
    await page.mouse.move(...editor.at(2, 3));
    await page.mouse.down();
    await page.mouse.move(...editor.at(5, 3));
    await page.mouse.up();
    await editor.frame();
    expect(await editor.row(3, 1, 6)).toEqual([WHITE, BLACK, BLACK, BLACK, BLACK, WHITE]);
  });

  test("Escape during a line's drag takes its preview off the canvas", async ({ page }) => {
    const editor = await open(page);
    await page.getByRole("button", { name: "Line" }).click();
    await page.mouse.move(...editor.at(1, 1));
    await page.mouse.down();
    await page.mouse.move(...editor.at(4, 1));
    await editor.frame();
    expect(await editor.row(1, 1, 4)).toEqual([BLACK, BLACK, BLACK, BLACK]);
    await page.keyboard.press("Escape");
    await editor.frame();
    expect(await editor.row(1, 1, 4)).toEqual([WHITE, WHITE, WHITE, WHITE]);
  });

  test("a line released off the canvas is kept up to the canvas's edge", async ({ page }) => {
    const editor = await open(page);
    await page.getByRole("button", { name: "Line" }).click();
    await page.mouse.move(...editor.at(28, 6));
    await page.mouse.down();
    await page.mouse.move(...editor.offRight(6));
    await page.mouse.up();
    await editor.frame();
    expect(await editor.row(6, 27, 31)).toEqual([WHITE, BLACK, BLACK, BLACK, BLACK]);
    await expect(page.getByRole("button", { name: "Undo" })).toHaveAttribute(
      "aria-disabled",
      "false",
    );
  });

  test("held Space draws along the cursor's arrow-key moves", async ({ page }) => {
    const editor = await open(page);
    await editor.canvas.focus();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.down(" ");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.up(" ");
    await page.keyboard.press("ArrowRight");
    await editor.frame();
    expect(await editor.row(1, 0, 3)).toEqual([BLACK, BLACK, BLACK, WHITE]);
  });

  test("after a click on the canvas, the arrows show the cursor", async ({ page }) => {
    const editor = await open(page);
    await page.mouse.click(...editor.at(0, 0));
    await page.keyboard.press("ArrowRight");
    await expect(page.locator(".cursor")).toBeVisible();
  });

  // The state must not be drawn with outline, which is the focus ring's
  for (const [role, name] of [
    ["button", "Pencil"],
    ["radio", "Black"],
  ] as const) {
    test(`the ${role === "button" ? "pressed tool" : "checked colour"} shows the focus ring only while focused`, async ({
      page,
    }) => {
      await open(page);
      const control = page.getByRole(role, { name, exact: true });
      const outline = () => control.evaluate((element) => getComputedStyle(element).outlineStyle);
      const unfocused = await outline();
      await control.focus();
      expect([unfocused, await outline()]).toEqual(["none", "solid"]);
    });
  }

  test("Space and the arrows on the canvas do not scroll the page", async ({ page }) => {
    await page.setViewportSize({ width: 600, height: 300 });
    await page.goto(gallery("pixels/"));
    await page.getByRole("application", { name: "Image" }).focus();
    const before = await page.evaluate(() => window.scrollY);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press(" ");
    // A wait for what must not come: a key's scroll is animated
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => window.scrollY)).toBe(before);
  });

  for (const activate of ["Enter", "Space", "click"]) {
    test(`Undo of the only step by ${activate} keeps the focus on Undo`, async ({ page }) => {
      const editor = await open(page);
      await page.mouse.click(...editor.at(0, 0));
      const undo = page.getByRole("button", { name: "Undo" });
      await (activate === "click"
        ? undo.click()
        : undo.press(activate === "Space" ? " " : activate));
      await expect(undo).toHaveAttribute("aria-disabled", "true");
      // Two frames: only then does a browser move the focus off a button disabled under it
      await editor.frame();
      await editor.frame();
      await expect(undo).toBeFocused();
    });
  }

  test.describe("at a device pixel ratio of 2", () => {
    test.use({ deviceScaleFactor: 2 });

    test("a click paints the pixel under the pointer and no other", async ({ page }) => {
      const editor = await open(page);
      await page.mouse.click(...editor.at(17, 9));
      await editor.frame();
      expect(await editor.row(9, 16, 18)).toEqual([WHITE, BLACK, WHITE]);
    });
  });

  test.describe("on a touch screen", () => {
    test.use({ hasTouch: true });

    test("a tap paints the pixel under it", async ({ page }) => {
      const editor = await open(page);
      await page.touchscreen.tap(...editor.at(30, 20));
      await editor.frame();
      expect(await editor.row(20, 29, 31)).toEqual([WHITE, BLACK, WHITE]);
    });
  });
});
