// The table suite's size entries (tool/size.ts runs Bun → terser and → swc → brotli 11): what
// js-framework-benchmark's app ships on the variant's tier, imported from the tier's package entry.
// Entries:
//   app    the table: an items signal, the keyed list subscribed to it, rows cloned from a filled
//          template, and a setter for the actions to call

import { TREE } from "../../tool/config.ts";
import type { SizeSet } from "../../tool/suite.ts";

/** Variant -> [its package entry, the export apps import it as]. */
const PATHS: Record<string, [path: string, name: string]> = {
  full: ["src/index.ts", "stage1"],
  semilite: ["src/semilite/index.ts", "stage1/semilite"],
  lite: ["src/lite/index.ts", "stage1/lite"],
  ultralite: ["src/ultralite/index.ts", "stage1/ultralite"],
};

export const sizeEntries = (variant: string): Promise<SizeSet> => {
  const tier = PATHS[variant] as [path: string, name: string] | undefined;
  if (tier === undefined)
    return Promise.reject(new Error(`No size entry for variant ${variant} (size.ts PATHS)`));
  const [path, name] = tier;
  return Promise.resolve({
    files: {},
    entries: {
      app: [
        `import { h, list, set, signal, sub } from ${JSON.stringify(`${TREE}/${path}`)};`,
        "const view = h('<tr><td>0</td><td><a>x</a></td><td><a><span></span></a></td><td></td></tr>');",
        "const id = view.firstChild.firstChild;",
        "const label = view.childNodes[1].firstChild.firstChild;",
        "const items = signal([]);",
        'sub(items, list(document.querySelector("tbody"), "id", (item) => {',
        "  id.data = String(item.id);",
        "  label.data = item.label;",
        "  return view.cloneNode(true);",
        "}, (tr, item) => { tr.childNodes[1].firstChild.firstChild.data = item.label; }));",
        "export const show = (next) => set(items, next);",
      ].join("\n"),
    },
    info: `${name} (${path})`,
  });
};
