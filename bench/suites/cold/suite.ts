// The cold suite: a graph of computeds that consumers open and close, under each lifetime strategy
// (columns, variants/*.ts: variants/README.md): `lease` (a leaseScope generation, disposed while no
// consumer is open: the base) and `persistent` (built once and kept). Research columns of other
// libraries (Preact's cold computeds) run from outside this repo through BENCH_VARIANTS. Every src/
// import resolves into this tree, or into --root. Every bundle first calls prelude.ts.

import { TREE } from "../../tool/config.ts";
import type { Suite } from "../../tool/suite.ts";
import { GROUPS } from "./groups.ts";
import { ADAPTER, allVariants, variantFile, variantMeta } from "./variants.ts";

const entry = (variant: string, _loaded: unknown, group: string, cases: string, na: string[]) => {
  const fn = `${group}Suite`;
  const quote = JSON.stringify;
  return [
    `import { ${ADAPTER.join(", ")} } from ${quote(variantFile(variant))};`,
    `import { ${fn} } from ${quote(`${import.meta.dir}/cases.ts`)};`,
    "globalThis.benchLoaded = performance.now();",
    `const api = { ${ADAPTER.join(", ")} };`,
    `const cases = new RegExp(${quote(cases)}, "u");`,
    `const skip = new Set(${quote(na)});`,
    "const log = [];",
    "let rows = [];",
    `try { rows = ${fn}(api, (name) => cases.test(name) && !skip.has(name)); }`,
    "catch (error) { log.push(String(error?.stack ?? error)); }",
    `globalThis.benchReport(rows, log.length > 0 ? log.join("\\n") : undefined);`,
  ].join("\n");
};

export const suite: Suite = {
  name: "cold",
  groups: Object.fromEntries(Object.entries(GROUPS).map(([group, { cases }]) => [group, cases])),
  defaults: { columns: ["lease", "persistent"] },
  picks: [
    ["inactive", "inactive_layered"],
    ["active", "active_layered"],
    ["shared", "shared_m100"],
    ["churn", "churn_layered"],
  ],
  root: TREE,
  variants: allVariants,
  load: async (variant) => ({ meta: await variantMeta(variant), na: new Set<string>() }),
  entry,
  prelude: `${import.meta.dir}/prelude.ts`,
  heapGroups: ["mem"],
};
