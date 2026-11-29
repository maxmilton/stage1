// The context suite: what stage1's context, provide and inject (src/signal.ts) cost against the
// designs weighed with them. Columns are variants/*.ts (variants/README.md): `inject` (stage1's,
// the base), `hasfirst` (has() before get()), `boxed` (the owner walk as a call to ownerOf), storage
// alternatives (`sentinel`,
// `unboxed`, `counted`, `map`, `indexed`, `arrays`) and `none` (no context: the floor of the provide
// and mem groups). Every src/ import resolves into this tree, or into --root. Every bundle first
// calls prelude.ts (the app-state prelude).

import { TREE } from "../../tool/config.ts";
import type { Suite } from "../../tool/suite.ts";
import { GROUPS } from "./groups.ts";
import { sizeEntries, sizeSanity } from "./size.ts";
import { ADAPTER, allVariants, unrunnable, variantFile, variantMeta } from "./variants.ts";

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
  name: "context",
  groups: Object.fromEntries(Object.entries(GROUPS).map(([group, { cases }]) => [group, cases])),
  defaults: { columns: ["inject", "hasfirst", "boxed", "sentinel", "none"] },
  picks: [
    ["parent", "parent"],
    ["up8", "up8"],
    ["width", "w1000_oldest"],
    ["mount", "mount"],
    ["rerun", "rerun"],
  ],
  root: TREE,
  variants: allVariants,
  load: async (variant) => {
    const meta = await variantMeta(variant);
    return { meta, na: unrunnable(meta) };
  },
  entry,
  prelude: `${import.meta.dir}/prelude.ts`,
  heapGroups: ["mem"],
  size: { entries: sizeEntries, sanity: sizeSanity },
};
