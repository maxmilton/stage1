// What only a browser shows of tic-tac-toe: the focus on buttons that stop taking input. A browser
// moves the focus off a button that becomes disabled (happy-dom keeps it there), so a square that
// takes no move is aria-disabled instead, and stays in the tab order.
import { expect, type Page } from "@playwright/test";
import { gallery, test } from "../_shared/e2e.ts";

/** Plays a game X wins on the top row, from the keyboard. */
const playToWin = async (page: Page) => {
  await page.goto(gallery("tic-tac-toe/"));
  const square = (name: string) => page.getByRole("button", { name, exact: true });
  await square("Top left").press("Space");
  await square("Center").press("Space");
  await square("Top middle").press("Space");
  await square("Bottom left").press("Space");
  await square("Top right").press("Enter");
  await expect(page.getByRole("status")).toHaveText("X wins");
  return square;
};

/** Waits for a rendering update: only then does a browser move the focus off a disabled button. */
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

test.describe("tic-tac-toe", () => {
  test("a square played from the keyboard keeps the focus, the winning one too", async ({
    page,
  }) => {
    const square = await playToWin(page);
    await rendered(page);
    await expect(square("Top right, X")).toBeFocused();
  });

  test("after a win, Tab walks all nine squares in order", async ({ page }) => {
    const square = await playToWin(page);
    await square("Top left, X").focus();
    const walked = [];
    /* oxlint-disable no-await-in-loop -- each Tab waits for the one before */
    for (let step = 0; step < 9; step++) {
      walked.push(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")));
      await page.keyboard.press("Tab");
    }
    /* oxlint-enable no-await-in-loop */
    expect(walked).toStrictEqual([
      "Top left, X",
      "Top middle, X",
      "Top right, X",
      "Middle left",
      "Center, O",
      "Middle right",
      "Bottom left, O",
      "Bottom middle",
      "Bottom right",
    ]);
  });

  test("a move chosen from the keyboard keeps the focus", async ({ page }) => {
    await playToWin(page);
    const chosen = page.getByRole("button", { name: "X, top left" });
    await chosen.press("Enter");
    await rendered(page);
    await expect(chosen).toBeFocused();
  });
});
