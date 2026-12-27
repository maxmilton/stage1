// What only a browser shows of the typeahead: its page's request log, and that a press with the
// mouse moves the focus, unless prevented, and a blur that closes the list moves what was below it.
import { expect } from "@playwright/test";
import { gallery, test } from "../_shared/e2e.ts";

test.describe("typeahead", () => {
  test("Retry pressed with the mouse below a listed search retries", async ({ page }) => {
    await page.goto(gallery("typeahead/"));
    const input = page.getByRole("combobox", { name: "Add a product" });
    await input.fill("c");
    await expect(page.getByRole("option").first()).toBeVisible();
    await input.fill("co"); // fails its first search; the options for "c" stay listed above Retry
    const retry = page.getByRole("button", { name: "Retry" });
    await retry.click();
    await expect(retry).toBeHidden();
  });

  test("typing on while a search is on its way logs it as aborted", async ({ page }) => {
    await page.goto(gallery("typeahead/"));
    const input = page.getByRole("combobox", { name: "Add a product" });
    const requests = page.getByRole("region", { name: "Fake server" }).getByRole("listitem");
    await input.fill("pe");
    await expect(requests).toHaveText(["pe …"]);
    await input.fill("pea");
    await expect(requests).toHaveText(["pea ok", "pe aborted"]);
  });

  test("picking an option with the mouse keeps the focus in the input", async ({ page }) => {
    await page.goto(gallery("typeahead/"));
    const input = page.getByRole("combobox", { name: "Add a product" });
    await input.fill("a");
    await page.getByRole("option").first().click();
    await expect(input).toBeFocused();
  });
});
