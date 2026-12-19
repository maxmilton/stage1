// Exercise V8's default tiers. Loop time is a proxy for reaching TurboFan.
import { expect, test } from "@playwright/test";
import { bundle, probe } from "./probe.ts";

const fullCode = bundle("src/index.ts");
const heldCode = bundle("test/v8/held-pass.ts");

// TurboFan runs the gate loop in ~2 ms, Maglev in ~36
const GATE_MS = 10;

test("Characterization: a pass holding its state across its loop wedges", async ({ browser }) => {
  const result = await probe(browser, heldCode, "walk");

  expect(result.loop).toBeLessThan(GATE_MS);
  expect(result.wedged).toBeDefined();
});

// An interrupted flush can leave `depth` raised, preventing later writes from draining.
test("Accepted tradeoff: a full-tier subscription chain cut short by a stack overflow stops later writes", async ({
  browser,
}) => {
  const result = await probe(browser, fullCode, "subchain", 500);

  expect(result.loop).toBeLessThan(GATE_MS);
  expect(result.wedged).toBeDefined();
});
