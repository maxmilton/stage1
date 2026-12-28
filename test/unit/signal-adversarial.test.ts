// The public witnesses must reject semantic faults and admit deliberately different choices.
// These source transforms are test mechanisms, not production variants or conformance rules.
// Each transform must match and load; run() must complete before an inverted check can pass.
import { describe, expect, test } from "bun:test";
import * as lite from "../../src/lite/signal.ts";
import * as full from "../../src/signal.ts";
import * as ultralite from "../../src/ultralite/signal.ts";
import {
  type BasicAPI,
  basicCases,
  type ContractCase,
  type FullAPI,
  fullCases,
  heldCases,
  sharedCases,
  ultraliteCases,
} from "../fixtures/signal-contract.ts";
import { loadVariant, replaceOnce } from "../fixtures/signal-module.ts";

// Shared fixtures consume only their declared public subset; no handle crosses module copies.
const contracts = [...basicCases, ...sharedCases, ...fullCases] as readonly ContractCase<FullAPI>[];
const contract = (id: string): ContractCase<FullAPI> => {
  const found = contracts.find((item) => item.id === id);
  if (found === undefined) throw new Error(`Missing public signal witness: ${id}`);
  return found;
};

interface Mutation {
  readonly name: string;
  readonly witness: string;
  transform: (source: string) => string;
}

const mutations: readonly Mutation[] = [
  {
    name: "deliver an accepted request without checking for restoration",
    witness: "SCHED-renew",
    transform: (source) => replaceOnce(source, "if (changed(n)) {", "{"),
  },
  {
    name: "leave a restored runner waiting for a consumed request",
    witness: "SCHED-renew",
    transform: (source) =>
      replaceOnce(
        source,
        "n.f &= ~F.Requested;\n  if (changed(n)) {",
        "if (changed(n)) {\n    n.f &= ~F.Requested;",
      ),
  },
  {
    name: "stop at a computed whose new outcome equals its last cache",
    witness: "COMP-equal-path",
    transform: (source) =>
      replaceOnce(
        source,
        "  if (changed(runner)) run(runner, po);",
        `  const first = runner.d?.S;
  const previous = first?.v;
  if (changed(runner) && !(first?.f & F.Computed && previous === first.v)) run(runner, po);`,
      ),
  },
  {
    name: "skip propagation after validating a restored computed",
    witness: "COMP-next-write",
    transform: (source) =>
      replaceOnce(source, "if (source.o === Id.Propagated) source.o = Id.None;", ""),
  },
  {
    name: "skip propagation after suppressing a self-write",
    witness: "OBS-restored-eligibility",
    transform: (source) => replaceOnce(source, "if (l.S.o === Id.Propagated) l.S.o = Id.None;", ""),
  },
  {
    name: "Object.is storage equality",
    witness: "VAL-storage",
    transform: (source) =>
      replaceOnce(source, "if (s.v !== value) {", "if (!Object.is(s.v, value)) {"),
  },
  {
    name: "run every invalidation candidate without checking observations",
    witness: "OBS-history",
    transform: (source) =>
      replaceOnce(source, "if (changed(runner)) run(runner, po);", "run(runner, po);"),
  },
  {
    name: "suppress a sole reader using only the restored source observation",
    witness: "OBS-restored-eligibility",
    transform: (source) =>
      replaceOnce(
        source,
        "if (l.v !== value || changed(l.T)) flush(l.T);",
        "if (l.v !== value) flush(l.T);",
      ),
  },
  {
    name: "replace earlier reads with the latest observation",
    witness: "OBS-multiple",
    transform: (source) =>
      replaceOnce(
        source,
        "  const c = target.v as Link | undefined;",
        `  const c = target.v as Link | undefined;
  if (c !== undefined) {
    for (let previous = target.d; previous !== undefined; previous = previous.d) {
      if (previous.S === source) previous.v = source.v;
      if (previous === c) break;
    }
  }`,
      ),
  },
  {
    name: "commit a subscription observation only after callback success",
    witness: "RUN-failed-delivery",
    transform: (source) =>
      replaceOnce(
        replaceOnce(
          source,
          `  let cleanup: unknown = runner.v;
  try {
    cleanup = (runner.g as () => unknown)();
  } finally {`,
          `  let cleanup: unknown = runner.v;
  const previousObservation = runner.d?.v;
  let succeeded = false;
  try {
    cleanup = (runner.g as () => unknown)();
    succeeded = true;
  } finally {`,
        ),
        `      if (!(runner.f & F.Persistent)) trim(runner, last);
      if (runner.f & F.Marked) repair(runner);`,
        `      if (!(runner.f & F.Persistent)) trim(runner, last);
      if (!succeeded && (runner.f & F.Persistent) && runner.d !== undefined) runner.d.v = previousObservation;
      if (runner.f & F.Marked) repair(runner);`,
      ),
  },
  {
    name: "validate a clean computed on every read",
    witness: "COMP-clean-cache",
    transform: (source) =>
      replaceOnce(
        source,
        `export const get = <T>(source: Source<T>): T => {
  const n = source as unknown as Node;`,
        `export const get = <T>(source: Source<T>): T => {
  const n = source as unknown as Node;
  if (n.f & F.Computed) n.f |= F.Marked;`,
      ),
  },
  {
    name: "compare return and throw by payload alone",
    witness: "COMP-outcomes",
    transform: (source) =>
      replaceOnce(
        replaceOnce(source, "value = { v: error };", "value = error;"),
        "throw (n.v as { v: unknown }).v;",
        "throw n.v;",
      ),
  },
  {
    name: "discard pending work after the first ordinary callback error",
    witness: "RUN-boundary-errors",
    transform: (source) =>
      replaceOnce(
        source,
        `      runner = undefined;
      error = thrown;`,
        `      runner = undefined;
      error = thrown;
      tail = queue.length = 0;
      break;`,
      ),
  },
  {
    name: "track scope reads in the enclosing effect",
    witness: "OWN-scope",
    transform: (source) =>
      replaceOnce(source, "  } else tracker = undefined;", "  } else tracker = pt;"),
  },
  {
    name: "skip reactive ancestor validation",
    witness: "OWN-parent",
    transform: (source) =>
      replaceOnce(
        source,
        "let ancestor = runner.o as Node | undefined;",
        "let ancestor = undefined;",
      ),
  },
];

