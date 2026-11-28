// The lease suite's size entries for the tool's `size` command (tool/size.ts runs Bun → terser and
// → swc → brotli 11). A variant's library is the text of its file above the `// ── adapter ──` line,
// bundled from a virtual file next to the variant; the adapter is never bundled. Entries (FULL =
// src/signal.ts, LIB = the variant's library):
//   base    export { signal, get, set, effect, scope, defer, dispose } from FULL
//   lease   export { lease } from LIB (no signals)
//   scope   base + export { leaseScope } from LIB
//   app     a provider, a leased generation (a computed and an effect) and a consumer view that
//           holds it with defer(acquire()) and renders a stable signal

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
    `import { computed, defer, effect, get, scope, set, signal } from ${quote(FULL)};`,
    `import { leaseScope } from ${quote(libPath)};`,
    "const provider = scope(() => {});",
    "const input = signal(0);",
    "const output = signal(0);",
    "const acquire = leaseScope(provider, () => {",
    "  const doubled = computed(() => get(input) * 2);",
    "  effect(() => { set(output, get(doubled)); });",
    "});",
    "export const view = (node) => scope(() => {",
    "  defer(acquire());",
    "  effect(() => { node.textContent = get(output); });",
    "  node.oninput = (event) => { set(input, Number(event.target.value)); };",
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
      lease: `export { lease } from ${quote(libPath)};`,
      scope: `${BASE}\nexport { leaseScope } from ${quote(libPath)};`,
      app: app(libPath),
    },
    info: "lib lease, leaseScope",
  });
};

/** The adapter's mark (meta's field name) must not reach a bundle. */
export const sizeSanity = (entry: string, variant: string, bunText: string): string | undefined =>
  /shared:/u.test(bunText) ? `${variant}: ${entry} holds adapter code (shared:)` : undefined;
