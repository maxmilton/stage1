// The scheduled suite: what scheduledEffect() and scheduledSub() cost and save against the forms an
// app has without them. Columns are variants/*.ts (variants.ts; any not starting with `_` or `.`):
// on stage1 `effect` (effect() and sub() on every write: the base), `scheduled` (scheduledEffect()
// and scheduledSub()) and `composed` (the same windows from the public API); on stage1/lite
// `lite-sub` (lite's base), `lite-scheduled` and `lite-composed`. Lite columns run the sub, life
// and mem groups' sub cases only (`--cases=sub`). Every src/ import resolves into this tree, or
// into --root. Every bundle first calls prelude.ts (the app-state prelude).

import { TREE } from "../../tool/config.ts";
import type { Loaded, Suite } from "../../tool/suite.ts";
import { SUITES } from "./groups.ts";
import { sizeEntries } from "./size.ts";
import { ADAPTER, allVariants, unrunnable, variantFile, variantMeta } from "./variants.ts";

const entry = (
  variant: string,
  _loaded: Loaded,
  group: string,
  cases: string,
  na: string[],
): string => {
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
  name: "scheduled",
  groups: Object.fromEntries(Object.entries(SUITES).map(([group, { cases }]) => [group, cases])),
  defaults: { columns: ["effect", "scheduled", "composed"] },
  picks: [
    ["k1", "d1_k1"],
    ["k64", "d16_k64"],
    ["fan", "fan256_k1"],
    ["sub", "sub_k64"],
    ["create", "create_sub"],
  ],
  root: TREE,
  variants: allVariants,
  load: async (variant) => ({
    meta: await variantMeta(variant),
    na: unrunnable(await variantMeta(variant)),
  }),
  entry,
  prelude: `${import.meta.dir}/prelude.ts`,
  heapGroups: ["mem"],
  size: { entries: sizeEntries },
};
