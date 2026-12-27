// What only a browser shows of the market: the chart in a real window of its own.
import { expect, type Page } from "@playwright/test";
import { gallery, test } from "../_shared/e2e.ts";

/** The market, with its chart moved to a window: both pages. */
const popOut = async (page: Page): Promise<Page> => {
  await page.goto(gallery("market/"));
  const opened = page.waitForEvent("popup");
  await page.getByRole("radio", { name: "In a window" }).check();
  return opened;
};

test.describe("market", () => {
  test("In a window draws the chart in a window of its own", async ({ page }) => {
    const chart = await popOut(page);
    await expect(chart.getByRole("img")).toBeVisible();
  });

  test("the chart's window has the page's look", async ({ page }) => {
    const chart = await popOut(page);
    const colour = (each: Page) =>
      each.locator("html").evaluate((html) => getComputedStyle(html).backgroundColor);
    expect(await colour(chart)).toBe(await colour(page));
  });

  test("In a window takes the chart off the page", async ({ page }) => {
    await popOut(page);
    await expect(page.getByRole("img")).toHaveCount(0);
  });

  test("closing the chart's window brings the chart back to the page", async ({ page }) => {
    const chart = await popOut(page);
    await chart.close();
    await expect(page.getByRole("img")).toBeVisible();
  });

  test("leaving the page closes the chart's window", async ({ page }) => {
    const chart = await popOut(page);
    const closed = chart.waitForEvent("close");
    await page.goto(gallery());
    await closed;
  });
});
