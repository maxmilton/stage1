// The gallery as a host serves it: under a path prefix, from the built files.
import { expect, type Locator, type Page } from "@playwright/test";
import { gallery, test } from "./e2e.ts";

const TITLES = [
  "Counter, full",
  "Cart, full",
  "Typeahead",
  "Counter, semilite",
  "Counter, lite",
  "Counter, ultralite",
  "Cart, lite",
  "Tic-tac-toe",
  "TodoMVC",
  "Dialog",
  "Inbox",
  "Sign-up",
  "Inventory",
  "Market",
  "Logs",
  "Storefront",
  "Cells",
  "Pixels",
  "Signal per cell",
  "Signal per tile",
  "Signal per board",
  "Hacker News reader",
  "Seats",
  "Issues",
  "Standalone",
  "API shapes",
];

// What each example's script makes, so it shows the script ran
const RAN: Record<string, (app: Pick<Page, "getByRole">) => Locator> = {
  "counter-full": (app) => app.getByRole("status"),
  "counter-semilite": (app) => app.getByRole("status"),
  "counter-lite": (app) => app.getByRole("status"),
  "counter-ultralite": (app) => app.getByRole("status"),
  "cart-full": (app) => app.getByRole("button", { name: "Add Green tea" }),
  "cart-lite": (app) => app.getByRole("button", { name: "Add Green tea" }),
  "tic-tac-toe": (app) => app.getByRole("group", { name: "Board" }),
  todomvc: (app) => app.getByRole("textbox", { name: "New todo" }),
  typeahead: (app) => app.getByRole("combobox", { name: "Add a product" }),
  dialog: (app) => app.getByRole("button", { name: "Edit Maya Chen" }),
  inbox: (app) => app.getByRole("button", { name: /^Grace Hopper\s?Lunch on Friday\?$/u }),
  "sign-up": (app) => app.getByRole("textbox", { name: "Username" }),
  inventory: (app) => app.getByRole("textbox", { name: "Code" }),
  market: (app) => app.getByRole("heading", { name: "Market watch" }),
  logs: (app) => app.getByRole("region", { name: "Log lines" }),
  storefront: (app) => app.getByRole("button", { name: "Add to cart: Green tea" }),
  cells: (app) => app.getByRole("gridcell", { name: "57.4" }),
  pixels: (app) => app.getByRole("application", { name: "Image" }),
  "life-cells": (app) => app.getByRole("img", { name: "Board" }),
  "life-bits": (app) => app.getByRole("img", { name: "Board" }),
  "life-unbounded": (app) => app.getByRole("img", { name: "Board" }),
  "hacker-news": (app) => app.getByRole("main").getByRole("heading", { level: 1 }),
  seats: (app) => app.getByRole("grid", { name: "Seats" }),
  issues: (app) => app.getByRole("group", { name: "Labels" }),
  standalone: (app) => app.getByRole("button", { name: "Star Opening" }),
  "api-shapes": (app) => app.getByRole("button", { name: "Start all" }),
};

/** The links every example's page holds, to the others and to its source. */
const links = (page: Page): Locator => page.getByRole("navigation", { name: "Examples" });

