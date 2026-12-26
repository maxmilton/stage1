// What only a browser shows of the sign-up form: :user-invalid, the focus it gives the first invalid
// field, keys that type and submit, a password filled as a password manager fills it, and a field
// refilled after Back. The page's clock is paused: each test runs it past the pause and the fake
// server's answers. Fields are typed key by key.
import { expect, type Locator, type Page } from "@playwright/test";
import { gallery, test } from "../e2e.ts";

/** The pause before a check and the fake server's answer time, as check.ts and main.ts set them. */
const PAUSE = 400;
const LATENCY = 600;
/** The border of a field that shows itself invalid: the theme's --bad, in light. */
const RED = "rgb(220, 38, 38)";

const field = (page: Page, label: string): Locator =>
  page.getByRole("textbox", { name: label, exact: true });

/** Clicks the field labelled `label` and types `text` key by key. */
const type = async (page: Page, label: string, text: string): Promise<void> => {
  await field(page, label).click();
  await page.keyboard.type(text);
};

/** Fills the form as valid with the name `name`, and lets its check land. */
const fill = async (page: Page, name = "maxi"): Promise<void> => {
  await type(page, "Username", name);
  await type(page, "Email", "maxi@example.com");
  await type(page, "Password", "secret12");
  await type(page, "Confirm password", "secret12");
  await page.clock.runFor(PAUSE + LATENCY);
};

