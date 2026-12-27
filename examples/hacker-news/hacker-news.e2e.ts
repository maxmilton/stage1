// What only a browser shows of the reader: routes in the history, and focus on a heading.
import { expect } from "@playwright/test";
import { gallery, test } from "../_shared/e2e.ts";

test.describe("reader", () => {
  test("Back returns from a story to the stories", async ({ page }) => {
    await page.goto(gallery("hacker-news/"));
    const heading = page.getByRole("main").getByRole("heading", { level: 1 });
    await page
      .getByRole("link", { name: /comments?$|^discuss$/u })
      .first()
      .click();
    await expect(heading).not.toHaveText("Top stories"); // the story's page showed
    await page.goBack();
    await expect(heading).toHaveText("Top stories");
  });

  // happy-dom focuses any element; a browser, only a focusable one
  test("a link to a story moves the focus to its heading", async ({ page }) => {
    await page.goto(gallery("hacker-news/"));
    await page
      .getByRole("link", { name: /comments?$|^discuss$/u })
      .first()
      .click();
    await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toBeFocused();
  });
});
