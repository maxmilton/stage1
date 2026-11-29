// The transaction suite: what stage1's staged writes cost (src/composables/transaction.ts) against
// the designs weighed with them and a plain batch. Columns are variants/*.ts (variants/README.md):
// `transaction` (stage1's, the base), `flat` (one interleaved array), `map` (a Map per handle),
// `eager` (writes at once, undone on a throw) and `batch` (writes at once, kept on a throw), and on
// stage1/lite `lite-transaction` (lite's base) and `lite-batch`. Every src/ import resolves into
// this tree, or into --root. Every bundle first calls prelude.ts (the app-state prelude).

import { TREE } from "../../tool/config.ts";
import type { Suite } from "../../tool/suite.ts";
import { GROUPS, STAGE1_ONLY } from "./groups.ts";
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
  name: "transaction",
  groups: Object.fromEntries(Object.entries(GROUPS).map(([group, { cases }]) => [group, cases])),
  defaults: { columns: ["transaction", "flat", "map", "eager", "batch"] },
  picks: [
    ["write", "write_8"],
    ["abort", "abort_8"],
    ["savepoint", "nest_ok_8"],
    ["publish", "pub_each_8"],
  ],
  root: TREE,
  variants: allVariants,
  load: async (variant) => {
    const meta = await variantMeta(variant);
    return { meta, na: new Set(meta.tier === "lite" ? STAGE1_ONLY : []) };
  },
  entry,
  prelude: `${import.meta.dir}/prelude.ts`,
  size: { entries: sizeEntries, sanity: sizeSanity },
};
