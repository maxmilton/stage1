// What only a browser shows of the dialogs: the top layer and the inert page behind it, the focus
// showModal gives and closing gives back, Escape, and keys that open, type, and submit.
import { expect } from "@playwright/test";
import { gallery, test } from "../_shared/e2e.ts";

test.describe("dialog", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(gallery("dialog/"));
  });

  test("opens as a modal, in the top layer", async ({ page }) => {
    await page.getByRole("button", { name: "Edit Tom Reyes" }).click();
    const dialog = page.getByRole("dialog", { name: "Edit Tom Reyes" });
    expect(await dialog.evaluate((element) => element.matches(":modal"))).toBe(true);
  });

  test("leaves the page behind it inert: a control there takes no focus", async ({ page }) => {
    const behind = page.getByRole("button", { name: "Remove Priya Natarajan" });
    await page.getByRole("button", { name: "Edit Tom Reyes" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await behind.focus();
    await expect(behind).not.toBeFocused();
  });

  test("Remove opens with Cancel focused, the least destructive choice", async ({ page }) => {
    await page.getByRole("button", { name: "Remove Tom Reyes" }).click();
    await expect(
      page
        .getByRole("dialog", { name: "Remove Tom Reyes?" })
        .getByRole("button", { name: "Cancel" }),
    ).toBeFocused();
  });

  test("Escape closes Edit and changes nothing", async ({ page }) => {
    await page.getByRole("button", { name: "Edit Tom Reyes" }).click();
    await page.getByRole("textbox", { name: "Name" }).fill("Tomás Reyes");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(page.getByRole("rowheader")).toHaveText([
      "Maya Chen",
      "Tom Reyes",
      "Priya Natarajan",
      "Jonas Berg",
    ]);
  });

  for (const key of ["Escape", "Cancel"]) {
    test(`${key} gives the focus back to the button clicked to open it`, async ({ page }) => {
      const edit = page.getByRole("button", { name: "Edit Tom Reyes" });
      await edit.click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await (key === "Escape"
        ? page.keyboard.press("Escape")
        : page.getByRole("button", { name: "Cancel" }).click());
      await expect(edit).toBeFocused();
    });
  }

  test("Remove confirmed from the keyboard moves the focus to the next row's Remove", async ({
    page,
  }) => {
    await page.getByRole("button", { name: "Remove Tom Reyes" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "Cancel" })).toBeFocused();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "Remove Priya Natarajan" })).toBeFocused();
  });

  test("a second Enter right after a confirmed Remove asks about the next member", async ({
    page,
  }) => {
    await page.getByRole("button", { name: "Remove Tom Reyes" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "Cancel" })).toBeFocused();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toHaveAccessibleName("Remove Priya Natarajan?");
  });

  test("Enter opens Edit, and Enter saves a name typed key by key", async ({ page }) => {
    await page.getByRole("button", { name: "Edit Tom Reyes" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("textbox", { name: "Name" })).toBeFocused();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Tomás Reyes");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("rowheader")).toHaveText([
      "Maya Chen",
      "Tomás Reyes",
      "Priya Natarajan",
      "Jonas Berg",
    ]);
  });
});
