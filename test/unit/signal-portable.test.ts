// Native contract witnesses run without the external framework adapter or internal node fields.
import { describe, expect, test } from "bun:test";
import * as lite from "../../src/lite/signal.ts";
import * as semilite from "../../src/semilite/signal.ts";
import * as full from "../../src/signal.ts";
import * as ultralite from "../../src/ultralite/signal.ts";
import {
  type BasicAPI,
  basicCases,
  type FullAPI,
  fullCases,
  type SharedAPI,
  sharedCases,
  ultraliteCases,
} from "../fixtures/signal-contract.ts";
import { loadProduction } from "../fixtures/signal-module.ts";

const builtFull = await loadProduction<FullAPI>(new URL("../../src/signal.ts", import.meta.url));
const builtSemilite = await loadProduction<typeof semilite>(
  new URL("../../src/semilite/signal.ts", import.meta.url),
);
const builtLite = await loadProduction<typeof lite>(
  new URL("../../src/lite/signal.ts", import.meta.url),
);
const builtUltralite = await loadProduction<typeof ultralite>(
  new URL("../../src/ultralite/signal.ts", import.meta.url),
);

/**
 * Semilite has no owners: the witnesses' root (`scope` and `within`) becomes a list of the handles
 * made in it, which disposing the root disposes, newest first.
 */
type Handle = semilite.Effect | semilite.Computed<unknown>;

const ownerless = (api: typeof semilite): FullAPI => {
  let made: Handle[] | undefined;
  const keep = <H extends Handle>(handle: H): H => {
    made?.push(handle);
    return handle;
  };
  return {
    ...api,
    computed: (fn: () => unknown) => keep(api.computed(fn)),
    effect: (fn: () => void) => keep(api.effect(fn)),
    sub: <T>(source: semilite.Source<T>, fn: (value: T) => void) => keep(api.sub(source, fn)),
    scheduledEffect: (fn: () => void, schedule?: semilite.Scheduler) =>
      keep(api.scheduledEffect(fn, schedule)),
    scope: (): Handle[] => [],
    within: (root: Handle[], fn: () => unknown) => {
      const prev = made;
      made = root;
      try {
        return fn();
      } finally {
        made = prev;
      }
    },
    dispose: (handle: Handle | Handle[]) => {
      if (Array.isArray(handle)) for (const each of handle.toReversed()) api.dispose(each);
      else api.dispose(handle);
    },
  } as unknown as FullAPI;
};

/** Full's witnesses whose runners create no runner, scope, or context: no owner shows in them. */
const GRAPH = new Set([
  "COMP-equal-path",
  "COMP-signed-zero",
  "OBS-restored-eligibility",
  "COMP-next-write",
  "COMP-restored-validation",
  "FORCE-restored-eligibility",
  "RUN-restored-boundaries",
  "OBS-multiple",
  "OBS-force",
  "COMP-clean-cache",
  "COMP-outcomes",
  "COMP-equality",
  "COMP-demand",
  "SCHED-renew",
]);

describe.each([
  ["full source", full],
  ["full production build", builtFull],
] as const)("portable full: %s", (_name, api) => {
  for (const scenario of fullCases) {
    test(scenario.id, () => {
      expect.assertions(1);
      scenario.check(scenario.run(api));
    });
  }
});

describe.each([
  ["semilite source", semilite],
  ["semilite production build", builtSemilite],
] as const)("portable graph: %s", (_name, api) => {
  for (const scenario of fullCases.filter(({ id }) => GRAPH.has(id))) {
    test(scenario.id, () => {
      expect.assertions(1);
      scenario.check(scenario.run(ownerless(api)));
    });
  }
});

describe.each([
  ["full source", full],
  ["full production build", builtFull],
  ["semilite source", semilite],
  ["semilite production build", builtSemilite],
  ["lite source", lite],
  ["lite production build", builtLite],
] as const)("portable shared: %s", (_name, api) => {
  for (const scenario of sharedCases) {
    test(scenario.id, () => {
      expect.assertions(1);
      scenario.check(scenario.run(api as unknown as SharedAPI));
    });
  }
});

describe.each([
  ["full source", full],
  ["full production build", builtFull],
  ["semilite source", semilite],
  ["semilite production build", builtSemilite],
  ["lite source", lite],
  ["lite production build", builtLite],
  ["ultralite source", ultralite],
  ["ultralite production build", builtUltralite],
] as const)("portable basic: %s", (_name, api) => {
  for (const scenario of basicCases) {
    test(scenario.id, () => {
      expect.assertions(1);
      scenario.check(scenario.run(api as unknown as BasicAPI));
    });
  }
});

// No adapter grants ultralite capabilities it does not implement.
describe.each([
  ["ultralite source", ultralite],
  ["ultralite production build", builtUltralite],
] as const)("portable recursive: %s", (_name, api) => {
  for (const scenario of ultraliteCases) {
    test(scenario.id, () => {
      expect.assertions(1);
      scenario.check(scenario.run(api as unknown as BasicAPI));
    });
  }
});
