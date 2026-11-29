import { expect, type Page, test } from "@playwright/test";
import { catalogue } from "../../examples/gallery/catalogue.ts";

const errorsByPage = new WeakMap<Page, string[]>();

test.beforeEach(({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    errors.push(error.message);
  });
  page.on("response", (response) => {
    const kind = response.request().resourceType();
    if ((kind === "script" || kind === "stylesheet") && response.status() >= 400) {
      errors.push(`${response.status()} ${response.url()}`);
    }
  });
  errorsByPage.set(page, errors);
});

test.afterEach(({ page }) => {
  expect(errorsByPage.get(page)).toEqual([]);
});

test("catalogue, deep links, navigation and build metadata", async ({ page }, info) => {
  await page.goto("./");
  const heading = page.getByRole("heading", { name: "Stage1 examples" });
  await expect(heading).toBeVisible();
  await expect(page.getByRole("main").locator("h3 a")).toHaveCount(catalogue.length);
  if (info.project.name === "production") {
    await expect(page.getByRole("contentinfo")).toContainText("Brotli quality 11");
    const sizes = await page.request.get("sizes.json");
    expect(sizes.ok()).toBe(true);
    const report: unknown = await sizes.json();
    expect(report).toHaveProperty("counter-ultralite.js", expect.any(Number));
    expect(report).toHaveProperty("islands.initialBrotli", expect.any(Number));
  }

  await page.getByRole("link", { name: catalogue[0].title, exact: true }).click();
  const navigation = page.getByRole("navigation", { name: "Stage1 examples" });
  await expect(navigation.getByRole("link", { name: /^Source for /u })).toHaveAttribute(
    "href",
    /\/tree\/[a-f0-9]{40}\/examples\/async-once$/u,
  );
  await expect(navigation.getByRole("link", { name: /^Previous:/u })).toHaveCount(0);
  await navigation.getByRole("link", { name: /^Next:/u }).click();
  await expect(page.getByRole("heading", { name: catalogue[1].title })).toBeVisible();
  await navigation.getByRole("link", { name: "All examples" }).click();
  await expect(heading).toBeVisible();
});

for (const tier of ["full", "lite", "ultralite"]) {
  test(`counter · ${tier}`, async ({ page }) => {
    await page.goto(`counter-${tier}/`);
    const count = page.locator("#count");
    const doubled = page.locator("#double");
    await page.getByRole("button", { name: "+1", exact: true }).click();
    await expect(count).toHaveText("1");
    await expect(doubled).toHaveText("2");
    const decrement = page.getByRole("button", { name: "−1", exact: true });
    await decrement.click();
    await decrement.click();
    await expect(doubled).toHaveText("-2");
    await page.getByRole("button", { name: "Reset" }).click();
    await expect(count).toHaveText("0");
    await expect(doubled).toHaveText("0");
  });

  test(`shopping cart · ${tier}`, async ({ page }) => {
    await page.goto(`cart-${tier}/`);
    const notebooks = page.getByRole("spinbutton", { name: /Notebook/u });
    const pens = page.getByRole("spinbutton", { name: /Pen/u });
    await notebooks.fill("2");
    await notebooks.press("Tab");
    await pens.fill("3");
    await pens.press("Tab");
    await expect(page.locator("#items")).toHaveText("5");
    await expect(page.locator("#total")).toHaveText("$31.50");
    await pens.fill("101");
    await pens.press("Tab");
    await expect(pens).toHaveValue("99");
    await page.getByRole("button", { name: "Remove Pen" }).click();
    await expect(pens).toHaveValue("0");
    await expect(page.locator("#lines li")).toHaveCount(1);
    await expect(page.locator("#total")).toHaveText("$24.00");
    await page.getByRole("button", { name: "Empty cart" }).click();
    await expect(notebooks).toHaveValue("0");
    await expect(pens).toHaveValue("0");
    await expect(page.locator("#items")).toHaveText("0");
    await expect(page.locator("#total")).toHaveText("$0.00");
  });
}

