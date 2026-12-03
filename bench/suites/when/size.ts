// The when suite's size entries (tool/size.ts runs Bun → terser and → swc → brotli 11). A variant's
// library is the text of its file above the `// ── adapter ──` line, bundled from a virtual file
// next to the variant; the adapter is never bundled. Entries, N bindings each a signal shown in a
// node and set by its click handler (TIER = the variant's tier, src/signal.ts or src/lite/signal.ts):
//   base   1 binding shown by an effect (lite: a subscription): no condition, the app the others add to
//   one    1 binding with a one-shot condition only (no effect): what the condition pulls in
//   app1   base plus the binding's condition, in the variant's form
//   app8   8 such bindings
// The predicate form writes `when(() => get(s) > 0, fn)`, the source form `whenSource(s, (v) => v
// > 0, fn)`. `size` takes the entries' shape from each variant's meta: list one tier at a time.

// Bindings are numbered `i`, as the entries name their signals (s0, s1, …)
// oxlint-disable node/no-sync id-length -- reads a variant file once

import { readFileSync } from "node:fs";
import { TREE } from "../../tool/config.ts";
import type { SizeSet } from "../../tool/suite.ts";
import { variantFile, variantMeta, VARIANTS } from "./variants.ts";

const quote = JSON.stringify;
const MARKER = "// ── adapter ──";

const condition = (form: "predicate" | "source", i: number): string =>
  form === "predicate"
    ? `when(() => get(s${i}) > 0, () => { nodes[${i}].textContent = "ready"; });`
    : `whenSource(s${i}, (v) => v > 0, () => { nodes[${i}].textContent = "ready"; });`;

const view = (
  head: string,
  count: number,
  bind: ((i: number) => string)[],
  owned: boolean,
): string =>
  [
    head,
    owned ? "export const view = (nodes) => scope(() => {" : "export const view = (nodes) => {",
    ...Array.from({ length: count }, (_, i) => [
      `  const s${i} = signal(0);`,
      ...bind.map((line) => `  ${line(i)}`),
      `  nodes[${i}].onclick = () => { set(s${i}, get(s${i}) + 1); };`,
    ]).flat(),
    owned ? "});" : "};",
  ].join("\n");

export const sizeEntries = async (variant: string): Promise<SizeSet> => {
  const meta = await variantMeta(variant);
  const file = variantFile(variant);
  const text = readFileSync(file, "utf8");
  const at = text.indexOf(MARKER);
  if (at === -1) throw new Error(`${file}: no "${MARKER}" line`);
  const libPath = `${VARIANTS}/.size-lib-${variant}.ts`;
  const tier = quote(`${TREE}/src/${meta.tier === "lite" ? "lite/" : ""}signal.ts`);
  const fn = meta.form === "predicate" ? "when" : "whenSource";
  const runnerApi = meta.tier === "lite" ? "sub" : "effect";
  const show =
    meta.tier === "lite"
      ? (i: number): string => `sub(s${i}, (v) => { nodes[${i}].className = String(v); });`
      : (i: number): string => `effect(() => { nodes[${i}].className = String(get(s${i})); });`;
  const cond = (i: number): string => condition(meta.form, i);
  const lib = `import { ${fn} } from ${quote(libPath)};`;
  const owned = meta.tier === "stage1";
  const scopeImport = owned ? "scope, " : "";
  const app = `import { ${scopeImport}${runnerApi}, get, set, signal } from ${tier};\n${lib}`;
  return {
    files: { [libPath]: text.slice(0, at) },
    entries: {
      base: view(
        `import { ${scopeImport}${runnerApi}, get, set, signal } from ${tier};`,
        1,
        [show],
        owned,
      ),
      one: view(
        `import { ${scopeImport}get, set, signal } from ${tier};\n${lib}`,
        1,
        [cond],
        owned,
      ),
      app1: view(app, 1, [show, cond], owned),
      app8: view(app, 8, [show, cond], owned),
    },
    info: `${meta.tier}, ${meta.form} form (${fn})`,
  };
};

/** The adapter's mark (meta's `form` field) must not reach a bundle. */
export const sizeSanity = (entry: string, variant: string, bunText: string): string | undefined =>
  /form:/u.test(bunText) ? `${variant}: ${entry} holds adapter code (form:)` : undefined;
