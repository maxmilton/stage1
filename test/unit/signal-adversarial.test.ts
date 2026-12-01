// The public witnesses must reject semantic faults and admit deliberately different choices.
// These source transforms are test mechanisms, not production variants or conformance rules.
// Each transform must match and load; run() must complete before an inverted check can pass.
import { describe, expect, test } from "bun:test";
import * as lite from "../../src/lite/signal.ts";
import * as full from "../../src/signal.ts";
import {
  type BasicAPI,
  basicCases,
  type ContractCase,
  type FullAPI,
  fullCases,
  sharedCases,
} from "../fixtures/signal-contract.ts";
import { loadFullVariant, replaceOnce } from "../fixtures/signal-module.ts";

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
    name: "Object.is storage equality",
    witness: "VAL-storage",
    transform: (source) =>
      replaceOnce(source, "if (s.v !== value) {", "if (!Object.is(s.v, value)) {"),
  },
  {
    name: "run every invalidation candidate without checking observations",
    witness: "OBS-history",
    transform: (source) => replaceOnce(source, "if (changed(e)) run(e);", "run(e);"),
  },
  {
    name: "suppress a sole reader using only the restored source observation",
    witness: "OBS-restored-eligibility",
    transform: (source) =>
      replaceOnce(
        source,
        "if (l.v !== value || changed(l.S)) flush(l.S);",
        "if (l.v !== value) flush(l.S);",
      ),
  },
  {
    name: "replace earlier reads with the latest observation",
    witness: "OBS-multiple",
    transform: (source) =>
      replaceOnce(
        source,
        "  const c = sub.v as Link | undefined;",
        `  const c = sub.v as Link | undefined;
  if (c !== undefined) {
    for (let previous = sub.d; previous !== undefined; previous = previous.d) {
      if (previous.D === n) previous.v = n.v;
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
          `  let fn: unknown = e.v;
  try {
    fn = (e.g as () => unknown)();
  } finally {`,
          `  let fn: unknown = e.v;
  const previousObservation = e.d?.v;
  let succeeded = false;
  try {
    fn = (e.g as () => unknown)();
    succeeded = true;
  } finally {`,
        ),
        `      trim(e, last);
      if (e.f & F.M) repair(e);`,
        `      trim(e, last);
      if (!succeeded && (e.f & F.S) && e.d !== undefined) e.d.v = previousObservation;
      if (e.f & F.M) repair(e);`,
      ),
  },
  {
    name: "validate a clean computed on every read",
    witness: "COMP-clean-cache",
    transform: (source) =>
      replaceOnce(
        source,
        `export const get = <T>(node: Signal<T> | Computed<T>): T => {
  const n = node as unknown as Node;`,
        `export const get = <T>(node: Signal<T> | Computed<T>): T => {
  const n = node as unknown as Node;
  if (n.f & F.C) n.f |= F.M;`,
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
        `      e = undefined;
      error = thrown;`,
        `      e = undefined;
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
    transform: (source) => replaceOnce(source, "  if (e.o !== undefined) e = climb(e);", ""),
  },
  {
    name: "discard the previous cleanup when scheduler submission throws",
    witness: "SCHED-reject-resources",
    transform: (source) => replaceOnce(source, "  let fn: unknown = e.v;", "  let fn: unknown;"),
  },
  {
    name: "leave later computed dependencies marked after scheduler rejection",
    witness: "SCHED-reject-reachability",
    transform: (source) =>
      replaceOnce(
        source,
        "            repair(e);\n            throw error;",
        "            throw error;",
      ),
  },
];

// Transformation, compilation and imports are ordinary setup failures, never successful kills.
const faulty = await Promise.all(
  mutations.map(async (mutation) => ({
    name: mutation.name,
    witness: mutation.witness,
    api: await loadFullVariant(mutation.transform),
  })),
);

describe("public witnesses reject semantic mutations", () => {
  for (const mutation of faulty) {
    test(`${mutation.witness}: ${mutation.name}`, () => {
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

const firstError = await loadFullVariant((source) =>
  replaceOnce(source, "      error = thrown;", "      if (error === queue) error = thrown;"),
);

// Only marked, still-recorded dependencies are refreshed. This tests admissible demand timing;
// passing bounded witnesses does not certify this recursive experiment for deep graphs or speed.
const validateOldDependencies = await loadFullVariant((source) =>
  replaceOnce(
    source,
    "const changed = (n: Node): boolean => {",
    `const changed = (n: Node): boolean => {
  for (let edge = n.d; edge !== undefined; edge = edge.d) {
    if (edge.D.f & F.M) refresh(edge.D);
  }`,
  ),
);

// Extra records may change traversal work, but cannot conceal another unsatisfied observation.
// This is a bounded representation control, not a recommendation for its allocation costs.
const recordEveryRead = await loadFullVariant((source) =>
  replaceOnce(source, "  } else if (n.o !== runs) {", "  } else {"),
);

describe.each([
  ["first encountered error", firstError],
  ["validate old dependencies before comparing", validateOldDependencies],
  ["retain repeated-read records", recordEveryRead],
] as const)("permitted variant: %s", (_name, api) => {
  for (const witness of contracts) {
    test(witness.id, () => {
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
  const witness = contract("COMP-demand");
  const original = witness.run(full);
  const alternative = witness.run(validateOldDependencies);
  witness.check(original);
  witness.check(alternative);
  expect(original).not.toEqual(alternative);
});

test("FREEDOM-01: full and lite both deliver current values once in their sibling order", () => {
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
