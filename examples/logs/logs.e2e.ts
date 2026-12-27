// What only a browser shows of the log: a box that really scrolls (its end where the paint puts it,
// keys and the wheel moving it), the focus a click or Tab gives, and the checkboxes after Back. The
// page's clock is paused: each test runs it to bring lines and frames. That clock's frames are not
// the browser's, which dispatches scroll events before its frame callbacks: a test waits for a
// scroll to end before it runs the clock, unless the page handles the key itself (End).
import { expect, type Locator, type Page } from "@playwright/test";
import { gallery, pauseClock, test } from "../_shared/e2e.ts";

/** The time between the fake's sends, as fake.ts sets it. */
const TICK = 100;

/** The log, two seconds of lines in. */
const opened = async (page: Page) => {
  await pauseClock(page);
  await page.goto(gallery("logs/"));
  await page.clock.runFor(20 * TICK);
  return {
    log: page.getByRole("region", { name: "Log lines" }),
    more: page.getByRole("button", { name: /new lines?$/u }),
  };
};

/**
 * Does `action`, then waits for the scroll of `log` it starts to end, or with `until` "scroll",
 * to begin (Firefox sends no scrollend after a wheel).
 */
const scrolled = async (
  log: Locator,
  action: () => Promise<void>,
  until: "scroll" | "scrollend" = "scrollend",
): Promise<void> => {
  await log.evaluate((box, type) => {
    delete box.dataset["scrolled"];
    box.addEventListener(
      type,
      () => {
        box.dataset["scrolled"] = "";
      },
      { once: true },
    );
  }, until);
  await action();
  await expect(log).toHaveAttribute("data-scrolled");
};

/** Whether `log` is scrolled to its end, as the browser clamps it. */
const atEnd = (log: Locator): Promise<boolean> =>
  log.evaluate((box) => box.scrollTop + box.clientHeight >= box.scrollHeight - 1);

/** Expects `log` to end within a row of the 120 pixels kept under it (and its borders). */
const expectFilled = (log: Locator, height: number): Promise<void> =>
  expect(async () => {
    const box = (await log.boundingBox())!;
    const left = height - 120 - box.y - box.height;
    expect(left).toBeGreaterThan(-3);
    expect(left).toBeLessThan(20);
  }).toPass({ timeout: 5000 });

test.describe("logs", () => {
  test("the log follows the tail to the end of its box", async ({ page }) => {
    const { log, more } = await opened(page);
    await page.clock.runFor(10 * TICK);
    expect(await atEnd(log)).toBe(true);
    await expect(more).toBeHidden();
  });

  test("the log fills the window", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const { log } = await opened(page);
    await expectFilled(log, 720);
  });

  test("the log fills the window once that is resized", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const { log } = await opened(page);
    await expectFilled(log, 720); // settled: only the resize changes it from here
    await page.setViewportSize({ width: 1280, height: 1000 });
    await expectFilled(log, 1000);
  });

  test("on a phone, the new lines button is clear of the gallery's bar", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    const { log, more } = await opened(page);
    await log.focus();
    await scrolled(log, () => page.keyboard.press("PageUp"));
    await page.clock.runFor(TICK);
    const button = (await more.boundingBox())!;
    const bar = (await page.getByRole("navigation", { name: "Examples" }).boundingBox())!;
    expect(button.y + button.height).toBeLessThanOrEqual(bar.y);
  });

  test("a burst of 5,000 lines comes in 500 batches and takes one paint", async ({ page }) => {
    await opened(page);
    const numbers = page.getByRole("region", { name: "Fake service" }).getByRole("definition");
    const read = async (): Promise<number[]> => {
      const shown = await numbers.allTextContents();
      return shown.map((count) => Number(count.replaceAll(",", "")));
    };
    // Between two sends, the last one painted: the burst is all that comes
    await page.clock.runFor(TICK / 2);
    const [batches, paints] = await read();
    await page.getByRole("button", { name: "Burst of 5,000 lines" }).click();
    await page.clock.runFor(TICK / 4);
    expect(await read()).toEqual([batches + 500, paints + 1]);
  });

  test("a click on a line gives the focus to the log, not the line", async ({ page }) => {
    const { log } = await opened(page);
    await log.locator(".lines > div").first().click();
    await expect(log).toBeFocused();
  });

  test("Tab leaves the log for the next control: no line takes the focus", async ({ page }) => {
    const { log } = await opened(page);
    await log.focus();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Read logs.ts" })).toBeFocused();
  });

  test("Page Up in the log stops following: a button counts the new lines", async ({ page }) => {
    const { log, more } = await opened(page);
    await log.focus();
    await scrolled(log, () => page.keyboard.press("PageUp"));
    await page.clock.runFor(5 * TICK);
    await expect(more).toHaveAccessibleName(/^[1-9][\d,]* new lines?$/u);
  });

  test("the wheel up stops following", async ({ page }) => {
    const { log, more } = await opened(page);
    await log.hover();
    await scrolled(log, () => page.mouse.wheel(0, -200), "scroll");
    await page.clock.runFor(5 * TICK);
    await expect(more).toBeVisible();
  });

  test("End in the log follows again while lines arrive", async ({ page }) => {
    const { log, more } = await opened(page);
    await log.focus();
    await scrolled(log, () => page.keyboard.press("PageUp"));
    await page.clock.runFor(TICK);
    await expect(more).toBeVisible();
    // No wait for a scroll to end: lines arrive while a native one would still run
    await page.keyboard.press("End");
    await page.clock.runFor(5 * TICK);
    await expect(more).toBeHidden();
    expect(await atEnd(log)).toBe(true);
  });

  for (const how of ["Enter", "Space", "a click"]) {
    test(`the new lines button by ${how} follows again, the focus on the log`, async ({ page }) => {
      const { log, more } = await opened(page);
      await log.focus();
      await scrolled(log, () => page.keyboard.press("Home"));
      await page.clock.runFor(TICK);
      if (how === "a click") {
        await more.click();
      } else {
        await more.focus();
        await page.keyboard.press(how);
      }
      await page.clock.runFor(5 * TICK);
      await expect(log).toBeFocused();
      await expect(more).toBeHidden();
      expect(await atEnd(log)).toBe(true);
    });
  }

  test("after Back from another page, the checkboxes show what the log does", async ({ page }) => {
    // A browser restores checks before pageshow: from then on, what the page shows is settled
    await page.addInitScript(() => {
      window.addEventListener("pageshow", () => {
        document.documentElement.dataset["shown"] = "";
      });
    });
    await opened(page);
    await page.getByRole("checkbox", { name: "Debug" }).uncheck();
    await page.getByRole("checkbox", { name: "Live" }).uncheck();
    await page.goto(gallery());
    await page.goBack();
    await expect(page.locator("html[data-shown]")).toBeAttached();
    await expect(page.getByRole("checkbox", { name: "Debug" })).toBeChecked();
    await expect(page.getByRole("checkbox", { name: "Live" })).toBeChecked();
  });
});
