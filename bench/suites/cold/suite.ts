// The cold suite: a graph of computeds that consumers open and close, under each lifetime strategy
// (columns, variants/*.ts: variants/README.md): `lease` (a leaseScope generation, disposed while no
// consumer is open: the base) and `persistent` (built once and kept). Research columns of other
// libraries (Preact's cold computeds) run from outside this repo through BENCH_VARIANTS. Every src/
// import resolves into this tree, or into --root. Every bundle first calls prelude.ts.

import { TREE } from "../../tool/config.ts";
import { adapterEntry, type Suite } from "../../tool/suite.ts";
import { GROUPS } from "./groups.ts";
import { ADAPTER, allVariants, variantFile, variantMeta } from "./variants.ts";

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
  entry: adapterEntry(ADAPTER, variantFile, `${import.meta.dir}/cases.ts`),
  prelude: `${import.meta.dir}/prelude.ts`,
  heapGroups: ["mem"],
};
