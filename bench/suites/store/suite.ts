// The store suite (the earlier store harness, ported as the tool's first client): how fast app
// state reads, writes and tracks in each form stage1 offers. Columns are variants/*.ts
// (variants.ts; any not starting with `_` or `.`): `signals` (a record of signals, get/set),
// `klass` (a hand-written class, the README recipe) and `reactive` (the removed reactive()). That
// harness's groups and cases, unchanged. Every src/ import resolves into this tree, or into
// --root. Every bundle first calls prelude.ts (the app-state prelude); --no-prelude leaves it out,
// as that harness's bundles were.

import { TREE } from "../../tool/config.ts";
import type { LoadedVariant, Suite } from "../../tool/suite.ts";
import { GROUPS } from "./groups.ts";
import { sizeEntries, sizeSanity } from "./size.ts";
import {
  ADAPTER,
  allVariants,
  formFile,
  type Meta,
  unrunnable,
  variantFile,
  variantMeta,
} from "./variants.ts";

const FORM_EXPORTS = ["readB", "writeA", "writeB", "writeC", "writeD"];

/** The earlier store harness's entry source, unchanged but for the cases path. */
const entry = (
  variant: string,
  { meta }: LoadedVariant,
  group: string,
  cases: string,
  na: string[],
): string => {
  const fn = `${group}Suite`;
  const quote = JSON.stringify;
  return [
    `import { ${ADAPTER.join(", ")} } from ${quote(variantFile(variant))};`,
    `import { ${FORM_EXPORTS.join(", ")} } from ${quote(formFile((meta as Meta).form))};`,
    `import { ${fn} } from ${quote(`${import.meta.dir}/cases.ts`)};`,
    "globalThis.benchLoaded = performance.now();",
    `const api = { ${[...ADAPTER, ...FORM_EXPORTS].join(", ")} };`,
    `const cases = new RegExp(${quote(cases)}, "u");`,
    `const skip = new Set(${quote(na)});`,
    "const log = [];",
    "let rows = [];",
    `try { rows = ${fn}(api, (name) => cases.test(name) && !skip.has(name)); }`,
    "catch (error) { log.push(String(error?.stack ?? error)); }",
    `globalThis.benchReport(rows, log.length > 0 ? log.join("\\n") : undefined);`,
  ].join("\n");
};

/**
 * diag --what=maps: 1000 stores of each shape (S4, S16 and the four poly shapes), read and written
 * through the adapter.
 */
const objects = (variant: string): string => {
  const quote = JSON.stringify;
  return [
    `import { make4, make16, makePoly, sum4, sum16, write4, readA } from ${quote(variantFile(variant))};`,
    "const S4 = [], S16 = [], P = [[], [], [], []];",
    "for (let i = 0; i < 1000; i++) {",
    "  S4.push(make4(i)); S16.push(make16(i)); makePoly(i).forEach((s, j) => P[j].push(s));",
    "}",
    "let sum = 0;",
    "for (const s of S4) { sum = (sum + sum4(s)) & 0xfffff; write4(s, sum & 0xfff); }",
    "for (const s of S16) sum = (sum + sum16(s)) & 0xfffff;",
    "for (const list of P) for (const s of list) sum = (sum + readA(s)) & 0xfffff;",
    "globalThis.benchSink = sum;",
    "globalThis.benchObjects = { S4, S16, P1: P[0], P2: P[1], P3: P[2], P4: P[3] };",
  ].join("\n");
};

export const suite: Suite = {
  name: "store",
  groups: Object.fromEntries(Object.entries(GROUPS).map(([group, { cases }]) => [group, cases])),
  defaults: { columns: ["signals", "klass", "reactive"] },
  picks: [
    ["create", "create4"],
    ["get", "read4"],
    ["set", "write_nosub"],
    ["effect", "write_effect"],
    ["app", "component"],
  ],
  root: TREE,
  variants: allVariants,
  load: async (variant) => {
    const meta = await variantMeta(variant);
    return { meta, na: unrunnable(meta) };
  },
  entry,
  prelude: `${import.meta.dir}/prelude.ts`,
  heapGroups: ["mem"],
  objects,
  size: { entries: sizeEntries, sanity: sizeSanity },
};
