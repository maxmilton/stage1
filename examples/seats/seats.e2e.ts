// What only a browser shows of the seat map: focus from a real mouse.
import { expect } from "@playwright/test";
import { gallery, test } from "../_shared/e2e.ts";

test.describe("seat map", () => {
  test("after a press dragged off a seat, an arrow key moves on from that seat", async ({
    page,
  }) => {
    await page.goto(gallery("seats/"));
    const rowE = page.getByRole("row").nth(4).getByRole("gridcell");
    const box = (await rowE.nth(9).boundingBox())!; // E10
    await page.mouse.move(box.x + 4, box.y + 4);
    await page.mouse.down(); // focuses E10
    await page.mouse.move(box.x + 4, box.y - 200);
    await page.mouse.up(); // off the seat: no click
    await page.keyboard.press("ArrowRight");
    await expect(rowE.nth(10)).toBeFocused();
  });
});
