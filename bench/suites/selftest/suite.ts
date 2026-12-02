// The selftest suite: columns that differ from the base by known amounts of work, so a run shows
// the tool's own detection and false positives (README.md). Columns are variants/*.ts (any not
// starting with `_` or `.`), each only `meta = { percent }`: `base` 100, `up2` 102, `up5` 105,
// `up10` 110, `down5` 95. It imports nothing from stage1's src/, so it has no prelude.
// oxlint-disable node/no-sync -- one check per command

import { existsSync, readdirSync } from "node:fs";
import { TREE } from "../../tool/config.ts";
import type { LoadedVariant, Suite } from "../../tool/suite.ts";
import { GROUPS, type Meta } from "./groups.ts";

const VARIANTS = `${import.meta.dir}/variants`;

const variantFile = (variant: string): string => {
  const file = `${VARIANTS}/${variant}.ts`;
  if (!/^[\w-]+$/u.test(variant) || !existsSync(file))
    throw new Error(`No variant ${variant} (${file})`);
  return file;
};

const entry = (
  variant: string,
  _loadedVariant: LoadedVariant,
  group: string,
  cases: string,
): string => {
  const quote = JSON.stringify;
  return [
    `import { meta } from ${quote(variantFile(variant))};`,
    `import { ${group}Suite } from ${quote(`${import.meta.dir}/cases.ts`)};`,
    "globalThis.benchLoaded = performance.now();",
    `const cases = new RegExp(${quote(cases)}, "u");`,
    "let rows = [];",
    "let error;",
    `try { rows = ${group}Suite(meta.percent, (name) => cases.test(name)); }`,
    "catch (caught) { error = String(caught?.stack ?? caught); }",
    "globalThis.benchReport(rows, error);",
  ].join("\n");
};

export const suite: Suite = {
  name: "selftest",
  groups: Object.fromEntries(Object.entries(GROUPS).map(([group, { cases }]) => [group, cases])),
  defaults: { columns: ["base", "up2", "up5", "up10", "down5"] },
  picks: [
    ["alu", "alu_imul"],
    ["scan", "scan_dense"],
    ["chase", "chase_objects"],
  ],
  root: TREE,
  variants: () =>
    readdirSync(VARIANTS)
      .filter((file) => file.endsWith(".ts") && !/^[_.]/u.test(file))
      .map((file) => file.slice(0, -3))
      .toSorted(),
  load: async (variant) => ({
    meta: ((await import(variantFile(variant))) as { meta: Meta }).meta,
    na: new Set(),
  }),
  entry,
};
