// What only a browser shows of the stock room: keys that type a code and add a line, the focus a
// refused quantity gets, where the focus goes as a line or a draft goes, the fail-next control, and
// the code field after Back. The page's clock is paused: a test runs it past the pause and the
// fake catalogue's answer. Fields are typed key by key.
import { expect, type Page } from "@playwright/test";
import { gallery, test } from "../e2e.ts";

/**
 * The pause before a lookup and the fake catalogue's answer time, as delivery.ts and main.ts set
 * them.
 */
const PAUSE = 300;
const LATENCY = 600;

const code = (page: Page) => page.getByRole("textbox", { name: "Code" });
const quantity = (page: Page) => page.getByRole("spinbutton", { name: "Quantity" });
/** The cells of the stock table's row for `product`: its name, on the shelf, space, and due. */
const stock = (page: Page, product: string) =>
  page
    .getByRole("table", { name: "Stock" })
    .getByRole("row")
    .filter({ has: page.getByRole("rowheader", { name: product }) })
    .getByRole("cell");

/** Types a line of `count` of `product` key by key, from the code field, and adds it with Enter. */
const add = async (page: Page, product: string, count: string): Promise<void> => {
  await code(page).click();
  await page.keyboard.type(product);
  await page.keyboard.press("Tab");
  await page.keyboard.type(count);
  await page.keyboard.press("Enter");
};

test.describe("inventory", () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.install({ time: 0 });
    await page.clock.pauseAt(0);
    await page.goto(gallery("inventory/"));
  });

  test("a code typed key by key is described by the product it names", async ({ page }) => {
    await code(page).click();
    await page.keyboard.type("gt-250");
    await page.clock.runFor(PAUSE + LATENCY);
    await expect(code(page)).toHaveAccessibleDescription("Green tea, 250 g tin");
  });

  test("Enter in the quantity adds the line, and the focus goes back to the code", async ({
    page,
  }) => {
    await add(page, "gt-250", "6");
    await expect(page.getByRole("table", { name: "Lines" })).toContainText("To receive");
    await expect(code(page)).toBeFocused();
  });

  test("Enter in the code with no quantity adds no line, and focuses the quantity", async ({
    page,
  }) => {
    await code(page).click();
    await page.keyboard.type("gt-250");
    await page.keyboard.press("Enter");
    await expect(quantity(page)).toBeFocused();
    await expect(page.getByRole("table", { name: "Lines" })).toBeHidden();
  });

  for (const how of ["Enter", "Space", "a click"]) {
    test(`Remove by ${how} hands the focus to the next row's Remove`, async ({ page }) => {
      await add(page, "gt-250", "1");
      await add(page, "gt-250", "2");
      await add(page, "gt-250", "3");
      const remove = page.getByRole("button", { name: "Remove GT-250 × 1" });
      if (how === "a click") {
        await remove.click();
      } else {
        await remove.focus();
        await page.keyboard.press(how);
      }
      await expect(page.getByRole("button", { name: "Remove GT-250 × 2" })).toBeFocused();
      await expect(page.getByRole("table", { name: "Lines" }).getByRole("row")).toHaveCount(3);
    });

    test(`Receive by ${how} publishes the line and focuses the next delivery`, async ({ page }) => {
      await add(page, "gt-250", "6");
      const receive = page.getByRole("button", { name: "Receive" });
      if (how === "a click") {
        await receive.click();
      } else {
        await receive.focus();
        await page.keyboard.press(how);
      }
      await expect(page.getByRole("heading", { name: "Delivery 2" })).toBeFocused();
      await expect(stock(page, "GT-250")).toHaveText(["Green tea, 250 g tin", "16", "8", "6"]);
    });

    test(`Cancel by ${how} writes no stock and focuses the next delivery`, async ({ page }) => {
      await add(page, "gt-250", "6");
      const cancel = page.getByRole("button", { name: "Cancel" });
      if (how === "a click") {
        await cancel.click();
      } else {
        await cancel.focus();
        await page.keyboard.press(how);
      }
      await expect(page.getByRole("heading", { name: "Delivery 2" })).toBeFocused();
      await expect(stock(page, "GT-250")).toHaveText(["Green tea, 250 g tin", "10", "14", "12"]);
    });
  }

  test("Fail the next lookup fails one lookup", async ({ page }) => {
    await page.getByRole("checkbox", { name: "Fail the next lookup" }).check();
    await code(page).click();
    await page.keyboard.type("gt-250");
    await page.clock.runFor(PAUSE + LATENCY);
    await expect(code(page)).toHaveAccessibleDescription(/^Could not look up this code/u);
    await page.keyboard.press("Backspace");
    await page.clock.runFor(PAUSE + LATENCY);
    await expect(code(page)).toHaveAccessibleDescription("No product has this code.");
  });

  test("after Back, the code field is empty and says nothing", async ({ page }) => {
    // A browser refills fields before pageshow: from then on, what the page shows is settled
    await page.addInitScript(() => {
      window.addEventListener("pageshow", () => {
        document.documentElement.dataset["shown"] = "";
      });
    });
    await page.goto(gallery("inventory/"));
    await code(page).click();
    await page.keyboard.type("gt-250");
    await page.goto(gallery());
    await page.goBack();
    await expect(page.locator("html[data-shown]")).toBeAttached();
    await page.clock.runFor(PAUSE + LATENCY);
    await expect(code(page)).toHaveValue("");
    await expect(code(page)).toHaveAccessibleDescription("");
  });
});
