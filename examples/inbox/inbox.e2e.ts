// What only a browser shows of the inbox: where the focus goes when the button under it hides or
// its row goes, keys that type, send, and undo, and the undo window's end. The page's clock is
// paused: each test runs it past the fake server's answers and the undo window.
import { expect, type Page } from "@playwright/test";
import { gallery, pauseClock, test } from "../_shared/e2e.ts";

/** The fake server's answer time and the undo window, as main.ts sets them. */
const LATENCY = 600;
const UNDO = 5000;

const messages = (page: Page) => page.getByRole("main").getByRole("listitem");

/** Composes a message titled `subject` from the keyboard, To focused, and sends it with Enter. */
const send = async (page: Page, subject: string): Promise<void> => {
  await page.getByRole("button", { name: "Compose" }).click();
  await page.keyboard.type("grace@example.com");
  await page.keyboard.press("Tab");
  await page.keyboard.type(subject);
  await page.keyboard.press("Enter");
};

test.describe("inbox", () => {
  test.beforeEach(async ({ page }) => {
    await pauseClock(page);
    await page.goto(gallery("inbox/"));
    await page.clock.runFor(LATENCY);
    await expect(messages(page)).toHaveCount(3);
  });

  test("Compose focuses To, and Enter sends: the message shows first, Compose focused", async ({
    page,
  }) => {
    await send(page, "Minutes");
    await expect(messages(page).first()).toContainText("Minutes");
    await expect(page.getByRole("button", { name: "Compose" })).toBeFocused();
  });

  test("on a phone, an opened message takes the list's place, and Close gives it back", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await messages(page).first().getByRole("button").click();
    await page.clock.runFor(LATENCY);
    await expect(page.getByRole("article")).toBeInViewport();
    await expect(messages(page)).toHaveCount(0); // hidden: no role
    await page.getByRole("button", { name: "Close message" }).click();
    await expect(messages(page)).toHaveCount(3);
  });

  test("on a phone, Refresh with a message open says it is loading", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await messages(page).first().getByRole("button").click();
    await page.clock.runFor(LATENCY);
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await expect(page.getByText("Loading…")).toBeVisible();
  });

  test("a message typed key by key, sent, and opened shows as typed", async ({ page }) => {
    await page.getByRole("button", { name: "Compose" }).click();
    await page.keyboard.type("grace@example.com");
    await page.keyboard.press("Tab");
    await page.keyboard.type("Picnic");
    await page.keyboard.press("Tab");
    await page.keyboard.type("On a stick.");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Just in case.");
    await page.getByRole("button", { name: "Send" }).click();
    await page.clock.runFor(UNDO + LATENCY);
    await page.getByRole("button", { name: /^me\s?Picnic$/u }).click();
    await page.clock.runFor(LATENCY);
    await expect(page.locator(".pane .body")).toHaveText("On a stick.\nJust in case.");
  });

  test("an undone message never reaches the server: a later list lacks it", async ({ page }) => {
    await send(page, "Minutes");
    await page.getByRole("button", { name: "Undo Minutes" }).click();
    await page.clock.runFor(UNDO + LATENCY);
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await page.clock.runFor(LATENCY);
    // The fake's next list brings one new message: the list has landed
    await expect(messages(page)).toHaveCount(4);
    await expect(page.getByRole("list", { name: "Messages" })).not.toContainText("Minutes");
  });

  for (const how of ["Enter", "Space", "a click"]) {
    test(`Undo by ${how} hands the focus to the next row's message`, async ({ page }) => {
      await send(page, "Minutes");
      const undo = page.getByRole("button", { name: "Undo Minutes" });
      if (how === "a click") {
        await undo.click();
      } else {
        await undo.focus();
        await page.keyboard.press(how);
      }
      await expect(page.getByRole("button", { name: /Notes on the engine$/u })).toBeFocused();
      await expect(messages(page)).toHaveCount(3);
    });
  }

  test("the undo window ending under a focused Undo hands the focus to the row's message", async ({
    page,
  }) => {
    await send(page, "Minutes");
    await page.getByRole("button", { name: "Undo Minutes" }).focus();
    await page.clock.runFor(UNDO);
    await expect(page.getByRole("button", { name: /^me\s?Minutes$/u })).toBeFocused();
  });

  for (const key of ["Enter", "Space"]) {
    test(`Retry by ${key} hands the focus to the row's message`, async ({ page }) => {
      await page.getByRole("checkbox", { name: "Fail the next send" }).check();
      await send(page, "Minutes");
      await page.clock.runFor(UNDO + LATENCY);
      await page.getByRole("button", { name: "Retry Minutes" }).focus();
      await page.keyboard.press(key);
      await expect(page.getByRole("button", { name: /^me\s?Minutes$/u })).toBeFocused();
    });
  }

  test("Fail the next send fails one send: its Retry goes through", async ({ page }) => {
    await page.getByRole("checkbox", { name: "Fail the next send" }).check();
    await send(page, "Minutes");
    await page.clock.runFor(UNDO + LATENCY);
    await page.getByRole("button", { name: "Retry Minutes" }).click();
    await page.clock.runFor(LATENCY);
    await expect(messages(page).first()).toContainText("Sent");
  });

  test("Close of the reading pane hands the focus back to the message's row", async ({ page }) => {
    const lunch = page.getByRole("button", { name: /Lunch on Friday\?$/u });
    await lunch.click();
    await page.clock.runFor(LATENCY);
    await expect(page.getByText("There is a new place by the harbour. Noon?")).toBeVisible();
    await page.getByRole("button", { name: "Close message" }).focus();
    await page.keyboard.press("Enter");
    await expect(lunch).toBeFocused();
  });

  test("Sign in from the keyboard gives the focus to the page's heading", async ({ page }) => {
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.getByRole("button", { name: "Sign in" }).press("Enter");
    await expect(page.getByRole("heading", { name: "Inbox", level: 1 })).toBeFocused();
  });

  test("on a phone, Sign out with a message open says it waits for a send", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await send(page, "Minutes");
    await page.getByRole("button", { name: /Lunch on Friday\?$/u }).click();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByText("Signing out once every message is sent…")).toBeVisible();
  });

  test("Sign out waits for a send, says so, then gives the focus to Sign in", async ({ page }) => {
    await send(page, "Minutes");
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByText("Signing out once every message is sent…")).toBeVisible();
    await page.clock.runFor(UNDO + LATENCY);
    await expect(page.getByRole("button", { name: "Sign in" })).toBeFocused();
  });
});
