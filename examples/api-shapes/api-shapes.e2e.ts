// What only a browser shows of the page: the built bundle's six shapes counting on animation frames
// (main.ts's ticker; happy-dom runs no frames under fake timers), and buttons pressed from the
// keyboard. The page's clock is paused: each test runs it forward, frames included.
import { expect } from "@playwright/test";
import { gallery, test } from "../e2e.ts";

/** One second, counted at frames: the last frame may come up to 1/60 s before it. */
const ONE_SECOND = /^0:0(?:0\.9[89]|1\.00)$/u;

test.describe("api shapes", () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.install({ time: 0 });
    await page.clock.pauseAt(0);
    await page.goto(gallery("api-shapes/"));
  });

  test("Start all counts in all six shapes at each frame", async ({ page }) => {
    await page.getByRole("button", { name: "Start all" }).click();
    await page.clock.runFor(1000);
    await expect(page.getByRole("timer")).toHaveText(Array.from({ length: 6 }, () => ONE_SECOND));
  });

  test("Stop all keeps the time shown", async ({ page }) => {
    await page.getByRole("button", { name: "Start all" }).click();
    await page.clock.runFor(1000);
    await page.getByRole("button", { name: "Stop all" }).click();
    const shown = await page.getByRole("timer").allTextContents();
    await page.clock.runFor(1000);
    await expect(page.getByRole("timer")).toHaveText(shown);
  });

  test("a frame after a gap adds the whole gap", async ({ page }) => {
    const panel = page.getByRole("region", { name: "stage1" });
    await panel.getByRole("button", { name: "Start" }).click();
    // No frame for five seconds, as for a hidden page: fastForward fires the next frame once
    await page.clock.fastForward(5000);
    await page.clock.runFor(100);
    await expect(panel.getByRole("timer")).toHaveText(/^0:05\.\d\d$/u);
  });

  test("Space starts and keeps the focus on Stop, Enter laps, and a click resets", async ({
    page,
  }) => {
    const panel = page.getByRole("region", { name: "Property" });
    await panel.getByRole("button", { name: "Start" }).press("Space");
    await expect(panel.getByRole("button", { name: "Stop" })).toBeFocused();
    await page.clock.runFor(1000);
    await panel.getByRole("button", { name: "Lap" }).press("Enter");
    await expect(panel.getByRole("listitem")).toHaveText([/^Lap 1 0:0(?:0\.9[89]|1\.00)$/u]);
    await panel.getByRole("button", { name: "Reset" }).click();
    await expect(panel.getByRole("timer")).toHaveText("0:00.00");
    await expect(panel.getByRole("listitem")).toHaveCount(0);
  });
});
