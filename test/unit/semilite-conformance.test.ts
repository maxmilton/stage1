// alien-signals' conformance suite (https://github.com/johnsoncodehk/reactive-framework-test-suite)
// run against stage1/semilite (src/semilite/signal.ts): from source, whose dev checks follow
// NODE_ENV, and built for production as an app's build would, so `bun test` covers both modes.
// Semilite has no owners: the adapter's `run` calls fn, and what a case makes stays live (as in
// alien-signals and preact). The cycle cases (`mayNotTerminate`) run in-process too: dev builds
// throw at their bound and production builds reach the suite's guard, both in ms.
// This external suite is adapter-dependent coverage, not the definition of stage1's contract:
// docs/internals/signal-semantics.md is normative. Behavior probes characterize current choices.
// oxlint-disable node/no-process-env

import { describe, expect, test } from "bun:test";
import {
  behaviors,
  correctness,
  type ReactiveFramework,
  runCase,
  runProbe,
} from "reactive-framework-test-suite";
import * as source from "../../src/semilite/signal.ts";
import { captureReports } from "../fixtures/reports.ts";
import { loadProduction } from "../fixtures/signal-module.ts";

const adapter = (api: typeof source): ReactiveFramework => ({
  name: "stage1/semilite",
  effectCleanup: true,
  signal(value) {
    const s = api.signal(value);
    return {
      read: () => api.get(s),
      write: (next) => {
        api.set(s, next);
      },
    };
  },
  computed(fn) {
    const c = api.computed(fn);
    return { read: () => api.get(c) };
  },
  effect(fn) {
    const e = api.effect(fn);
    return () => {
      api.dispose(e);
    };
  },
  run(fn) {
    fn();
  },
  // oxlint-disable-next-line typescript/strict-void-return
  batch: api.batch,
  untracked: api.untracked,
});

const frameworks: [string, ReactiveFramework, boolean][] = [
  ["source", adapter(source), process.env.NODE_ENV !== "production"],
  [
    "production build",
    adapter(
      await loadProduction<typeof source>(new URL("../../src/semilite/signal.ts", import.meta.url)),
    ),
    false,
  ],
];

// Cases that fail at one of their own assertions in production builds, which have no cycle bound:
// effects that write each other's sources loop until the suite's guard trips. Dev builds throw at
// a pass's millionth run, which the suite accepts.
const PRODUCTION_UNSUPPORTED = new Set([64, 221, 223]);

// Probes report a design choice instead of asserting.
// Expected: alien-signals 3.2.1's answers in the suite's README, except where noted.
const BEHAVIOUR: Record<number, string> = {
  17: "lazy",
  15: "no subscription",
  146: "single recompute",
  29: "===",
  167: "===",
  30: "skips",
  // Differs: `batch` returns what its body returns
  176: "returns value",
  173: "post-write",
  174: "post-write",
  // Differs from alien-signals: an effect whose first run throws is disposed and `effect` rethrows
  88: "unsubscribes",
  // Differs: a throwing effect does not stop the others; the pass finishes, then rethrows
  106: "continues",
  // Differs: a computed that throws keeps the error and rethrows it until a source changes
  86: "caches error",
  107: "caches error",
  49: "runs once per write",
  62: "no throw",
  // Differs: writes an effect makes in a pass only queue what they reach, which runs once after
  175: "batched",
  // No owners: what a case made stays live after it throws
  246: "children survive",
  // No owners: disposing or re-running an effect leaves the effects its runs made
  241: "no cascade",
  244: "no cascade",
  209: "no cascade",
  210: "accumulates",
  172: "re-evaluates",
  187: "not evaluated",
  188: "skipped",
  248: "skipped",
  193: "skipped",
  132: "skipped",
  147: "skipped",
  // FREEDOM-01: characterization only; a conforming implementation may choose another order
  216: "creation order",
};

describe.each(frameworks)("%s", (_, fw, dev) => {
  for (const section of correctness) {
    describe(section.name, () => {
      for (const c of section.cases) {
        const name = `#${c.id} ${c.title}`;
        if (!dev && PRODUCTION_UNSUPPORTED.has(c.id)) {
          test(`Known limitation (unsupported usage): ${name}`, () => {
            expect.assertions(1);
            expect(runCase(fw, c)).toEqual({
              status: "fail",
              error: expect.stringMatching(/^Expected /u) as string,
            });
          });
        } else {
          test(name, () => {
            expect.assertions(1);
            if (c.id === 90) captureReports();
            expect(runCase(fw, c)).toEqual({ status: "pass" });
          });
        }
      }
    });
  }

  describe(behaviors.name, () => {
    for (const p of behaviors.cases) {
      test(`Characterization: #${p.id} ${p.title}`, () => {
        expect.assertions(1);
        expect(runProbe(fw, p)).toEqual({ status: "variant", variant: BEHAVIOUR[p.id] });
      });
    }
  });
});
