// What only a browser shows of the shop: its pages without JavaScript, the built bundles (the
// islands of a page on one cart, the two pages on one shared file), the cart across pages, tabs,
// and Back (from the back/forward cache too), with site data blocked, real quantity fields, and
// the focus a removed line hands on. Typing is key by key.
import { expect, type Page } from "@playwright/test";
import { gallery, test } from "../_shared/e2e.ts";

const shop = gallery("storefront/");
const cartPage = gallery("storefront/cart.html");

/** The header's cart link, whatever it counts. Its name is what shows: the count is sent hidden. */
const cartLink = (page: Page) => page.getByRole("banner").getByRole("link", { name: /^Cart/u });

/** The cart page, its cart holding `lines` as the cart stores them. */
const holding = async (page: Page, ...lines: object[]) => {
  await page.goto(shop);
  await page.evaluate((text) => {
    localStorage.setItem("storefront:cart", text);
  }, JSON.stringify(lines));
  await page.goto(cartPage);
};
const TEA = { id: "green-tea", name: "Green tea", price: 1250, quantity: 1 };
const HONEY = { id: "honey", name: "Honey", price: 640, quantity: 1 };
const MUG = { id: "mug", name: "Mug", price: 1400, quantity: 1 };
const TEAPOT = { id: "teapot", name: "Teapot", price: 3400, quantity: 1 };

/** For a test in a browser as it ships, with its back/forward cache: Playwright turns it off. */
const cached = test.extend({
  launchOptions: [{ ignoreDefaultArgs: ["--disable-back-forward-cache"] }, { scope: "worker" }],
});

/** The JavaScript files the page loaded, by name. */
const scripts = (page: Page) =>
  page.evaluate(() =>
    performance
      .getEntriesByType("resource")
      .map(({ name }) => name)
      .filter((name) => name.endsWith(".js")),
  );