test("load once ignores a closed request and can mount again", async ({ page }) => {
  await page.goto("async-once/");
  await page.getByRole("button", { name: "Mount", exact: true }).click();
  await page.getByRole("button", { name: "Unmount", exact: true }).click();
  await expect(page.locator("#panel")).toBeEmpty();
  await page.getByRole("button", { name: "Mount", exact: true }).click();
  await expect(page.locator("#panel")).toHaveText("Ada Lovelace");
});

test("profile switcher and search use local data", async ({ page }) => {
  await page.goto("async-profile/");
  await page.locator("#user").selectOption("2");
  await expect(page.locator("#panel")).toHaveText("Grace Hopper");

  await page.goto("async-search/");
  const query = page.getByRole("textbox", { name: "Search" });
  await query.fill("apple");
  await expect(page.getByRole("listitem").filter({ hasText: "Pineapple" })).toBeVisible();
  await query.clear();
  await expect(page.getByRole("listitem")).toHaveCount(0);
});

test("dependent loads and debounced validation", async ({ page }) => {
  await page.goto("dependent-requests/");
  await expect(page.getByText("Analytical engines")).toBeVisible();
  await page.locator("#author").selectOption("grace");
  await expect(page.getByText("Compilers")).toBeVisible();

  await page.goto("debounced-validation/");
  await expect(page.getByText("Username taken")).toBeVisible();
  await page.getByRole("textbox", { name: "Username" }).fill("x");
  await expect(page.getByText("At least 3 characters")).toBeVisible();
});

test("optimistic add rolls back when the fixture rejects", async ({ page }) => {
  await page.goto("optimistic-todos/");
  await expect(page.getByText("Read the example")).toBeVisible();
  await page.getByRole("checkbox", { name: "Fail next save" }).check();
  await page.getByRole("textbox", { name: "Todo" }).fill("Temporary todo");
  await page.getByRole("button", { name: "Add" }).click();
  await expect(page.getByText("Temporary todo")).toBeVisible();
  await expect(page.getByText("Temporary todo")).toHaveCount(0);
  await expect(page.locator("#status")).toHaveText("Save failed");
});

test("pagination and selection update existing list views", async ({ page }) => {
  await page.goto("pagination/");
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.locator("#page")).toHaveText("Page 2 of 10");
  await expect(page.getByText("Product 6", { exact: true })).toBeVisible();

  await page.goto("list-selection/");
  await page.locator("#selected").selectOption("2");
  await page.getByRole("button", { name: "Reverse" }).click();
  await expect(page.locator("#items .on")).toHaveText("Beta");
  const filter = page.getByRole("button", { name: "Toggle middle row" });
  await filter.click();
  await expect(page.locator("#items .on")).toHaveCount(0);
  await filter.click();
  await expect(page.locator("#items .on")).toHaveText("Beta");
});

test("one-shot readiness and deterministic disposal", async ({ page }) => {
  await page.goto("one-shot-condition/");
  const ready = page.getByRole("button", { name: "Ready" });
  await ready.click();
  await expect(page.locator("#status")).toHaveText("Started 1 time(s)");
  await page.getByRole("button", { name: "Idle" }).click();
  await ready.click();
  await expect(page.locator("#status")).toHaveText("Started 1 time(s)");
  await page.getByRole("button", { name: "Reset" }).click();
  await ready.click();
  await expect(page.locator("#status")).toHaveText("Started 2 time(s)");

  await page.goto("disposable/");
  await page.getByRole("button", { name: "Run scoped operation" }).click();
  await expect(page.locator("#log")).toHaveText(
    /Acquired resource\s+Working\s+Released resource\s+Outside scope/u,
  );
});

