// Optional lite native-stack quality probes; recovery is not a supported contract.
import { defineConfig } from "@playwright/test";
import config from "./playwright.config.js";

export default defineConfig({ ...config, testMatch: "**/*.quality.ts" });
