// Native contract witnesses run without the external framework adapter or internal node fields.
import { describe, test } from "bun:test";
import * as lite from "../../src/lite/signal.ts";
import * as full from "../../src/signal.ts";
import * as ultralite from "../../src/ultralite/signal.ts";
import {
  type BasicAPI,
  basicCases,
  type FullAPI,
  fullCases,
  type SharedAPI,
  sharedCases,
} from "../fixtures/signal-contract.ts";
import { loadProduction } from "../fixtures/signal-module.ts";

const builtFull = await loadProduction<FullAPI>(new URL("../../src/signal.ts", import.meta.url));
const builtLite = await loadProduction<typeof lite>(
  new URL("../../src/lite/signal.ts", import.meta.url),
);
const builtUltralite = await loadProduction<typeof ultralite>(
  new URL("../../src/ultralite/signal.ts", import.meta.url),
);

describe.each([
  ["full source", full],
  ["full production build", builtFull],
] as const)("portable full: %s", (_name, api) => {
  for (const scenario of fullCases) {
    test(scenario.id, () => {
      scenario.check(scenario.run(api));
    });
  }
});

describe.each([
  ["full source", full],
  ["full production build", builtFull],
  ["lite source", lite],
  ["lite production build", builtLite],
] as const)("portable shared: %s", (_name, api) => {
  for (const scenario of sharedCases) {
    test(scenario.id, () => {
      scenario.check(scenario.run(api as unknown as SharedAPI));
    });
  }
});

describe.each([
  ["full source", full],
  ["full production build", builtFull],
  ["lite source", lite],
  ["lite production build", builtLite],
  ["ultralite source", ultralite],
  ["ultralite production build", builtUltralite],
] as const)("portable basic: %s", (_name, api) => {
  for (const scenario of basicCases) {
    test(scenario.id, () => {
      scenario.check(scenario.run(api as unknown as BasicAPI));
    });
  }
});
