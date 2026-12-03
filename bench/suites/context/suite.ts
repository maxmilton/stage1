// The context suite: what stage1's context, provide and inject (src/signal.ts) cost against the
// designs weighed with them. Variants are defined in variants/*.ts (variants/README.md): `inject` (stage1's,
// the base), `hasfirst` (has() before get()), `inlined` (the owner walk inlined), storage
// alternatives (`sentinel`,
// `unboxed`, `counted`, `map`, `indexed`, `arrays`) and `none` (no context: the floor of the provide
// and mem groups). Every src/ import resolves into this tree, or into --root. Every bundle first
// calls prelude.ts (the app-state prelude).

import { TREE } from "../../tool/config.ts";
import { adapterEntry, type Suite } from "../../tool/suite.ts";
import { GROUPS } from "./groups.ts";
import { sizeEntries, sizeSanity } from "./size.ts";
import { ADAPTER, allVariants, unrunnable, variantFile, variantMeta } from "./variants.ts";

export const suite: Suite = {
  name: "context",
  groups: Object.fromEntries(Object.entries(GROUPS).map(([group, { cases }]) => [group, cases])),
  defaults: { columns: ["inject", "hasfirst", "inlined", "sentinel", "none"] },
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
  entry: adapterEntry(ADAPTER, variantFile, `${import.meta.dir}/cases.ts`),
  prelude: `${import.meta.dir}/prelude.ts`,
  heapGroups: ["mem"],
  size: { entries: sizeEntries, sanity: sizeSanity },
};
