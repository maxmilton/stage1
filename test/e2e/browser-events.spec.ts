import path from "node:path";
import { expect, type Page, test } from "@playwright/test";

const jsPath = path.resolve(import.meta.dirname, "../../dist/standalone.js");

// Handlers append to #log so a failure shows what happened: "" never arrived, a doubled value didn't stop.
async function setupLog(page: Page): Promise<void> {
  await page.addScriptTag({ path: jsPath });
  await page.evaluate(() => {
    const { h, collect, handleClick, ONCLICK } = window.stage1;
    document.onclick = handleClick;
    const view = h(
      /* html */ "<div @wrap><button id=target type=button>Click</button><output id=log @log></output></div>",
    );
    const refs = collect<{ wrap: Element; log: Element }>(view, view);
    (refs.wrap as ClickTarget)[ONCLICK] = () => {
      refs.log.textContent += "wrap";
    };
    document.body.append(view);
  });
}

test.describe("a trusted click", () => {
  test("invokes the nearest ancestor's ONCLICK handler", async ({ page }) => {
    await setupLog(page);
    const log = page.locator("#log");
    await page.locator("#target").click();
    await expect(log).toHaveText("wrap");
  });

  test("reaches the handler when the browser synthesizes it from a keypress", async ({ page }) => {
    await setupLog(page);
    const log = page.locator("#log");
    await page.locator("#target").press("Enter");
    await expect(log).toHaveText("wrap");
  });

  test("stops at the first handled node", async ({ page }) => {
    await page.addScriptTag({ path: jsPath });
    await page.evaluate(() => {
      const { h, collect, handleClick, ONCLICK } = window.stage1;
      document.onclick = handleClick;
      const view = h(
        /* html */ "<div @outer><div @inner><button id=target type=button>Click</button></div><output id=log @log></output></div>",
      );
      const refs = collect<{ outer: Element; inner: Element; log: Element }>(view, view);
      (refs.inner as ClickTarget)[ONCLICK] = () => {
        refs.log.textContent += "inner";
      };
      (refs.outer as ClickTarget)[ONCLICK] = () => {
        refs.log.textContent += "outer";
      };
      document.body.append(view);
    });
    const log = page.locator("#log");
    await page.locator("#target").click();
    await expect(log).toHaveText("inner");
  });
});

/** What `setupRoot` adds to the page: an element by its id, and a handler that appends to #log. */
interface RootPage {
  at: (id: string) => ClickTarget & HTMLElement;
  log: (text: string) => () => void;
}

async function setupRoot(page: Page, html: string): Promise<void> {
  await page.setContent(`${html}<output id=log></output>`);
  await page.addScriptTag({ path: jsPath });
  await page.evaluate(() => {
    const at = (id: string) => {
      const element = document.querySelector(`#${id}`);
      if (element === null) throw new Error(`no #${id}`);
      return element as ClickTarget & HTMLElement;
    };
    const output = at("log");
    const log = (text: string) => () => {
      output.textContent += text;
    };
    Object.assign(globalThis, { at, log });
  });
}

test.describe("handleClick on a root", () => {
  const LINK = /* html */ "<div id=root><a id=target href=#followed>link</a></div>";

  test("as its onclick, a handler's false cancels the default action", async ({ page }) => {
    await setupRoot(page, LINK);
    await page.evaluate(() => {
      const { at } = globalThis as unknown as RootPage;
      const { handleClick, ONCLICK } = window.stage1;
      // oxlint-disable-next-line typescript/strict-void-return
      at("target")[ONCLICK] = () => false;
      at("root").onclick = handleClick;
    });
    await page.locator("#target").click();
    expect(new URL(page.url()).hash).toBe("");
  });

  test("accepted tradeoff: through listen, a handler's false does nothing", async ({ page }) => {
    await setupRoot(page, LINK);
    await page.evaluate(() => {
      const { at } = globalThis as unknown as RootPage;
      const { handleClick, listen, ONCLICK } = window.stage1;
      // oxlint-disable-next-line typescript/strict-void-return
      at("target")[ONCLICK] = () => false;
      // oxlint-disable-next-line typescript/strict-void-return
      listen(at("root"), "click", handleClick);
    });
    await page.locator("#target").click();
    expect(page.url()).toContain("#followed");
  });

  for (const mode of ["open", "closed"] as const) {
    test(`on a shadow root (${mode}), calls a handler inside it`, async ({ page }) => {
      await setupRoot(page, /* html */ "<div id=host></div>");
      await page.evaluate((shadowMode) => {
        const { at, log } = globalThis as unknown as RootPage;
        const { create, handleClick, listen, ONCLICK } = window.stage1;
        const shadow = at("host").attachShadow({ mode: shadowMode });
        const button = create("button") as Element as ClickTarget;
        button.textContent = "x";
        button[ONCLICK] = log("inside");
        shadow.appendChild(button);
        // oxlint-disable-next-line typescript/strict-void-return
        listen(shadow, "click", handleClick);
      }, mode);
      await page.locator("#host").click({ position: { x: 5, y: 5 } });
      await expect(page.locator("#log")).toHaveText("inside");
    });
  }

  /** A page that listens on its document, with a slotted child in a shadow root that listens too. */
  async function setupSlot(page: Page, guarded: boolean): Promise<void> {
    await setupRoot(page, /* html */ "<div id=host><button id=target>x</button></div>");
    await page.evaluate((guard) => {
      const { at, log } = globalThis as unknown as RootPage;
      const { create, handleClick, listen, ONCLICK } = window.stage1;
      const shadow = at("host").attachShadow({ mode: "open" });
      shadow.appendChild(create("slot"));
      at("target")[ONCLICK] = log("slotted;");
      listen(shadow, "click", (event) => {
        if (!guard || shadow.contains(event.target as Node)) handleClick(event);
      });
      document.onclick = handleClick;
    }, guarded);
  }

  test("accepted tradeoff: on a shadow root in a listening page, a slotted child's handler runs twice", async ({
    page,
  }) => {
    await setupSlot(page, false);
    await page.locator("#target").click();
    await expect(page.locator("#log")).toHaveText("slotted;slotted;");
  });

  test("on a shadow root in a listening page, guarded by contains, a slotted child's handler runs once", async ({
    page,
  }) => {
    await setupSlot(page, true);
    await page.locator("#target").click();
    await expect(page.locator("#log")).toHaveText("slotted;");
  });

  test("hears a click whose propagation stops above it", async ({ page }) => {
    await setupRoot(
      page,
      /* html */ "<main id=page><div id=root><button id=target>x</button></div></main>",
    );
    await page.evaluate(() => {
      const { at, log } = globalThis as unknown as RootPage;
      const { handleClick, ONCLICK } = window.stage1;
      at("target")[ONCLICK] = log("target");
      at("page").addEventListener("click", (event) => {
        event.stopPropagation();
      });
      at("root").onclick = handleClick;
    });
    await page.locator("#target").click();
    await expect(page.locator("#log")).toHaveText("target");
  });
});
