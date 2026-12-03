// The click suite: what click handling costs through stage1's `handleClick` (src/events.ts) and
// without it, from setting a handler to a click reaching it. Variants are defined in variants/*.ts
// (variants/README.md): `document` (one listener on the page, as apps write it: the base), the other
// places to listen, direct listeners, and the dispatchers weighed with stage1's. The only suite that
// needs a DOM: page engines only, so it names its own default engines. Every src/ import resolves into
// this tree, or into --root. Every bundle first calls prelude.ts (the app-state prelude).

import { TREE } from "../../tool/config.ts";
import type { LoadedVariant, Suite } from "../../tool/suite.ts";
import { GROUPS, unrunnable } from "./groups.ts";
import { sizeEntries, sizeSanity } from "./size.ts";
import { ADAPTER, allVariants, variantFile, variantMeta } from "./variants.ts";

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
    "try {",
    'if (typeof document === "undefined") throw new Error("no DOM: the click suite runs on page engines only (--engines=chrome,…)");',
    `rows = ${fn}(api, (name) => cases.test(name) && !skip.has(name));`,
    "} catch (error) { log.push(String(error?.stack ?? error)); }",
    `globalThis.benchReport(rows, log.length > 0 ? log.join("\\n") : undefined);`,
  ].join("\n");
};

export const suite: Suite = {
  name: "click",
  groups: Object.fromEntries(Object.entries(GROUPS).map(([group, { cases }]) => [group, cases])),
  defaults: {
    columns: ["document", "root", "onclick", "listener"],
    engines: ["chrome", "chrome-maglev"],
  },
  picks: [
    ["attach", "attach"],
    ["hit", "event_hit3"],
    ["outside", "event_outside"],
    ["rows", "rows"],
    ["widget", "widget"],
    ["cart", "cart"],
  ],
  root: TREE,
  variants: allVariants,
  load: async (variant) => {
    const meta = await variantMeta(variant);
    return { meta, na: unrunnable(meta) };
  },
  entry,
  prelude: `${import.meta.dir}/prelude.ts`,
  size: { entries: sizeEntries, sanity: sizeSanity },
};
