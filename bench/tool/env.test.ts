// What a record keeps of the environment (env.ts).
//   cd bench && flock ~/.cache/stage1-bench.lock bun test tool

import { describe, expect, test } from "bun:test";
import { recordedVars } from "./env.ts";

describe("recordedVars", () => {
  test("keeps an engine-relevant variable's value", () => {
    expect.assertions(1);
    expect(recordedVars({ NODE_OPTIONS: "--max-old-space-size=4096" })).toEqual({
      NODE_OPTIONS: "--max-old-space-size=4096",
    });
  });
  test("records only that a token-like variable is set, never its value", () => {
    expect.assertions(1);
    // Real names under recorded prefixes: npm's auth token, Playwright's service token
    expect(
      recordedVars({
        NODE_AUTH_TOKEN: "npm_x",
        PLAYWRIGHT_SERVICE_ACCESS_TOKEN: "pw_x",
        BENCH_API_KEY: "k",
        BUN_AUTH: "a",
        NODE_PASSWORD: "p",
        BENCH_SECRET: "s",
        BUN_CREDENTIALS: "c",
      }),
    ).toEqual({
      NODE_AUTH_TOKEN: "(set)",
      PLAYWRIGHT_SERVICE_ACCESS_TOKEN: "(set)",
      BENCH_API_KEY: "(set)",
      BUN_AUTH: "(set)",
      NODE_PASSWORD: "(set)",
      BENCH_SECRET: "(set)",
      BUN_CREDENTIALS: "(set)",
    });
  });
  test("matches secret-like names in any case", () => {
    expect.assertions(1);
    expect(recordedVars({ BENCH_api_Token: "t" })).toEqual({ BENCH_api_Token: "(set)" });
  });
  test("records a URL's user info as set, never its value", () => {
    expect.assertions(1);
    expect(
      recordedVars({
        BUN_CONFIG_REGISTRY: "https://me:tok@registry.example/x/",
        BENCH_URL: "a://b",
      }),
    ).toEqual({ BUN_CONFIG_REGISTRY: "https://(set)@registry.example/x/", BENCH_URL: "a://b" });
  });
  test("leaves out variables the tool does not record", () => {
    expect.assertions(1);
    expect(recordedVars({ HOME: "/home/x", GITHUB_TOKEN: "g" })).toEqual({});
  });
});