// Transformation, compilation and imports are ordinary setup failures, never successful kills.
const entry = new URL("../../src/signal.ts", import.meta.url);
const faulty = await Promise.all(
  mutations.map(async (mutation) => ({
    name: mutation.name,
    witness: mutation.witness,
    api: await loadVariant<typeof full>(entry, mutation.transform),
  })),
);

describe("public witnesses reject semantic mutations", () => {
  for (const mutation of faulty) {
    test(`${mutation.witness}: ${mutation.name}`, () => {
      // Bun counts both witness assertions, including the failure caught by toThrow.
      expect.assertions(3);
      const witness = contract(mutation.witness);
      // A broken witness must not make a mutation appear successfully detected.
      witness.check(witness.run(full));
      const observation = witness.run(mutation.api);
      expect(() => {
        witness.check(observation);
      }).toThrow();
    });
  }
});

const firstError = await loadVariant<typeof full>(entry, (source) =>
  replaceOnce(source, "      error = thrown;", "      if (error === queue) error = thrown;"),
);

// Only marked, still-recorded dependencies are refreshed. This tests admissible demand timing;
// passing bounded witnesses does not certify this recursive experiment for deep graphs or speed.
const validateOldDependencies = await loadVariant<typeof full>(entry, (source) =>
  replaceOnce(
    source,
    "const changed = (target: Node): boolean => {",
    `const changed = (target: Node): boolean => {
  for (let edge = target.d; edge !== undefined; edge = edge.d) {
    if (edge.S.f & F.Marked) refresh(edge.S);
  }`,
  ),
);

// Extra records may change traversal work, but cannot conceal another unsatisfied observation.
// This is a bounded representation control, not a recommendation for its allocation costs.
const recordEveryRead = await loadVariant<typeof full>(entry, (source) =>
  replaceOnce(source, "  } else if (source.o !== runId) {", "  } else {"),
);

describe.each([
  ["first encountered error", firstError],
  ["validate old dependencies before comparing", validateOldDependencies],
  ["retain repeated-read records", recordEveryRead],
] as const)("permitted variant: %s", (_name, api) => {
  for (const witness of contracts) {
    test(witness.id, () => {
      expect.assertions(1);
      witness.check(witness.run(api));
    });
  }
});

/** Only public errors and deliveries: this control must actually exercise a different choice. */
const errorChoice = (api: FullAPI): { selected: number; delivered: string[] } => {
  const source = api.signal(0);
  const errors = [new Error("a"), new Error("b")];
  const delivered: string[] = [];
  const handles = errors.map((error, index) =>
    api.sub(source, (value) => {
      if (value !== 0) {
        delivered.push(String(index));
        throw error;
      }
    }),
  );
  let selected = -1;
  try {
    try {
      api.set(source, 1);
    } catch (error) {
      selected = errors.indexOf(error as Error);
    }
    return { selected, delivered: [...delivered] };
  } finally {
    for (const handle of handles) api.dispose(handle);
  }
};

test("Implementation: FREEDOM-01 control exercises distinct error selections", () => {
  expect.assertions(5);
  const original = errorChoice(full);
  const alternative = errorChoice(firstError);
  for (const value of [original, alternative]) {
    expect([0, 1]).toContain(value.selected);
    expect(value.delivered.toSorted()).toEqual(["0", "1"]);
  }
  // Control diversity, not a promise that the core must keep its present error choice.
  expect(original.selected).not.toBe(alternative.selected);
});

test("Implementation: COMP-01 control exercises distinct admissible evaluation times", () => {
  expect.assertions(3);
  const witness = contract("COMP-demand");
  const original = witness.run(full);
  const alternative = witness.run(validateOldDependencies);
  witness.check(original);
  witness.check(alternative);
  expect(original).not.toEqual(alternative);
});

test("FREEDOM-01: full and lite both deliver current values once in their sibling order", () => {
  expect.assertions(2);
  for (const api of [full, lite] as unknown as readonly BasicAPI[]) {
    const source = api.signal(0);
    const delivered: number[][] = [[], [], []];
    const handles = delivered.map((seen) =>
      api.sub(source, (value) => {
        seen.push(value);
      }),
    );
    try {
      api.set(source, 1);
      expect(delivered).toEqual([
        [0, 1],
        [0, 1],
        [0, 1],
      ]);
    } finally {
      for (const handle of handles) api.dispose(handle);
    }
  }
});

// A real implementation of the other delivery model is a negative control, not a
// faulty implementation of its own contract. All these programs use only BasicAPI.
describe.each([
  ["held", heldCases, lite, ultralite],
  ["recursive", ultraliteCases, ultralite, lite],
] as const)("distinct subscription contract: %s", (_name, cases, correct, opposite) => {
  for (const scenario of cases) {
    test(scenario.id, () => {
      expect.assertions(3);
      const valid = scenario.run(correct as unknown as BasicAPI);
      const invalid = scenario.run(opposite as unknown as BasicAPI);
      scenario.check(valid);
      expect(() => {
        scenario.check(invalid);
      }).toThrow();
    });
  }
});
