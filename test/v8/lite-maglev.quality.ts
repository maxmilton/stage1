// Optional native stack-exhaustion quality probe.
// Limit V8 to Maglev to exercise back-edge checks that rarely interrupted TurboFan here.
import { expect, test } from "@playwright/test";
import { bundle, probe } from "./probe.ts";

test.use({
  launchOptions: {
    ignoreDefaultArgs: ["--disable-field-trial-config"],
    args: ["--js-flags=--no-turbofan --force-emit-interrupt-budget-checks"],
  },
});

const liteCode = bundle("src/lite/index.ts");

// Maglev runs the gate loop in ~36 ms, Sparkplug in ~72 (Ryzen 7735HS)
const GATE_MS = 54;

test("stage1/lite: a batch end cut short by a stack overflow leaves later writes delivered", async ({
  browser,
}) => {
  const result = await probe(browser, liteCode, "batchchain");

  expect(result.loop).toBeLessThan(GATE_MS);
  expect(result.wedged).toBeUndefined();
});
