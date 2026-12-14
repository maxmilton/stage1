// The when suite: what a one-shot reactive condition costs in each form stage1 can write it
// (src/composables/when.ts, the designs weighed with it, and the lite tiers' recipe, README
// "One-shot conditions"). Variants are defined in variants/*.ts (variants.ts; any not starting with `_` or
// `.`): `when` (stage1's: the base), the other predicate forms, the source forms using `sub()`, and lite's
// (`--cases` without the multi and owned groups, which are n/a there). Every src/ import resolves
// into this tree, or into --root. Every bundle first calls prelude.ts (the app-state prelude).

import { TREE } from "../../tool/config.ts";
import type { LoadedVariant, Suite } from "../../tool/suite.ts";
import { GROUPS } from "./groups.ts";
import { sizeEntries, sizeSanity } from "./size.ts";
import { ADAPTER, allVariants, variantFile, variantMeta, variantNa } from "./variants.ts";

const entry = (
  variant: string,
  _loaded: LoadedVariant,
  group: string,
  cases: string,
  na: string[],
): string => {
  const fn = `${group}Group`;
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
    `const run = () => { rows = ${fn}(api, (name) => cases.test(name) && !skip.has(name)); };`,
    `try { if (scope && ${quote(group)} !== "owned") drop(scope(run)); else run(); }`,
    "catch (error) { log.push(String(error?.stack ?? error)); }",
    `globalThis.benchReport(rows, log.length > 0 ? log.join("\\n") : undefined);`,
  ].join("\n");
};

export const suite: Suite = {
  name: "when",
  groups: Object.fromEntries(Object.entries(GROUPS).map(([group, { cases }]) => [group, cases])),
  defaults: { columns: ["when", "self", "restore", "guarded", "sub"] },
  picks: [
    ["now", "now_1000"],
    ["later", "later_1000"],
    ["cycle", "cycle"],
    ["after", "after1_k64"],
    ["owned", "cycle_owned"],
  ],
  root: TREE,
  variants: allVariants,
  load: async (variant) => ({ meta: await variantMeta(variant), na: await variantNa(variant) }),
  entry,
  prelude: `${import.meta.dir}/prelude.ts`,
  heapGroups: ["mem"],
  size: { entries: sizeEntries, sanity: sizeSanity },
};
