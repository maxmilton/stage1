// Optional native stack-exhaustion quality probe.
// Exercise V8's default tiers. Loop time is a proxy for reaching TurboFan.
import { expect, test } from "@playwright/test";
import { bundle, probe } from "./probe.ts";

const liteCode = bundle("src/lite/index.ts");

// TurboFan runs the gate loop in ~2 ms, Maglev in ~36
const GATE_MS = 10;

for (const op of ["walk", "subchain"] as const) {
  test(`stage1/lite: a ${op} cut short by a stack overflow leaves later writes delivered`, async ({
    browser,
  }) => {
    const result = await probe(browser, liteCode, op);

    expect(result.loop).toBeLessThan(GATE_MS);
    expect(result.wedged).toBeUndefined();
  });
}