test.describe("storefront", () => {
  test.describe("without JavaScript", () => {
    test.use({ javaScriptEnabled: false });

    test("the shop shows each product with its price", async ({ page }) => {
      await page.goto(shop);
      await expect(page.locator(".products > li")).toHaveText([
        /Green tea[^]*\$12\.50/u,
        /Black tea[^]*\$9\.75/u,
        /Honey[^]*\$6\.40/u,
        /Mug[^]*\$14\.00/u,
        /Teapot[^]*\$34\.00/u,
      ]);
    });

    test("the shop shows no button", async ({ page }) => {
      await page.goto(shop);
      await expect(page.getByRole("button")).toHaveCount(0);
    });

    test("the cart link counts nothing", async ({ page }) => {
      await page.goto(shop);
      await expect(cartLink(page)).toHaveAccessibleName("Cart");
    });

    test("the cart link opens the cart page, which says the cart takes JavaScript", async ({
      page,
    }) => {
      await page.goto(shop);
      await cartLink(page).click();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your cart");
      await expect(page.getByText("it takes JavaScript to show it")).toBeVisible();
    });

    test("the cart page shows no control", async ({ page }) => {
      await page.goto(cartPage);
      await expect(page.getByRole("button").or(page.getByRole("spinbutton"))).toHaveCount(0);
    });

    test("the cart page claims nothing of what the cart holds", async ({ page }) => {
      await page.goto(cartPage);
      // An empty list named "Your cart" would say it is empty
      await expect(page.getByRole("list", { name: "Your cart" })).toHaveCount(0);
    });

    test("the cart page links back to the shop", async ({ page }) => {
      await page.goto(cartPage);
      await page.getByRole("link", { name: "Back to the teas" }).click();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Teas and teaware");
    });
  });

  // The count is another island, from another entry: it sees the Add on the one cart they share
  for (const way of ["Enter", "Space", "click"]) {
    test(`an Add by ${way} shows in the product's status and the header's count`, async ({
      page,
    }) => {
      await page.goto(shop);
      const add = page.getByRole("button", { name: "Add to cart: Honey" });
      await (way === "click" ? add.click() : add.press(way));
      await expect(page.getByRole("listitem").filter({ hasText: "Honey" })).toContainText(
        "1 in your cart",
      );
      await expect(cartLink(page)).toHaveAccessibleName("Cart (1 item)");
    });
  }

  test("each page loads its own script and one file both share, nothing else", async ({ page }) => {
    await page.goto(shop);
    const shopScripts = await scripts(page);
    await page.goto(cartPage);
    const cartScripts = await scripts(page);
    const shared = shopScripts.filter((name) => cartScripts.includes(name));
    expect([shopScripts.length, cartScripts.length, shared.length]).toEqual([2, 2, 1]);
  });

  test("the cart page lists what the shop added, with the total", async ({ page }) => {
    await page.goto(shop);
    await page.getByRole("button", { name: "Add to cart: Green tea" }).click();
    await page.getByRole("button", { name: "Add to cart: Honey" }).click();
    await page.getByRole("button", { name: "Add to cart: Green tea" }).click();
    await cartLink(page).click();
    await expect(page.getByRole("list", { name: "Your cart" }).getByRole("link")).toHaveText([
      "Green tea",
      "Honey",
    ]);
    await expect(page.getByRole("spinbutton", { name: "Quantity of Green tea" })).toHaveValue("2");
    await expect(page.getByText("Total:")).toHaveText("Total: $31.40");
  });

  test("Back to the shop shows what the cart page changed", async ({ page }) => {
    await page.goto(shop);
    await page.getByRole("button", { name: "Add to cart: Green tea" }).click();
    await cartLink(page).click();
    await page.getByRole("button", { name: "Remove Green tea" }).click();
    await page.goBack();
    await expect(cartLink(page)).toHaveAccessibleName("Cart (0 items)");
  });

  cached(
    "Back to the shop kept in the back/forward cache shows what the cart page changed",
    async ({ page, browserName }) => {
      // Characterization: Chromium restores the page from its cache (and gives it the storage
      // events it missed); Playwright's Firefox caches no page, so it loads the shop again
      await page.addInitScript(() => {
        window.addEventListener("pageshow", (event) => {
          (window as { restored?: boolean }).restored = event.persisted;
        });
      });
      await page.goto(shop);
      await page.getByRole("button", { name: "Add to cart: Green tea" }).click();
      await cartLink(page).click();
      await page.getByRole("button", { name: "Remove Green tea" }).click();
      await page.goBack({ waitUntil: "commit" }); // a page from the cache fires no load
      await expect(cartLink(page)).toHaveAccessibleName("Cart (0 items)");
      await expect(page.getByRole("listitem").filter({ hasText: "Green tea" })).not.toContainText(
        "in your cart",
      );
      // pageshow comes after the load event: Firefox may show the count before it
      await expect
        .poll(() => page.evaluate(() => (window as { restored?: boolean }).restored))
        .toBe(browserName === "chromium");
    },
  );

  test("with site data blocked, an Add still counts", async ({ page }) => {
    // As a browser blocking site data does: reading localStorage throws
    await page.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        get: () => {
          throw new DOMException("The operation is insecure.", "SecurityError");
        },
      });
    });
    await page.goto(shop);
    await page.getByRole("button", { name: "Add to cart: Honey" }).click();
    await expect(cartLink(page)).toHaveAccessibleName("Cart (1 item)");
  });

  test("Adds in two tabs show in both, neither overwriting the other", async ({
    context,
    page,
  }) => {
    await page.goto(shop);
    const other = await context.newPage();
    await other.goto(shop);
    await page.getByRole("button", { name: "Add to cart: Green tea" }).click();
    await expect(cartLink(other)).toHaveAccessibleName("Cart (1 item)");
    await other.getByRole("button", { name: "Add to cart: Honey" }).click();
    await expect(cartLink(page)).toHaveAccessibleName("Cart (2 items)");
    await page.goto(cartPage);
    await expect(page.getByRole("list", { name: "Your cart" }).getByRole("link")).toHaveText([
      "Green tea",
      "Honey",
    ]);
  });

  test("after Back to the cart page, a field shows its line's quantity", async ({ page }) => {
    // A browser refills fields before pageshow: from then on, what the page shows is settled
    await page.addInitScript(() => {
      window.addEventListener("pageshow", () => {
        document.documentElement.dataset["shown"] = "";
      });
    });
    await holding(page, TEA);
    const field = page.getByRole("spinbutton", { name: "Quantity of Green tea" });
    await field.click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("3");
    await page.getByRole("link", { name: "Tea shop" }).click();
    await page.getByRole("button", { name: "Add to cart: Green tea" }).click();
    await page.goBack();
    await expect(page.locator("html[data-shown]")).toBeAttached();
    await expect(field).toHaveValue("4");
  });

  test("a quantity typed key by key counts as typed", async ({ page }) => {
    await holding(page, TEA, HONEY, MUG);
    await page.getByRole("spinbutton", { name: "Quantity of Honey" }).click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("12");
    await expect(cartLink(page)).toHaveAccessibleName("Cart (14 items)");
    await expect(page.getByText("Total:")).toHaveText("Total: $103.30");
  });

  test('"05" typed key by key counts 5', async ({ page }) => {
    await holding(page, TEA, HONEY, MUG);
    await page.getByRole("spinbutton", { name: "Quantity of Honey" }).click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("05");
    await expect(cartLink(page)).toHaveAccessibleName("Cart (7 items)");
  });

  test('"2.5" typed key by key stays as typed and counts for nothing', async ({ page }) => {
    await holding(page, TEA, HONEY, MUG);
    const field = page.getByRole("spinbutton", { name: "Quantity of Honey" });
    await field.click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("2.5");
    await expect(field).toHaveValue("2.5");
    await expect(cartLink(page)).toHaveAccessibleName("Cart (4 items)");
  });

  for (const way of ["Enter", "Space", "click"]) {
    test(`Remove by ${way} takes its line and gives the focus to the next line's Remove`, async ({
      page,
    }) => {
      await holding(page, TEA, HONEY, MUG, TEAPOT);
      const remove = page.getByRole("button", { name: "Remove Honey" });
      await (way === "click" ? remove.click() : remove.press(way));
      await expect(page.getByRole("list", { name: "Your cart" }).getByRole("link")).toHaveText([
        "Green tea",
        "Mug",
        "Teapot",
      ]);
      // Not the last line: "the next" and "the last" would pass alike
      await expect(page.getByRole("button", { name: "Remove Mug" })).toBeFocused();
    });
  }

  test("Remove of the only line gives the focus to the heading", async ({ page }) => {
    await holding(page, HONEY);
    await page.getByRole("button", { name: "Remove Honey" }).click();
    await expect(page.getByText("Your cart is empty.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Your cart" })).toBeFocused();
  });
});
