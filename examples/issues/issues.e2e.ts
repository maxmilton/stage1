// What only a browser shows of the pickers: ElementInternals (the form's data, a reset, Back's
// restore, a required pick's refusal, a disabled fieldset), moveBefore, and the keyboard in a shadow
// tree. The page's clock is paused: each test runs it past the fake server's answers. The title is
// typed key by key.
import { expect, type Locator, type Page } from "@playwright/test";
import { gallery, pauseClock, small, test } from "../_shared/e2e.ts";

/** The fake server's answer time, as main.ts sets it. */
const LATENCY = 500;

const box = (page: Page, name: string): Locator =>
  page.getByRole("checkbox", { name, exact: true });
const create = (page: Page): Locator => page.getByRole("button", { name: "Create issue" });
/** What the form says of the last create. */
const said = (page: Page): Locator => page.locator("output");
/** Each picker's value, as its property gives it. */
const values = (page: Page): Promise<string[][]> =>
  page.evaluate(() =>
    Array.from(document.querySelectorAll("repo-picker"), (picker) => [
      ...(picker as HTMLElement & { value: string[] }).value,
    ]),
  );

/** Clicks the title field and types `text` key by key. */
const typeTitle = async (page: Page, text: string): Promise<void> => {
  await page.getByRole("textbox", { name: "Title" }).click();
  await page.keyboard.type(text);
};

/** Loads the lists again, and fails that load: each picker offers Retry. */
const failLoad = async (page: Page): Promise<void> => {
  await page.getByRole("checkbox", { name: "Fail the next request" }).check();
  // Every picker out of the page and back: the lists' next first holder loads them again
  await page.evaluate(async () => {
    const pickers = [...document.querySelectorAll("repo-picker")];
    const parent = pickers[0].parentElement!;
    for (const each of pickers) each.remove();
    await Promise.resolve(); // after the releases
    parent.append(...pickers);
  });
  await page.clock.runFor(LATENCY);
};