test("TodoMVC edits, filters, persists and clears completed todos", async ({ page }) => {
  await page.goto("todo-mvc/");
  const input = page.getByRole("textbox", { name: "New todo" });
  await input.fill("Plan example");
  await page.getByRole("button", { name: "Add" }).click();
  const editor = page.getByRole("textbox", { name: "Edit todo" });
  await editor.fill("Publish example");
  await editor.press("Enter");
  await page.getByRole("checkbox", { name: "Completed" }).check();
  await page.getByRole("link", { name: "Active" }).click();
  await expect(editor).toHaveCount(0);
  await page.getByRole("link", { name: "Completed" }).click();
  await expect(editor).toHaveValue("Publish example");
  await page.reload();
  await expect(editor).toHaveValue("Publish example");
  await page.getByRole("button", { name: "Clear completed" }).click();
  await expect(editor).toHaveCount(0);
});

test("Tic-Tac-Toe winner and alternate history", async ({ page }) => {
  await page.goto("tic-tac-toe/");
  for (const square of [1, 4, 2, 5, 3]) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each move changes the next turn
    await page.getByRole("button", { name: `Square ${square}: empty` }).click();
  }
  await expect(page.locator("#status")).toHaveText("X wins");
  await expect(page.getByRole("button", { name: "Square 6: empty" })).toBeDisabled();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator("#status")).toHaveText("X to move");
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(page.locator("#status")).toHaveText("X wins");
  await page.getByRole("button", { name: "Undo" }).click();
  await page.getByRole("button", { name: "Square 6: empty" }).click();
  await expect(page.getByRole("button", { name: "Redo" })).toBeDisabled();
});

test("Hacker News paginates feeds and cancels comments when the route changes", async ({
  page,
}) => {
  await page.goto("hacker-news/#item/2");
  await expect(page.getByRole("heading", { name: "The Zig language reference" })).toBeVisible();
  await expect(page.locator("#loading")).toHaveText("Loading comments…");
  await page.getByRole("link", { name: "grace", exact: true }).click();
  await expect(page.getByText("Works on compilers and developer tools.")).toBeVisible();
  await expect(page.locator("#view").getByRole("listitem")).toHaveCount(0);
  await page.goBack();
  await expect(page.locator("#view").getByRole("listitem")).toHaveCount(2);
  await page.getByRole("link", { name: "New", exact: true }).click();
  await page.getByRole("link", { name: "Next page" }).click();
  await expect(page).toHaveURL(/#new\/2$/u);
  await page.getByRole("link", { name: "1 comment", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "A field guide to modern web performance" }),
  ).toBeVisible();
  await page.goto("hacker-news/#item/999");
  await expect(page.locator("#loading")).toHaveText("Story not found");
});

test("mutable object and typed array recipes update their views", async ({ page }) => {
  await page.goto("mutable-data/");
  await page.getByRole("button", { name: "Add an item" }).click();
  await expect(page.locator("#quantity")).toHaveText("1");
  await page.getByRole("button", { name: "Remove an item" }).click();
  await expect(page.locator("#quantity")).toHaveText("0");
  await page.getByRole("slider", { name: "Fill count" }).press("End");
  await expect(page.locator("#buffer")).toHaveText("1 1 1 1 1 1 1 1 1 1 1 1");
  await page.getByRole("button", { name: "Append row" }).click();
  await expect(page.locator("#rows li")).toHaveText("Sample 1");
  await page.getByRole("checkbox", { name: "Include priority tag" }).check();
  await expect(page.locator("#tags")).toHaveText("priority");
  await page.getByRole("button", { name: "Update A" }).click();
  await expect(page.locator("#map-a")).toHaveText("A: 1");
  await expect(page.locator("#map-b")).toHaveText("B: 0");
});

