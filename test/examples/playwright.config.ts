import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";

const root = fileURLToPath(new URL("../../", import.meta.url));
const executablePath = Bun.env["PLAYWRIGHT_CHROMIUM_EXECUTABLE"];
const development = "http://127.0.0.1:4170/examples/";
const production = "http://127.0.0.1:4171/stage1/examples/";

export default defineConfig({
  testDir: ".",
  outputDir: `${root}test-results/examples`,
  fullyParallel: true,
  workers: 2,
  use: {
    browserName: "chromium",
    channel: "chromium",
    launchOptions: executablePath ? { executablePath } : {},
    trace: "retain-on-failure",
  },
  projects: [
    { name: "development", use: { baseURL: development } },
    { name: "production", use: { baseURL: production } },
  ],
  webServer: [
    {
      command: "bun run start --port=4170",
      cwd: `${root}examples`,
      url: development,
    },
    {
      command: "bun run build && bun run preview --port=4171 --prefix=/stage1/examples/",
      cwd: `${root}examples`,
      url: production,
    },
  ],
});
