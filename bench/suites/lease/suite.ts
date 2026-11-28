// The lease suite: what stage1's shared lifetimes cost (src/composables/lease.ts, src/composables/lease-scope.ts) against the
// designs weighed with them. Columns are variants/*.ts (variants/README.md): `lease` (stage1's, the
// base), `idempotent` (a release closure per acquisition), `direct` (leaseScope as one counter) and
// `noshare` (a generation per acquisition). Every src/ import resolves into this tree, or into
// --root. Every bundle first calls prelude.ts (the app-state prelude).

import { TREE } from "../../tool/config.ts";
import type { Suite } from "../../tool/suite.ts";
import { GROUPS } from "./groups.ts";
import { sizeEntries, sizeSanity } from "./size.ts";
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
  name: "lease",
  groups: Object.fromEntries(Object.entries(GROUPS).map(([group, { cases }]) => [group, cases])),
  defaults: { columns: ["lease", "idempotent", "direct", "noshare"] },
  picks: [
    ["acquire", "acquire_running"],
    ["consumer", "consumer_defer"],
    ["generation", "generation"],
    ["shared", "shared_m100"],
  ],
  root: TREE,
  variants: allVariants,
  load: async (variant) => ({ meta: await variantMeta(variant), na: new Set<string>() }),
  entry,
  prelude: `${import.meta.dir}/prelude.ts`,
  heapGroups: ["mem"],
  size: { entries: sizeEntries, sanity: sizeSanity },
};
