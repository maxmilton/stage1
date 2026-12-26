// The browser suite's `test`: every page a test opens, popups included, must load without a page
// error, a console error, a failed or 4xx request, or a request off the gallery's origin.
// oxlint-disable node/no-process-env

import { test as base, expect, type Page } from "@playwright/test";

/** The gallery's root URL (set by e2e-server.ts), under its path prefix. */
export const gallery = (path = ""): string => `${process.env["BASE_URL"]}${path}`;

/**
 * Pauses the clock of `page`, before it opens anything: a test then runs it. An hour on, since the
 * clock runs until the pause reaches it, and pausing in its past throws.
 */
export const pauseClock = async (page: Page): Promise<void> => {
  await page.clock.install({ time: 0 });
  await page.clock.pauseAt(3_600_000);
};

/** The buttons and fields that show under 40 pixels high. */
export const small = (page: Page): Promise<string[]> =>
  page
    .locator(":is(button, select, textarea, input:not([type=checkbox], [type=radio])):visible")
    .evaluateAll((controls) =>
      controls
        .filter((control) => control.getBoundingClientRect().height < 40)
        .map((control) => control.outerHTML),
    );

export const test = base.extend({
  context: async ({ context }, use) => {
    const { origin } = new URL(gallery());
    const problems: string[] = [];
    await context.route("**/*", (route) => {
      const url = route.request().url();
      if (url.startsWith(origin)) return route.continue();
      problems.push(`off the origin: ${url}`);
      return route.abort();
    });
    const watch = (page: Page): void => {
      page.on("pageerror", (error) => problems.push(String(error)));
      page.on("console", (message) => {
        if (message.type() === "error") problems.push(message.text());
      });
      page.on("requestfailed", (request) => {
        // Not one the page gave up by leaving (Chromium ERR_ABORTED, Firefox NS_BINDING_ABORTED)
        const reason = request.failure()?.errorText ?? "";
        if (!reason.includes("ABORTED")) problems.push(`${reason}: ${request.url()}`);
      });
      page.on("response", (response) => {
        if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`);
      });
    };
    context.on("page", watch);
    await use(context);
    expect(problems).toEqual([]);
  },
});