test("particle simulation updates the count while paused", async ({ page }) => {
  await page.goto("particles/");
  await expect(page.locator("#stats")).toHaveText("512 particles");
  await page.getByRole("button", { name: "Pause" }).click();
  await page.getByRole("slider", { name: "Particles" }).press("Home");
  await expect(page.locator("#stats")).toHaveText("64 particles");
  await page.getByRole("button", { name: "Resume" }).click();
  await expect(page.locator("canvas")).toBeVisible();
});

test("order rolls back rejected lines and can discard only the gift", async ({ page }) => {
  await page.goto("transaction-order/");
  const submit = page.getByRole("button", { name: "Apply order" });
  const notebooks = page.getByRole("spinbutton", { name: /Notebooks/u });
  await notebooks.fill("10");
  await submit.click();
  await expect(page.locator("#committed")).toHaveText("1 notebooks, 2 pens · $18.00");
  await expect(page.locator("#feedback")).toContainText("exceeds the $60 limit");
  await notebooks.fill("4");
  await page.getByRole("checkbox", { name: /gift box/u }).check();
  await submit.click();
  await expect(page.locator("#committed")).toHaveText("4 notebooks, 2 pens · $54.00");
  await expect(page.locator("#feedback")).toContainText("Gift box skipped");
});

test("storefront loads its stock island only after opening the details", async ({ page }) => {
  const scripts: string[] = [];
  page.on("request", (request) => {
    if (request.resourceType() === "script") scripts.push(request.url());
  });
  await page.goto("islands/");
  const input = page.getByRole("spinbutton", { name: "Notebooks" });
  await expect(input).toBeVisible();
  await input.fill("3");
  await expect(page.getByText("Cart total: $39")).toBeVisible();
  const initial = scripts.length;
  await page.getByText("Check stock", { exact: true }).click();
  await page.getByRole("button", { name: "Refresh stock" }).click();
  await expect(page.getByText("Current stock: 5 notebooks and 12 pens.")).toBeVisible();
  expect(scripts.length).toBeGreaterThan(initial);
  await page.getByText("Check stock", { exact: true }).click();
  await expect(page.locator("#stock output")).toBeEmpty();
  await page.getByText("Check stock", { exact: true }).click();
  await expect(page.getByText("Current stock: 5 notebooks and 12 pens.")).toBeVisible();
});

test("storefront catalogue and stock snapshot work with scripts disabled", async ({
  browser,
  baseURL,
}) => {
  if (!baseURL) throw new Error("The gallery test needs a base URL");
  const page = await browser.newPage({ javaScriptEnabled: false, baseURL });
  try {
    await page.goto("islands/");
    await expect(page.getByText("Notebook · $12")).toBeVisible();
    await page.getByText("Check stock", { exact: true }).click();
    await expect(page.getByText("Stock snapshot: 7 notebooks and 12 pens.")).toBeVisible();
  } finally {
    await page.close();
  }
});

test("dialog inherits context across the portal and disposes on close", async ({ page }) => {
  await page.goto("scoped-dialog/");
  const open = page.getByRole("button", { name: "Open dialog" });
  await open.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toHaveText(/Slate/u);
  await dialog.getByRole("button", { name: "Switch dialog theme" }).click();
  await expect(dialog).toHaveText(/Amber/u);
  await expect(dialog.locator("#nested-theme")).toHaveText("Indigo");
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(page.locator("#portal")).toBeEmpty();
  await expect(page.locator("#lifetime")).toHaveText("Dialog scope disposed");
  await open.click();
  await expect(dialog).toHaveText(/Amber/u);
  await page.keyboard.press("Escape");
  await expect(page.locator("#portal")).toBeEmpty();
});

test("dashboard holds one feed until the last panel closes", async ({ page }) => {
  await page.goto("live-dashboard/");
  const left = page.getByRole("button", { name: "Toggle price panel" });
  const right = page.getByRole("button", { name: "Toggle change panel" });
  const feed = page.locator("#feed");
  await left.click();
  await right.click();
  await expect(page.locator("#panels section")).toHaveCount(2);
  await expect(feed).toHaveText("Feed running · 1 connection(s) opened");
  await left.click();
  await expect(feed).toHaveText("Feed running · 1 connection(s) opened");
  await right.click();
  await expect(feed).toHaveText("Feed stopped · 1 connection(s) opened");
  await right.click();
  await expect(feed).toHaveText("Feed running · 2 connection(s) opened");
});

