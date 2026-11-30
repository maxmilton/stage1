// The click suite's size entries (tool/size.ts runs Bun → terser and → swc → brotli 11). A variant's
// library is the text of its file above the `// ── adapter ──` line, bundled from a virtual file
// next to the variant; the adapter is never bundled. Entries:
//   base    a list app on stage1/lite whose rows have a button and no handler
//   app     base plus a handler on each row's button, in the variant's form
//   lib     export { start, attach, mount } from the variant alone

// oxlint-disable node/no-sync -- reads a variant file once

import { readFileSync } from "node:fs";
import { TREE } from "../../tool/config.ts";
import type { SizeSet } from "../../tool/suite.ts";
import { variantFile, VARIANTS } from "./variants.ts";

const quote = JSON.stringify;
const MARKER = "// ── adapter ──";

const app = (imports: string, setup: string, row: string): string =>
  [
    `import { collect, h, list, set, signal, sub } from ${quote(`${TREE}/src/lite/index.ts`)};`,
    imports,
    'const view = h("<li><span></span><button></button></li>");',
    "const items = signal([]);",
    'const root = document.querySelector("ul");',
    setup,
    'sub(items, list(root, "id", (item) => {',
    "  const li = view.cloneNode(true);",
    '  const [label, button] = collect(li, "2:9");',
    "  label.textContent = item.label;",
    row,
    "  return li;",
    "}));",
    "fetch('/items').then((r) => r.json()).then((all) => set(items, all));",
  ].join("\n");

export const sizeEntries = (variant: string): Promise<SizeSet> => {
  const file = variantFile(variant);
  const text = readFileSync(file, "utf8");
  const at = text.indexOf(MARKER);
  if (at === -1) throw new Error(`${file}: no "${MARKER}" line`);
  const libPath = `${VARIANTS}/.size-lib-${variant}.ts`;
  const lib = `import { attach, mount, start } from ${quote(libPath)};`;
  return Promise.resolve({
    files: { [libPath]: text.slice(0, at) },
    entries: {
      base: app("", "", ""),
      app: app(
        lib,
        "start();\nmount(root);",
        "  attach(button, () => set(items, items.v.filter((other) => other !== item)));",
      ),
      lib: `export { attach, mount, start } from ${quote(libPath)};`,
    },
    info: "lib start, attach, mount",
  });
};

/** The adapter's mark (meta's `listens` field) must not reach a bundle. */
export const sizeSanity = (entry: string, variant: string, bunText: string): string | undefined =>
  /listens:/u.test(bunText) ? `${variant}: ${entry} holds adapter code (listens:)` : undefined;