test.describe("issues", () => {
  test.beforeEach(async ({ page }) => {
    await pauseClock(page);
    await page.goto(gallery("issues/"));
    await page.clock.runFor(LATENCY);
  });

  test("the page logs each request: one load for both pickers, then the issue", async ({
    page,
  }) => {
    const requests = page.getByRole("region", { name: "Fake server" }).getByRole("listitem");
    await expect(requests).toHaveText(["load lists ok"]);
    await typeTitle(page, "Crash on save");
    await page.getByRole("checkbox", { name: "Fail the next request" }).check();
    await create(page).click();
    await expect(requests).toHaveText(["create issue …", "load lists ok"]);
    await page.clock.runFor(LATENCY);
    await expect(requests).toHaveText(["create issue failed", "load lists ok"]);
  });

  test("Create sends each picker's ids under its name", async ({ page }) => {
    await typeTitle(page, "Crash on save");
    await box(page, "Bug").click();
    await box(page, "Documentation").click();
    await box(page, "Ada Lovelace").click();
    await create(page).click();
    await page.clock.runFor(LATENCY);
    await expect(said(page)).toHaveText("Created #1, Crash on save. Labels: docs. Assignees: ada.");
  });

  test("renaming a picker updates its form entries immediately", async ({ page }) => {
    const entries = await page.evaluate(() => {
      const picker = document.querySelector("repo-picker")!;
      const data = () => [...new FormData(document.querySelector("form")!).entries()];
      picker.setAttribute("name", "tags");
      const renamed = data();
      picker.removeAttribute("name");
      return [renamed, data()];
    });
    const fields = [
      ["title", ""],
      ["body", ""],
    ];
    expect(entries).toStrictEqual([[...fields, ["tags", "bug"]], fields]);
  });

  test("a successful create keeps picks made while sending", async ({ page }) => {
    await typeTitle(page, "Crash on save");
    await create(page).click();
    await box(page, "Documentation").click();
    await page.clock.runFor(LATENCY);
    await expect(said(page)).toContainText("Labels: bug.");
    await expect(box(page, "Documentation")).toBeChecked();
  });

  test("a pick's input event, which leaves the element, reads the new value", async ({ page }) => {
    await page.evaluate(() => {
      const seen: string[] = [];
      (window as unknown as { seen: string[] }).seen = seen;
      document.querySelector("form")!.addEventListener("input", (event) => {
        seen.push(...(event.target as HTMLElement & { value: string[] }).value);
      });
    });
    await box(page, "Documentation").click();
    expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toStrictEqual(
      ["bug", "docs"],
    );
  });

  test("a made issue resets each picker to its value attribute", async ({ page }) => {
    await typeTitle(page, "Crash on save");
    await box(page, "Documentation").click();
    await box(page, "Ada Lovelace").click();
    await create(page).click();
    await page.clock.runFor(LATENCY);
    await expect(said(page)).toContainText("Created #1");
    expect(await values(page)).toStrictEqual([["bug"], []]);
  });

  test("Back restores the picks", async ({ page }) => {
    await box(page, "Documentation").click();
    await box(page, "Ada Lovelace").click();
    await page.goto(gallery());
    await page.goBack();
    await page.clock.runFor(LATENCY);
    // No pageshow marker: the restore comes as the pickers upgrade, before their lists can show
    await expect(box(page, "Ada Lovelace")).toBeChecked();
    expect(await values(page)).toStrictEqual([["bug", "docs"], ["ada"]]);
  });

  test("Create with no label picked sends nothing", async ({ page }) => {
    await typeTitle(page, "Crash on save");
    await box(page, "Bug").click();
    await create(page).click();
    await page.clock.runFor(LATENCY);
    await expect(said(page)).toHaveText("");
  });

  test("Create with no label picked focuses the first label", async ({ page }) => {
    await typeTitle(page, "Crash on save");
    await box(page, "Bug").click();
    await create(page).click();
    await expect(box(page, "Bug")).toBeFocused();
  });

  test("a picker no longer required lets Create send no label", async ({ page }) => {
    await typeTitle(page, "Crash on save");
    await box(page, "Bug").click();
    await page.evaluate(() => {
      document.querySelector("repo-picker")!.removeAttribute("required");
    });
    await create(page).click();
    await page.clock.runFor(LATENCY);
    await expect(said(page)).toHaveText(
      "Created #1, Crash on save. Labels: none. Assignees: none.",
    );
  });

  test("without triage rights the pickers are disabled", async ({ page }) => {
    await page.getByRole("checkbox", { name: /^You may triage/u }).click();
    await expect(box(page, "Ada Lovelace")).toBeDisabled();
  });

  test("without triage rights Create sends neither picker", async ({ page }) => {
    await page.getByRole("checkbox", { name: /^You may triage/u }).click();
    await typeTitle(page, "Crash on save");
    await create(page).click();
    await page.clock.runFor(LATENCY);
    await expect(said(page)).toHaveText(
      "Created #1, Crash on save. Labels: none. Assignees: none.",
    );
  });

  test("the keyboard picks: Tab reaches each label, Space toggles it", async ({ page }) => {
    await typeTitle(page, "Crash on save");
    await page.keyboard.press("Tab"); // the description
    await page.keyboard.press("Tab"); // Bug
    await page.keyboard.press("Space");
    await page.keyboard.press("Tab"); // Documentation
    await page.keyboard.press("Space");
    await create(page).click();
    await page.clock.runFor(LATENCY);
    await expect(said(page)).toContainText("Labels: docs.");
  });

  test("a picker moved by moveBefore keeps the focus", async ({ page }) => {
    await box(page, "Documentation").focus();
    await page.evaluate(() => {
      const picker = document.querySelector("repo-picker")!;
      picker.parentElement!.moveBefore(picker, null);
    });
    await expect(box(page, "Documentation")).toBeFocused();
  });

  test("after a failed load, Enter on Retry loads the lists again", async ({ page }) => {
    await failLoad(page);
    const labels = page.getByRole("group", { name: "Labels" });
    await labels.getByRole("button", { name: "Retry" }).focus();
    await page.keyboard.press("Enter");
    await expect(labels.getByRole("status")).toBeFocused();
    await page.clock.runFor(LATENCY);
    await expect(box(page, "Alan Turing")).toBeVisible();
    await expect(box(page, "Bug")).toBeFocused();
  });

  test.describe("under a finger", () => {
    test.use({ hasTouch: true, viewport: { width: 375, height: 667 } });

    test("the Retry of a failed load is at least 40 pixels high", async ({ page }) => {
      await failLoad(page);
      await expect(page.getByRole("button", { name: "Retry" }).first()).toBeVisible();
      expect(await small(page)).toEqual([]);
    });
  });
});
