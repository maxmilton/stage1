// The examples' browser suite, against the built gallery (`bun run gallery:build`) served under a
// path prefix, as a host serves it. Only what happy-dom cannot show: the built bundles, focus from
// a real mouse, windows, storage across tabs, history, and a page without JavaScript.
// oxlint-disable node/no-process-env

import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: "**/*.e2e.ts",
  testIgnore: ["**/node_modules/**", "dist/**"],
  globalSetup: "./e2e-server.ts",
  failOnFlakyTests: Boolean(process.env["CI"]),
  forbidOnly: Boolean(process.env["CI"]),
  fullyParallel: true,
  // At the default (half the cores: 8 workers on 16 threads), two specs in two browsers passed 3 GB
  workers: 2,
  use: {
    contextOptions: { strictSelectors: true },
    locale: "en-US",
    timezoneId: "UTC",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"], channel: "chromium" } },
    // It emulates no coarse pointer
    { name: "firefox", use: devices["Desktop Firefox"], grepInvert: /under a finger/u },
  ],
});
