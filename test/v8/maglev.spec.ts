// Limit V8 to Maglev to exercise back-edge checks that rarely interrupted TurboFan here.
import { expect, test } from "@playwright/test";
import { bundle, probe } from "./probe.ts";

test.use({
  launchOptions: {
    ignoreDefaultArgs: ["--disable-field-trial-config"],
    args: ["--js-flags=--no-turbofan --force-emit-interrupt-budget-checks"],
  },
});

const heldCode = bundle("test/v8/held-pass.ts");

// Maglev runs the gate loop in ~36 ms, Sparkplug in ~72 (Ryzen 7735HS)
const GATE_MS = 54;

// Check the failure still reproduces before relying on this configuration.
test("Characterization: a batch end holding its state across its drain wedges", async ({
  browser,
}) => {
  const result = await probe(browser, heldCode, "batchchain");

  expect(result.loop).toBeLessThan(GATE_MS);
  expect(result.wedged).toBeDefined();
});
