// The table suite: js-framework-benchmark's operations end to end on each signal tier, through the
// tier's signal core and keyed list on a real DOM. Variants are variants/*.ts. It needs a DOM: page
// engines only, so it names its own default engines. Every bundle first calls prelude.ts (the
// app-state prelude).
// oxlint-disable node/no-sync -- one listing per command

import { existsSync, readdirSync } from "node:fs";
import { TREE } from "../../tool/config.ts";
import type { LoadedVariant, Suite } from "../../tool/suite.ts";
import { GROUPS } from "./groups.ts";
import { sizeEntries } from "./size.ts";

const VARIANTS = `${import.meta.dir}/variants`;
const ADAPTER = ["signal", "set", "sub", "dispose", "list"] as const;

const variantFile = (variant: string): string => {
  const file = `${VARIANTS}/${variant}.ts`;
  if (!/^[\w-]+$/u.test(variant) || !existsSync(file))
    throw new Error(`No variant ${variant} (${file})`);
  return file;
};

const entry = (
  variant: string,
  _loaded: LoadedVariant,
  group: string,
  cases: string,
  na: string[],
): string => {
  const fn = `${group}Group`;
  const quote = JSON.stringify;
  return [
    `import { ${ADAPTER.join(", ")} } from ${quote(variantFile(variant))};`,
    `import { ${fn} } from ${quote(`${import.meta.dir}/cases.ts`)};`,
    "globalThis.benchLoaded = performance.now();",
    `const api = { ${ADAPTER.join(", ")} };`,
    `const cases = new RegExp(${quote(cases)}, "u");`,
    `const skip = new Set(${quote(na)});`,
    "const log = [];",
    "let rows = [];",
    "try {",
    'if (typeof document === "undefined") throw new Error("no DOM: the table suite runs on page engines only (--engines=chrome,…)");',
    `rows = ${fn}(api, (name) => cases.test(name) && !skip.has(name));`,
    "} catch (error) { log.push(String(error?.stack ?? error)); }",
    `globalThis.benchReport(rows, log.length > 0 ? log.join("\\n") : undefined);`,
  ].join("\n");
};

export const suite: Suite = {
  name: "table",
  groups: Object.fromEntries(Object.entries(GROUPS).map(([group, { cases }]) => [group, cases])),
  defaults: {
    columns: ["full", "semilite", "lite", "ultralite"],
    engines: ["chrome", "chrome-maglev"],
  },
  picks: [
    ["create", "create1k"],
    ["update", "update10th"],
    ["swap", "swap"],
    ["clear", "clear1k"],
  ],
  root: TREE,
  variants: () =>
    readdirSync(VARIANTS)
      .filter((file) => file.endsWith(".ts") && !/^[_.]/u.test(file))
      .map((file) => file.slice(0, -3))
      .toSorted(),
  load: async (variant) => {
    const module = (await import(variantFile(variant))) as Record<string, unknown>;
    const missing = ADAPTER.filter((name) => typeof module[name] !== "function");
    if (missing.length > 0) throw new Error(`${variant}: no adapter export ${missing.join(", ")}`);
    return { meta: { variant }, na: new Set<string>() };
  },
  entry,
  prelude: `${import.meta.dir}/prelude.ts`,
  heapGroups: ["mem"],
  size: { entries: sizeEntries },
};