test("standalone compiles and clones a template through native modules", async ({ page }) => {
  await page.goto("standalone-templates/");
  await expect(page.getByText("Card 1")).toBeVisible();
  await page.getByRole("button", { name: "Add card" }).click();
  const second = page.getByRole("listitem").filter({ hasText: "Card 2" });
  await expect(second).toBeVisible();
  await second.getByRole("button", { name: "Remove" }).click();
  await expect(second).toHaveCount(0);
});

for (const [app, label] of [
  ["react-counter", "React"],
  ["preact-counter", "Preact"],
  ["web-components", "Component"],
]) {
  test(`${label} reconnects to the current Stage1 snapshot`, async ({ page }) => {
    await page.goto(`${app}/`);
    await page.getByRole("button", { name: `${label} count: 0` }).click();
    const counter = page.getByRole("button", { name: `${label} count: 1` });
    await expect(counter).toBeVisible();
    await page.getByRole("button", { name: /^(?:Unmount|Disconnect)$/u }).click();
    await expect(counter).toHaveCount(0);
    await page.getByRole("button", { name: /^(?:Mount|Connect)$/u }).click();
    await expect(counter).toBeVisible();
  });
}

test("Preact and RxJS adapters publish updates and detach cleanly", async ({ page }) => {
  await page.goto("signal-adapters/");
  await page.getByRole("button", { name: "+1 through Preact" }).click();
  await expect(page.locator("#stage")).toHaveText("1");
  await expect(page.locator("#preact")).toHaveText("1");
  await expect(page.locator("#rxjs")).toHaveText("1");
  await page.getByRole("button", { name: "Disconnect adapters" }).click();
  await page.getByRole("button", { name: "+1 in Stage1" }).click();
  await expect(page.locator("#stage")).toHaveText("2");
  await expect(page.locator("#preact")).toHaveText("1");
  await expect(page.locator("#rxjs")).toHaveText("1");
  await page.getByRole("button", { name: "Connect adapters" }).click();
  await expect(page.locator("#preact")).toHaveText("2");
  await expect(page.locator("#rxjs")).toHaveText("2");
  await page.getByLabel("Write through").selectOption("angular");
  await page.getByRole("button", { name: "+1 through selected API" }).click();
  await expect(page.locator("#stage")).toHaveText("3");
});

test("full readiness tracks two dependencies and respects cancellation", async ({ page }) => {
  await page.goto("full-readiness/");
  const account = page.getByRole("checkbox", { name: "Account ready" });
  const settings = page.getByRole("checkbox", { name: "Settings loaded" });
  await account.check();
  await expect(page.locator("#status")).toHaveText("Waiting for dependencies");
  await page.getByRole("button", { name: "Cancel gate" }).click();
  await settings.check();
  await expect(page.locator("#status")).toHaveText("Gate cancelled");
  await page.getByRole("button", { name: "Arm gate" }).click();
  await expect(page.locator("#status")).toHaveText("Started 1 time(s)");
  await account.uncheck();
  await account.check();
  await expect(page.locator("#status")).toHaveText("Started 1 time(s)");
});

test("bundled standalone and build-time macro both bind their refs", async ({ page }) => {
  await page.goto("standalone-bundled/");
  await page.getByRole("button", { name: "Add runtime card" }).click();
  await expect(page.getByText("Runtime card 1")).toBeVisible();
  await page.getByRole("button", { name: "Reveal message" }).click();
  await expect(
    page.getByText("The macro compiled ref paths before the browser loaded."),
  ).toBeVisible();
});
