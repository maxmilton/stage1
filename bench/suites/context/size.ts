// The context suite's size entries for the tool's `size` command (tool/size.ts runs Bun → terser and
// → swc → brotli 11). A variant's library is the text of its file above the `// ── adapter ──` line,
// bundled from a virtual file next to the variant; the adapter is never bundled. Entries (FULL =
// src/signal.ts, LIB = the variant's library):
//   base   export { signal, get, set, effect, scope, defer, dispose } from FULL
//   lib    export { context, provide, inject } from LIB (no signals)
//   app    a theme signal provided on an app scope and a view that injects it in a scope of its own
//          and shows it in an effect
//   plain  the same app without context: the view takes the signal as an argument

// oxlint-disable node/no-sync -- reads a variant file once

import { readFileSync } from "node:fs";
import { TREE } from "../../tool/config.ts";
import type { SizeSet } from "../../tool/suite.ts";
import { variantFile, VARIANTS } from "./variants.ts";

const FULL = `${TREE}/src/signal.ts`;
const MARKER = "// ── adapter ──";
const quote = JSON.stringify;

const BASE = `export { signal, get, set, effect, scope, defer, dispose } from ${quote(FULL)};`;

const app = (libPath: string): string =>
  [
    `import { effect, get, scope, set, signal } from ${quote(FULL)};`,
    `import { context, inject, provide } from ${quote(libPath)};`,
    "const Theme = context();",
    "export const view = (node) => scope(() => {",
    "  const theme = inject(Theme);",
    "  effect(() => { node.className = get(theme); });",
    "});",
    "export const app = (root) => scope(() => {",
    '  const theme = signal("dark");',
    "  provide(Theme, theme);",
    "  view(root.firstChild);",
    '  root.onclick = () => { set(theme, get(theme) === "dark" ? "light" : "dark"); };',
    "});",
  ].join("\n");

const PLAIN = [
  `import { effect, get, scope, set, signal } from ${quote(FULL)};`,
  "export const view = (node, theme) => scope(() => {",
  "  effect(() => { node.className = get(theme); });",
  "});",
  "export const app = (root) => scope(() => {",
  '  const theme = signal("dark");',
  "  view(root.firstChild, theme);",
  '  root.onclick = () => { set(theme, get(theme) === "dark" ? "light" : "dark"); };',
  "});",
].join("\n");

export const sizeEntries = (variant: string): Promise<SizeSet> => {
  const file = variantFile(variant);
  const text = readFileSync(file, "utf8");
  const at = text.indexOf(MARKER);
  if (at === -1) throw new Error(`${file}: no "${MARKER}" line`);
  const libPath = `${VARIANTS}/.size-lib-${variant}.ts`;
  return Promise.resolve({
    files: { [libPath]: text.slice(0, at) },
    entries: {
      base: BASE,
      lib: `export { context, provide, inject } from ${quote(libPath)};`,
      app: app(libPath),
      plain: PLAIN,
    },
    info: "lib context, provide, inject",
  });
};

/** The adapter's mark (meta's field name) must not reach a bundle. */
export const sizeSanity = (entry: string, variant: string, bunText: string): string | undefined =>
  /lookup:/u.test(bunText) ? `${variant}: ${entry} holds adapter code (lookup:)` : undefined;
