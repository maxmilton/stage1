import { TREE } from "../../tool/config.ts";
import type { Suite } from "../../tool/suite.ts";

const variants = ["base", "current", "lite", "linear", "original"];
const file = (name: string): string => {
  if (name === "current") return "stage1/src/reconcile.ts";
  if (name === "lite") return "stage1/src/lite/reconcile.ts";
  return `${import.meta.dir}/variants/${name}.ts`;
};
const cases = [
  "settings",
  "frontDelete",
  "middleDelete",
  "filter",
  "rolling",
  "dragEarlier",
  "dragLater",
  "transfer",
  "tail1",
  "tail32",
  "middle",
  "replace",
  "same",
  "update",
  "swap",
  "shuffle",
  "clear",
];
export const suite: Suite = {
  name: "reconcile",
  root: TREE,
  groups: { list: cases },
  defaults: { columns: variants, engines: ["chrome", "chrome-maglev"] },
  picks: cases.map((name) => [name, name]),
  variants: () => variants,
  load: () => Promise.resolve({ meta: {}, na: new Set<string>() }),
  entry: (variant, _loaded, _group, pattern) => `
    import { list } from ${JSON.stringify(file(variant))};
    import { listGroup } from ${JSON.stringify(`${import.meta.dir}/cases.ts`)};
    globalThis.benchLoaded = performance.now();
    try { globalThis.benchReport(listGroup(list,${JSON.stringify(cases.filter((name) => new RegExp(pattern, "u").test(name)))})); }
    catch(e) { globalThis.benchReport([],String(e.stack)); }`,
  size: {
    entries: (variant) =>
      Promise.resolve({
        files: {},
        info: "Production keyed list",
        entries: {
          list: `export {list} from ${JSON.stringify(file(variant))}`,
          settings: `import {list} from ${JSON.stringify(file(variant))}; export const mount = parent => list(parent,"name",item=>document.createTextNode(item.name))`,
          app: `import {list} from ${JSON.stringify(file(variant))}; export const mount = parent => list(parent,"id",item=>document.createTextNode(item.label),(node,item)=>node.data=item.label,node=>node.dispose())`,
        },
      }),
  },
};
