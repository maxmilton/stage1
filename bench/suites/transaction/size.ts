// The transaction suite's size entries for the tool's `size` command (tool/size.ts runs Bun → terser
// and → swc → brotli 11). A variant's library is the text of its file above the `// ── adapter ──`
// line, bundled from a virtual file next to the variant; the adapter is never bundled. Entries
// (CORE = the tier the library imports: src/signal.ts, or src/lite/signal.ts; LIB = the library):
//   base   export { signal, get, set, batch, <runner> } from CORE (runner: `effect`, or lite's `sub`)
//   lib    base + export { transaction } from LIB
//   app    a form of three fields: an input stages a field and a total, a check throws on a bad
//          total, an optional discount runs in a savepoint, and the runner renders the total

// oxlint-disable node/no-sync -- reads a variant file once

import { readFileSync } from "node:fs";
import { TREE } from "../../tool/config.ts";
import type { SizeSet } from "../../tool/suite.ts";
import { variantFile, VARIANTS } from "./variants.ts";

const FULL = `${TREE}/src/signal.ts`;
const LITE = `${TREE}/src/lite/signal.ts`;
const MARKER = "// ── adapter ──";
const quote = JSON.stringify;

const base = (lite: boolean): string =>
  `export { signal, get, set, batch, ${lite ? "sub" : "effect"} } from ${quote(lite ? LITE : FULL)};`;

const app = (libPath: string, lite: boolean): string =>
  [
    lite
      ? `import { signal, sub } from ${quote(LITE)};`
      : `import { effect, get, signal } from ${quote(FULL)};`,
    `import { transaction } from ${quote(libPath)};`,
    "const fields = [signal(0), signal(0), signal(0)];",
    "const total = signal(0);",
    "export const edit = (index, value, discount) => transaction((tx) => {",
    "  tx.set(fields[index], value);",
    "  let sum = 0;",
    "  for (const field of fields) sum += tx.get(field);",
    "  if (sum > 1000) throw new RangeError('over the limit');",
    "  tx.set(total, sum);",
    "  if (discount) {",
    "    try { tx.transaction((inner) => { inner.set(total, discount(inner.get(total))); }); }",
    "    catch {}",
    "  }",
    "  return tx.get(total);",
    "});",
    lite
      ? "export const view = (node) => sub(total, (value) => { node.textContent = value; });"
      : "export const view = (node) => effect(() => { node.textContent = get(total); });",
  ].join("\n");

export const sizeEntries = (variant: string): Promise<SizeSet> => {
  const file = variantFile(variant);
  const text = readFileSync(file, "utf8");
  const at = text.indexOf(MARKER);
  if (at === -1) throw new Error(`${file}: no "${MARKER}" line`);
  const lib = text.slice(0, at);
  const lite = lib.includes("stage1/src/lite/");
  const libPath = `${VARIANTS}/.size-lib-${variant}.ts`;
  return Promise.resolve({
    files: { [libPath]: lib },
    entries: {
      base: base(lite),
      lib: `${base(lite)}\nexport { transaction } from ${quote(libPath)};`,
      app: app(libPath, lite),
    },
    info: "lib transaction",
  });
};

/** The adapter's mark (meta's field name) must not reach a bundle. */
export const sizeSanity = (entry: string, variant: string, bunText: string): string | undefined =>
  /staged:/u.test(bunText) ? `${variant}: ${entry} holds adapter code (staged:)` : undefined;
