// What only a browser shows of the schedule: the page as sent, without JavaScript, and the stars
// in localStorage across a reload and across tabs.
import { expect } from "@playwright/test";
import { gallery, test } from "../_shared/e2e.ts";

const app = gallery("standalone/");

test.describe("schedule", () => {
  test.describe("without JavaScript", () => {
    test.use({ javaScriptEnabled: false });

    test("the page gets the examples' stylesheet, served beside it", async ({ page }) => {
      await page.goto(app);
      await expect(page.getByRole("main")).toHaveCSS("display", "grid");
    });

    test("shows every talk at its time in UTC", async ({ page }) => {
      await page.goto(app);
      await expect(page.locator("time")).toHaveText([
        "08:30",
        "09:00",
        "09:00",
        "10:15",
        "10:15",
        "11:30",
        "13:30",
        "13:30",
        "15:00",
        "16:15",
      ]);
    });

    test("shows no button that would need a script", async ({ page }) => {
      await page.goto(app);
      await expect(page.getByRole("button")).toHaveCount(0);
    });
  });

  test("a star survives a reload", async ({ page }) => {
    await page.goto(app);
    await page.getByRole("button", { name: "Star Opening" }).click();
    await page.reload();
    await expect(page.getByRole("link", { name: /Opening$/u })).toBeVisible();
  });

  test("a star in one tab shows in another", async ({ context, page }) => {
    await page.goto(app);
    const other = await context.newPage();
    await other.goto(app);
    await page.getByRole("button", { name: "Star Opening" }).click();
    await expect(other.getByRole("link", { name: /Opening$/u })).toBeVisible();
  });

  test("a star in one tab takes no focus from My day in another", async ({ context, page }) => {
    await page.goto(app);
    await page.getByRole("button", { name: "Star Opening" }).click();
    const remove = page.getByRole("button", { name: "Remove Opening" });
    await remove.focus();
    const other = await context.newPage();
    await other.goto(app);
    await other.getByRole("button", { name: "Star Closing panel" }).click();
    await expect(page.getByRole("link", { name: /Closing panel$/u })).toBeVisible();
    await expect(remove).toBeFocused();
  });
});