test.describe("sign-up", () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.install({ time: 0 });
    await page.clock.pauseAt(0);
    await page.goto(gallery("sign-up/"));
  });

  test("a field shows itself invalid only once it is left", async ({ page }) => {
    await type(page, "Username", "ab");
    await expect(field(page, "Username")).not.toHaveCSS("border-top-color", RED);
    await page.keyboard.press("Tab");
    await expect(field(page, "Username")).toHaveCSS("border-top-color", RED);
  });

  test("Sign up on an empty form focuses the first field", async ({ page }) => {
    await page.getByRole("button", { name: "Sign up" }).click();
    await expect(field(page, "Username")).toBeFocused();
  });

  test("Sign up on an empty form shows the fields never left invalid", async ({ page }) => {
    // Characterization: a submit marks every field :user-invalid, novalidate or not (the form's
    // reportValidity alone marks only the fields edited)
    await page.getByRole("button", { name: "Sign up" }).click();
    await expect(field(page, "Confirm password")).toHaveCSS("border-top-color", RED);
  });

  test("Sign up focuses the first field that breaks an HTML rule", async ({ page }) => {
    await type(page, "Password", "short");
    await type(page, "Username", "maxi");
    await type(page, "Email", "maxi@example.com");
    await page.clock.runFor(PAUSE + LATENCY);
    await page.keyboard.press("Enter");
    await expect(field(page, "Password")).toBeFocused();
  });

  test("a password filled too short, as a password manager fills it, is refused", async ({
    page,
  }) => {
    await type(page, "Username", "maxi");
    await type(page, "Email", "maxi@example.com");
    // Browsers apply minlength to typed edits only: this fill would pass it
    await page.evaluate(() => {
      for (const input of document.querySelectorAll<HTMLInputElement>("[type=password]")) {
        input.value = "short";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });
    await page.clock.runFor(PAUSE + LATENCY);
    await page.keyboard.press("Enter");
    await expect(field(page, "Password")).toBeFocused();
    await expect(page.getByText("Signing up…")).toHaveCount(0);
  });

  test("a confirmation the password changed under shows itself invalid", async ({ page }) => {
    await type(page, "Password", "secret12");
    await type(page, "Confirm password", "secret12");
    await type(page, "Password", "3");
    await expect(field(page, "Confirm password")).toHaveCSS("border-top-color", RED);
  });

  test("a taken name typed key by key is told once typing pauses", async ({ page }) => {
    await type(page, "Username", "max");
    await page.clock.runFor(PAUSE + LATENCY);
    await expect(field(page, "Username")).toHaveAccessibleDescription(/This name is taken\.$/u);
  });

  test("a name left while it is being checked does not show itself invalid", async ({ page }) => {
    await type(page, "Username", "maxi");
    await page.keyboard.press("Tab");
    await expect(field(page, "Email")).toBeFocused();
    await expect(field(page, "Username")).not.toHaveCSS("border-top-color", RED);
  });

  test("Sign up while the name is being checked focuses it and signs nothing up", async ({
    page,
  }) => {
    await type(page, "Email", "maxi@example.com");
    await type(page, "Password", "secret12");
    await type(page, "Confirm password", "secret12");
    await type(page, "Username", "maxi");
    await page.getByRole("button", { name: "Sign up" }).click();
    await expect(field(page, "Username")).toBeFocused();
    await expect(page.getByText("Signing up…")).toHaveCount(0);
  });

  for (const how of ["Enter", "Space", "a click"]) {
    test(`Sign up by ${how} signs up, and the welcome takes the focus`, async ({ page }) => {
      await fill(page);
      const button = page.getByRole("button", { name: "Sign up" });
      if (how === "a click") {
        await button.click();
      } else if (how === "Space") {
        await button.focus();
        await page.keyboard.press("Space");
      } else {
        await page.keyboard.press("Enter");
      }
      await page.clock.runFor(LATENCY);
      await expect(page.getByRole("heading", { name: "Welcome, maxi!" })).toBeFocused();
    });
  }

  test("a name taken since its check: the refusal shows on the field, focused", async ({
    page,
  }) => {
    await fill(page, "neo");
    await page.keyboard.press("Enter");
    await page.clock.runFor(LATENCY);
    await expect(field(page, "Username")).toBeFocused();
    await expect(field(page, "Username")).toHaveAccessibleDescription(/This name is taken\.$/u);
  });

  test("Fail the next request fails the check, which blocks nothing", async ({ page }) => {
    await page.getByRole("checkbox", { name: "Fail the next request" }).check();
    await fill(page);
    await expect(field(page, "Username")).toHaveAccessibleDescription(/Could not check/u);
    await page.keyboard.press("Enter");
    await page.clock.runFor(LATENCY);
    await expect(page.getByRole("heading", { name: "Welcome, maxi!" })).toBeFocused();
  });

  test("the page logs each request: a name typed over is aborted, the next one answered", async ({
    page,
  }) => {
    const requests = page.getByRole("region", { name: "Fake server" }).getByRole("listitem");
    await type(page, "Username", "max");
    await page.clock.runFor(PAUSE);
    await expect(requests).toHaveText(["check max …"]);
    await page.keyboard.type("i");
    await page.clock.runFor(PAUSE + LATENCY);
    await expect(requests).toHaveText(["check maxi ok", "check max aborted"]);
  });

  test("the page logs a failed request, and the sign-up after it", async ({ page }) => {
    const requests = page.getByRole("region", { name: "Fake server" }).getByRole("listitem");
    await page.getByRole("checkbox", { name: "Fail the next request" }).check();
    await fill(page);
    await page.keyboard.press("Enter");
    await page.clock.runFor(LATENCY);
    await expect(requests).toHaveText(["sign up maxi ok", "check maxi failed"]);
  });

  test("Sign up checks a name filled with no input event over a taken one", async ({ page }) => {
    await fill(page, "max");
    // As a password manager may fill it
    await field(page, "Username").evaluate((input: HTMLInputElement) => {
      input.value = "maxi";
    });
    await page.keyboard.press("Enter");
    await expect(field(page, "Username")).toBeFocused();
    await page.clock.runFor(PAUSE + LATENCY);
    await expect(field(page, "Username")).toHaveAccessibleDescription(/This name is free\.$/u);
  });

  test("after Back, a name the browser refilled is checked", async ({ page }) => {
    // A browser refills fields before pageshow: from then on, what the page shows is settled
    await page.addInitScript(() => {
      window.addEventListener("pageshow", () => {
        document.documentElement.dataset["shown"] = "";
      });
    });
    await page.goto(gallery("sign-up/"));
    await type(page, "Username", "max");
    await page.goto(gallery());
    await page.goBack();
    await expect(page.locator("html[data-shown]")).toBeAttached();
    await page.clock.runFor(PAUSE + LATENCY);
    // Characterization: Chromium refills it (Firefox leaves script-made fields empty): either way,
    // in step
    const refilled = await field(page, "Username").inputValue();
    await expect(field(page, "Username")).toHaveAccessibleDescription(
      refilled === "" ? /underscores$/u : /This name is taken\.$/u,
    );
  });
});
