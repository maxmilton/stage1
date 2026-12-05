// The transaction suite: what stage1's staged writes cost (src/composables/transaction.ts) against
// the designs weighed with them and a plain batch. Variants are defined in variants/*.ts (variants/README.md):
// `transaction` (stage1's, the base), `flat` (one interleaved array), `map` (a Map per handle),
// `eager` (writes at once, undone on a throw) and `batch` (writes at once, kept on a throw), and on
// stage1/lite `lite-transaction` (lite's base) and `lite-batch`. Every src/ import resolves into
// this tree, or into --root. Every bundle first calls prelude.ts (the app-state prelude).

import { TREE } from "../../tool/config.ts";
import { adapterEntry, type Suite } from "../../tool/suite.ts";
import { GROUPS, STAGE1_ONLY } from "./groups.ts";
import { sizeEntries, sizeSanity } from "./size.ts";
import { ADAPTER, allVariants, variantFile, variantMeta } from "./variants.ts";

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
    const na = [
      ...(meta.tier === "lite" ? STAGE1_ONLY : []),
      ...(meta.errdefer ? [] : GROUPS.errdefer.cases),
    ];
    return { meta, na: new Set(na) };
  },
  entry: adapterEntry(ADAPTER, variantFile, `${import.meta.dir}/cases.ts`),
  prelude: `${import.meta.dir}/prelude.ts`,
  size: { entries: sizeEntries, sanity: sizeSanity },
};
