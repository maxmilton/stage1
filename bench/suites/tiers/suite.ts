// The tiers suite: the four signal tiers (full, semilite, lite, ultralite) on the API they share:
// signal, get, set, sub and dispose, plus batch where a tier has one. Variants are variants/*.ts.
// oxlint-disable node/no-sync -- one listing per command

import { existsSync, readdirSync } from "node:fs";
import { TREE } from "../../tool/config.ts";
import { adapterEntry, type Suite } from "../../tool/suite.ts";
import { BATCH_CASES, GROUPS, MULTI_SUB_CASES } from "./groups.ts";
import { sizeEntries } from "./size.ts";

const VARIANTS = `${import.meta.dir}/variants`;
const REQUIRED = ["signal", "get", "set", "sub", "dispose"] as const;
const ADAPTER = [...REQUIRED, "batch"];
const APP_ADAPTER = [...ADAPTER, "computed", "effect"];

const variantFile = (variant: string): string => {
  const file = `${VARIANTS}/${variant}.ts`;
  if (!/^[\w-]+$/u.test(variant) || !existsSync(file))
    throw new Error(`No variant ${variant} (${file})`);
  return file;
};

const entry = adapterEntry(ADAPTER, variantFile, `${import.meta.dir}/cases.ts`);
const appEntry = adapterEntry(APP_ADAPTER, variantFile, `${import.meta.dir}/app.ts`);

export const suite: Suite = {
  name: "tiers",
  groups: Object.fromEntries(Object.entries(GROUPS).map(([group, { cases }]) => [group, cases])),
  defaults: { columns: ["full", "semilite", "lite", "ultralite"] },
  picks: [
    ["create", "create_signal"],
    ["get", "get"],
    ["set", "set_sub"],
  ],
  root: TREE,
  variants: () =>
    readdirSync(VARIANTS)
      .filter((file) => file.endsWith(".ts") && !/^[_.]/u.test(file))
      .map((file) => file.slice(0, -3))
      .toSorted(),
  load: async (variant) => {
    const module = (await import(variantFile(variant))) as Record<string, unknown>;
    const missing = REQUIRED.filter((name) => typeof module[name] !== "function");
    if (missing.length > 0) throw new Error(`${variant}: no adapter export ${missing.join(", ")}`);
    const { batch, computed, effect, singleSub } = module;
    if (batch !== undefined && typeof batch !== "function")
      throw new Error(`${variant}: batch must be a function or undefined`);
    if (singleSub !== undefined && typeof singleSub !== "boolean")
      throw new Error(`${variant}: singleSub must be a boolean or undefined`);
    const na = [...(batch ? [] : BATCH_CASES), ...(singleSub ? MULTI_SUB_CASES : [])];
    if (!batch || typeof computed !== "function" || typeof effect !== "function")
      na.push(...GROUPS.app.cases);
    return { meta: { variant }, na: new Set(na) };
  },
  entry: (...args) => (args[2] === "app" ? appEntry : entry)(...args),
  prelude: `${import.meta.dir}/prelude.ts`,
  heapGroups: ["mem"],
  size: { entries: sizeEntries },
};