test.describe("gallery", () => {
  test("lists every example with its size", async ({ page }) => {
    await page.goto(gallery());
    const list = page.getByRole("main");
    await expect(list.getByRole("link")).toHaveCount(TITLES.length);
    for (const title of TITLES) {
      // oxlint-disable-next-line no-await-in-loop -- in order, on one page
      await expect(list.getByRole("link", { name: title, exact: true })).toBeVisible();
    }
    await expect(list.getByText(/^\d\.\d kB of JavaScript$/u)).toHaveCount(TITLES.length);
  });

  test("every entry of the index shows its example", async ({ page }) => {
    await page.goto(gallery());
    const entries = page.getByRole("main").getByRole("listitem");
    const pictures = entries.locator("img");
    await expect(pictures).toHaveCount(await entries.count());
    const missing = await pictures.evaluateAll(async (images) => {
      const answers = await Promise.all(
        images.map((each) => fetch((each as HTMLImageElement).src)),
      );
      return answers.filter(({ ok }) => !ok).map(({ url }) => url);
    });
    expect(missing).toEqual([]);
  });

  test("the index opens the example itself", async ({ page }) => {
    await page.goto(gallery());
    await page.getByRole("link", { name: "Seats" }).click();
    await expect(RAN["seats"](page)).toBeVisible();
  });

  test("Back leaves an example for the index", async ({ page }) => {
    await page.goto(gallery());
    await page.getByRole("link", { name: "Seats" }).click();
    await expect(RAN["seats"](page)).toBeVisible();
    await page.goBack();
    await expect(page).toHaveTitle("stage1 examples");
  });

  test("one click goes from an example to any other", async ({ page }) => {
    await page.goto(gallery("counter-full/"));
    await links(page).getByRole("link", { name: "Issues", exact: true }).click();
    await expect(RAN["issues"](page)).toBeVisible();
  });

  test("on a phone, the menu lists the examples", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto(gallery("counter-full/"));
    await links(page).getByRole("button", { name: "Menu" }).click();
    await links(page).getByRole("link", { name: "Issues", exact: true }).click();
    await expect(RAN["issues"](page)).toBeVisible();
  });

  test("next walks the catalogue in its order", async ({ page }) => {
    await page.goto(gallery("counter-full/"));
    const titles = [];
    // oxlint-disable no-await-in-loop -- each step follows the link the step before showed
    for (;;) {
      titles.push(await links(page).locator('[aria-current="page"]').getAttribute("title"));
      const next = links(page).getByRole("link", { name: /^Next: /u });
      if ((await next.count()) === 0) break;
      await next.click();
    }
    // oxlint-enable no-await-in-loop
    expect(titles).toEqual(TITLES);
  });

  test("an example links to its source", async ({ page }) => {
    await page.goto(gallery("seats/"));
    await expect(links(page).getByRole("link", { name: "Source" })).toHaveAttribute(
      "href",
      /^https:\/\/github\.com\/maxmilton\/stage1\/tree\/\w+\/examples\/seats$/u,
    );
  });

  test("an example's notes open with its lesson, and link the file to read first", async ({
    page,
  }) => {
    await page.goto(gallery("typeahead/"));
    const lesson = page
      .getByRole("complementary", { name: "Notes" })
      .getByRole("paragraph")
      .first();
    await expect(lesson).toContainText(
      "one request per pause, cancelled when the query changes: an effect and its cleanup",
    );
    await expect(lesson.getByRole("link", { name: "Read searches.ts" })).toHaveAttribute(
      "href",
      /\/examples\/typeahead\/searches\.ts$/u,
    );
  });

  test("the list stays where it is from one example to the next", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 600 });
    await page.goto(gallery("market/"));
    const logs = links(page).getByRole("link", { name: "Logs", exact: true });
    // From wherever the list opened, 40 px on
    await logs.evaluate((link) => (link.closest("#list")!.scrollTop += 40));
    const before = await logs.boundingBox();
    await logs.click();
    await expect(page).toHaveURL(/\/logs\/$/u);
    expect(await logs.boundingBox()).toEqual(before);
  });

  for (const [screen, width] of [
    ["a wide screen", 1280],
    ["a phone", 375],
  ] as const) {
    test(`on ${screen}, the list opens with the example in view`, async ({ page }) => {
      await page.setViewportSize({ width, height: 667 });
      await page.goto(gallery("api-shapes/"));
      if (width < 1024) await links(page).getByRole("button", { name: "Menu" }).click();
      await expect(links(page).locator('[aria-current="page"]')).toBeInViewport({ ratio: 1 });
    });
  }

  test("the notes sit beside the example on a wide screen, and under it on a phone", async ({
    page,
  }) => {
    await page.goto(gallery("typeahead/"));
    const app = page.getByRole("main");
    const notes = page.getByRole("complementary", { name: "Notes" });
    await page.setViewportSize({ width: 1280, height: 800 });
    const [wide, beside] = [(await app.boundingBox())!, (await notes.boundingBox())!];
    expect(beside.x).toBeGreaterThanOrEqual(wide.x + wide.width);
    await page.setViewportSize({ width: 375, height: 667 });
    const [narrow, under] = [(await app.boundingBox())!, (await notes.boundingBox())!];
    expect(under.y).toBeGreaterThanOrEqual(narrow.y + narrow.height);
  });

  test("Tab reaches the example before the links", async ({ page }) => {
    await page.goto(gallery("sign-up/"));
    await page.keyboard.press("Tab");
    await expect(RAN["sign-up"](page)).toBeFocused();
  });

  test("the index follows dark mode", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(gallery());
    // The page's background is the canvas, which only the root element's color-scheme darkens
    await expect(page.locator("html")).toHaveCSS("color-scheme", "light dark");
  });

  test("no example scrolls sideways at a phone's width", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    const wide = [];
    // oxlint-disable no-await-in-loop -- one page visits each
    for (const [name, made] of Object.entries(RAN)) {
      await page.goto(gallery(`${name}/`));
      await expect(made(page)).toBeVisible();
      const { scrollWidth, clientWidth } = await page.evaluate(() => {
        const { documentElement } = document;
        return {
          scrollWidth: documentElement.scrollWidth,
          clientWidth: documentElement.clientWidth,
        };
      });
      if (scrollWidth > clientWidth) wide.push(`${name}: ${scrollWidth}`);
    }
    // oxlint-enable no-await-in-loop
    expect(wide).toEqual([]);
  });

  // In Chromium alone (playwright.config.ts): Firefox emulates no coarse pointer
  test.describe("under a finger", () => {
    test.use({ hasTouch: true, viewport: { width: 375, height: 667 } });

    /** The buttons and fields that show under 40 pixels high. */
    const small = (page: Page): Promise<string[]> =>
      page
        .locator(":is(button, select, textarea, input:not([type=checkbox], [type=radio])):visible")
        .evaluateAll((controls) =>
          controls
            .filter((control) => control.getBoundingClientRect().height < 40)
            .map((control) => control.outerHTML),
        );

    test("every button and field is at least 40 pixels high", async ({ page }) => {
      const found = [];
      // oxlint-disable no-await-in-loop -- one page visits each
      for (const [name, made] of Object.entries(RAN)) {
        await page.goto(gallery(`${name}/`));
        await expect(made(page)).toBeVisible();
        const controls = await small(page);
        found.push(...controls.map((html) => `${name}: ${html}`));
      }
      // oxlint-enable no-await-in-loop
      expect(found).toEqual([]);
    });

    test("a comment's button is at least 40 pixels high", async ({ page }) => {
      await page.goto(gallery("hacker-news/"));
      await page
        .getByRole("link", { name: /comments?$/u })
        .first()
        .click();
      await expect(page.getByRole("button", { name: /s comment$/u }).first()).toBeVisible();
      expect(await small(page)).toEqual([]);
    });

    test("the Retry of a failed load is at least 40 pixels high", async ({ page }) => {
      await page.goto(gallery("issues/"));
      await expect(page.getByRole("checkbox", { name: "Bug" })).toBeVisible();
      await page.getByRole("checkbox", { name: "Fail the next request" }).check();
      // Every picker out of the page and back: the lists' next first holder loads them again
      await page.evaluate(async () => {
        const pickers = [...document.querySelectorAll("repo-picker")];
        const parent = pickers[0].parentElement!;
        for (const each of pickers) each.remove();
        await Promise.resolve(); // after the releases
        parent.append(...pickers);
      });
      await expect(page.getByRole("button", { name: "Retry" }).first()).toBeVisible();
      expect(await small(page)).toEqual([]);
    });
  });

  for (const [name, made] of Object.entries(RAN)) {
    test(`runs ${name}`, async ({ page }) => {
      await page.goto(gallery(`${name}/`));
      await expect(made(page)).toBeVisible();
    });
  }
});
