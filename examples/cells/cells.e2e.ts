// What only a browser shows of the sheet: real keys into the editor and the late blur a hidden
// editor gets, a press on another cell ending an edit, the focus through wheel scrolls that take
// the rows away, a selected cell kept whole in view past the sticky headers, and reduced motion.
import { expect, type Page } from "@playwright/test";
import { gallery, test } from "../_shared/e2e.ts";

const grid = (page: Page) => page.getByRole("grid", { name: "Sheet" });
/** The cell at `name`, while its row is in view. */
const cell = (page: Page, name: string) => page.locator(`[role=gridcell][id="${name}"]`);

/** Waits for a rendering update: a browser blurs a field it hid then. */
const rendered = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            resolve();
          });
        });
      }),
  );

/** Waits for the grid to be scrolled to its top: Firefox animates a wheel's scroll. */
const scrolledBack = (page: Page) =>
  expect.poll(() => page.locator(".viewport").evaluate(({ scrollTop }) => scrollTop)).toBe(0);

/** Presses `key` `times` times, each after the one before. */
const press = async (page: Page, key: string, times: number) => {
  // oxlint-disable-next-line no-await-in-loop -- each key moves on from where the one before left it
  for (let step = 0; step < times; step++) await page.keyboard.press(key);
};

/** Whether the cell at `name` shows whole: inside the viewport's scrollbars, clear of its headers. */
const wholeInView = (page: Page, name: string) =>
  page.evaluate((id) => {
    const viewport = document.querySelector(".viewport")!;
    const outer = viewport.getBoundingClientRect();
    const box = document.getElementById(id)!.getBoundingClientRect();
    const head = document.querySelector("[role=columnheader]")!.getBoundingClientRect();
    const side = document.getElementById(id)!.parentElement!.firstElementChild!;
    // A pixel of slack for fractional layout
    return (
      box.top >= head.bottom - 1
      && box.left >= side.getBoundingClientRect().right - 1
      && box.bottom <= outer.top + viewport.clientTop + viewport.clientHeight + 1
      && box.right <= outer.left + viewport.clientLeft + viewport.clientWidth + 1
    );
  }, name);

test.describe("cells", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(gallery("cells/"));
  });

  test("the editor opens over the selected cell", async ({ page }) => {
    await page.goto(gallery("cells/"));
    const under = cell(page, "C4");
    await under.dblclick();
    const over = await page.getByRole("textbox", { name: "Edit C4" }).boundingBox();
    expect(over).toStrictEqual(await under.boundingBox());
  });

  test("Tab reaches the grid, and the next Tab leaves the sheet", async ({ page }) => {
    await page.keyboard.press("Tab");
    await expect(grid(page)).toBeFocused();
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.closest(".cells") === null)).toBe(
      true,
    );
  });

  test("keys typed on a cell edit it once each, and Enter writes it", async ({ page }) => {
    await cell(page, "E2").click();
    await page.keyboard.type("=b2*10");
    await expect(page.getByRole("textbox", { name: "Edit E2" })).toHaveValue("=b2*10");
    await page.keyboard.press("Enter");
    await expect(cell(page, "E2")).toHaveText("45");
  });

  test("after Escape, the blur of the hidden editor writes nothing", async ({ page }) => {
    await cell(page, "B2").click();
    await page.keyboard.press("Enter");
    await page.keyboard.press("End");
    await page.keyboard.type("9");
    await page.keyboard.press("Escape");
    await rendered(page);
    await expect(cell(page, "B2")).toHaveText("4.5");
    await expect(cell(page, "D2")).toHaveText("9");
  });

  test("after Escape, the grid has the focus", async ({ page }) => {
    await cell(page, "B2").click();
    await page.keyboard.type("9");
    await page.keyboard.press("Escape");
    await rendered(page);
    await expect(grid(page)).toBeFocused();
  });

  test("a press on another cell writes the edit and selects that cell", async ({ page }) => {
    await cell(page, "C2").click();
    await page.keyboard.type("3");
    await cell(page, "C3").click();
    await expect(cell(page, "D2")).toHaveText("13.5");
    await expect(grid(page)).toHaveAttribute("aria-activedescendant", "C3");
  });

  test("the grid keeps the focus while the selected row scrolls out and back", async ({ page }) => {
    await cell(page, "A3").click();
    await page.mouse.wheel(0, 2000);
    await expect(cell(page, "A3")).toHaveCount(0);
    await page.mouse.wheel(0, -2000);
    await scrolledBack(page);
    await expect(cell(page, "A3")).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowDown");
    await expect(grid(page)).toHaveAttribute("aria-activedescendant", "A4");
  });

  test("the editor keeps the focus and its text while its row scrolls out and back", async ({
    page,
  }) => {
    await cell(page, "C2").click();
    await page.keyboard.type("1");
    await page.mouse.wheel(0, 2000);
    await expect(cell(page, "C2")).toHaveCount(0);
    await page.mouse.wheel(0, -2000);
    await scrolledBack(page);
    await page.keyboard.type("0");
    await page.keyboard.press("Enter");
    await expect(cell(page, "D2")).toHaveText("45");
  });

  test("the arrow keys bring the selected cell whole into view at the bottom right", async ({
    page,
  }) => {
    await cell(page, "A1").click();
    await press(page, "ArrowDown", 30);
    await press(page, "ArrowRight", 20);
    expect(await wholeInView(page, "U31")).toBe(true);
  });

  test("the arrow keys bring the selected cell whole into view under the headers", async ({
    page,
  }) => {
    await cell(page, "A1").click();
    await press(page, "ArrowDown", 30);
    await press(page, "ArrowRight", 20);
    await press(page, "ArrowUp", 20);
    await press(page, "ArrowLeft", 15);
    expect(await wholeInView(page, "F11")).toBe(true);
  });

  test("an edit marks each cell whose value changed, once", async ({ page }) => {
    // A new cell first: each row then paints it too, and must not paint its other cells again
    await cell(page, "E6").click();
    await page.keyboard.type("=D6");
    await page.keyboard.press("Enter");
    await cell(page, "C2").click();
    await page.keyboard.type("5");
    await page.keyboard.press("Enter");
    expect(await cell(page, "D6").evaluate((element) => element.getAnimations().length)).toBe(1);
  });

  test("an edit marks nothing when motion is reduced", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await cell(page, "C2").click();
    await page.keyboard.type("5");
    await page.keyboard.press("Enter");
    expect(await cell(page, "D6").evaluate((element) => element.getAnimations().length)).toBe(0);
  });
});
