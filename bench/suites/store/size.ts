// The store suite's size entries: the earlier store harness's method, unchanged, as entries for
// the tool's `size` command (tool/size.ts runs Bun → terser and → swc → brotli 11).
// A variant's library is the text of its file above the `// ── adapter ──` line, bundled from a
// virtual file next to the variant (its relative imports resolve as in the real file); the adapter
// is never bundled. Entries (FULL = src/signal.ts, LIB = the variant's library):
//   base      export { signal, get, set, effect } from FULL
//   lib       base + export { <creation export> } from LIB
//   lib+sig   lib + export { <signal access exports> } from LIB
//   app4      a component (only `view` exported) on one 4-key state { count, label, open, total }:
//   app32     4 / 32 sites, site i on key i % 4: an effect reading the key into nodes[i] and an
//             input handler writing it, in the form's syntax

// oxlint-disable node/no-sync -- reads a variant file once

import { readFileSync } from "node:fs";
import { TREE } from "../../tool/config.ts";
import type { SizeSet } from "../../tool/suite.ts";
import { type Form, variantFile, variantMeta, VARIANTS } from "./variants.ts";

/** This tree's core; bundle.ts's root plugin resolves it into the run's root. */
const FULL = `${TREE}/src/signal.ts`;
const MARKER = "// ── adapter ──";
const quote = JSON.stringify;

/** The creation export per form. */
const CREATE: Record<Form, string | undefined> = {
  store: "store",
  legacy: "store",
  model: "model",
  class: undefined,
  signals: undefined,
};

const BASE = `export { signal, get, set, effect } from ${quote(FULL)};`;
const KEYS = ["count", "label", "open", "total"] as const;
const INIT: Record<(typeof KEYS)[number], string> = {
  count: "0",
  label: '""',
  open: "false",
  total: "0",
};
const LITERAL = `{ ${KEYS.map((key) => `${key}: ${INIT[key]}`).join(", ")} }`;

/** The app entry for `form` with `sites` read+write sites. */
const app = (form: Form, libPath: string, sites: number): string => {
  const signals = form === "signals";
  const read = (key: string): string => (signals ? `get(s.${key})` : `s.${key}`);
  const write = (key: string, value: string): string =>
    signals ? `set(s.${key}, ${value})` : `s.${key} = ${value}`;
  const imports: string[] = [];
  let make: string;
  if (form === "model") {
    imports.push(
      `import { effect } from ${quote(FULL)};`,
      `import { model } from ${quote(libPath)};`,
      `const State = model(${LITERAL});`,
    );
    // The full literal again: valid whether instances take a partial init or a whole one
    make = `State(${LITERAL})`;
  } else if (form === "class") {
    imports.push(
      `import { effect, get, set, signal } from ${quote(FULL)};`,
      "class State {",
      ...KEYS.map((key) => `  $${key} = signal(${INIT[key]});`),
      ...KEYS.flatMap((key) => [
        `  get ${key}() { return get(this.$${key}); }`,
        `  set ${key}(value) { set(this.$${key}, value); }`,
      ]),
      "}",
    );
    make = "new State()";
  } else if (signals) {
    imports.push(`import { effect, get, set, signal } from ${quote(FULL)};`);
    make = `{ ${KEYS.map((key) => `${key}: signal(${INIT[key]})`).join(", ")} }`;
  } else {
    imports.push(
      `import { effect } from ${quote(FULL)};`,
      `import { store } from ${quote(libPath)};`,
    );
    make = `store(${LITERAL})`;
  }
  const body = Array.from({ length: sites }, (_, index) => {
    const key = KEYS[index % KEYS.length];
    return [
      `  effect(() => { nodes[${index}].textContent = ${read(key)}; });`,
      `  nodes[${index}].oninput = (event) => { ${write(key, "event.target.value")}; };`,
    ];
  }).flat();
  return [
    ...imports,
    "export const view = (nodes) => {",
    `  const s = ${make};`,
    ...body,
    "  return s;",
    "};",
  ].join("\n");
};

export const sizeEntries = async (variant: string): Promise<SizeSet> => {
  const file = variantFile(variant);
  const text = readFileSync(file, "utf8");
  // No marker: no library (the whole file is adapter; a store/model/legacy form then fails below)
  const at = text.indexOf(MARKER);
  const libText = at === -1 ? "" : text.slice(0, at);
  const { form } = await variantMeta(variant);
  const { exports } = new Bun.Transpiler({ loader: "ts" }).scan(libText);
  const create = CREATE[form];
  if (create !== undefined && !exports.includes(create))
    throw new Error(`${file}: form ${form} but no \`${create}\` export above "${MARKER}"`);
  const signalAccess = exports.filter((name) => name !== create).toSorted();
  const libPath = `${VARIANTS}/.size-lib-${variant}.ts`;
  const lib = create === undefined ? BASE : `${BASE}\nexport { ${create} } from ${quote(libPath)};`;
  return {
    files: { [libPath]: libText },
    entries: {
      base: BASE,
      lib,
      "lib+sig":
        signalAccess.length === 0
          ? lib
          : `${lib}\nexport { ${signalAccess.join(", ")} } from ${quote(libPath)};`,
      app4: app(form, libPath, 4),
      app32: app(form, libPath, 32),
    },
    info: `${form}: lib ${create ?? "(none)"}, signal access ${signalAccess.join(", ") || "(none)"}`,
  };
};

/** The adapter's marks (init16's last key, meta's field names) must not reach lib+sig. */
export const sizeSanity = (entry: string, variant: string, bunText: string): string | undefined =>
  entry === "lib+sig" && /k15|tracked|signalOf:/u.test(bunText)
    ? `${variant}: lib+sig holds adapter code (k15, tracked or signalOf:)`
    : undefined;
