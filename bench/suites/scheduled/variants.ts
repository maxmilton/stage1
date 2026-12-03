// Scheduled variant lookup for the suite and its sizes. Variants are defined in variants/*.ts
// (variants/README.md); a variant's src/ imports resolve into the run's root tree (bundle.ts
// rootPlugin).
// oxlint-disable node/no-sync -- one check per command

import { existsSync, readdirSync } from "node:fs";
import { EFFECT_CASES, type Meta } from "./groups.ts";

export const VARIANTS = `${import.meta.dir}/variants`;

/** The adapter exports every variant has (README.md); the effect ones are undefined on lite. */
export const ADAPTER = [
  "meta",
  "signal",
  "get",
  "set",
  "batch",
  "computed",
  "effect",
  "observe",
  "observeSub",
  "drop",
] as const;
const EFFECT_EXPORTS = ["computed", "effect", "observe"] as const;

/** Every variant file's name, sorted. */
export const allVariants = (): string[] =>
  readdirSync(VARIANTS)
    .filter((file) => file.endsWith(".ts") && !/^[_.]/u.test(file))
    .map((file) => file.slice(0, -3))
    .toSorted();

/** The variant's source, or an error when there is none. */
export const variantFile = (variant: string): string => {
  const file = `${VARIANTS}/${variant}.ts`;
  if (!/^[\w-]+$/u.test(variant) || !existsSync(file))
    throw new Error(`No variant ${variant} (${file})`);
  return file;
};

/** The variant's meta, with its module's exports checked against the adapter contract. */
export const variantMeta = async (variant: string): Promise<Meta> => {
  const file = variantFile(variant);
  const module = (await import(file)) as Record<string, unknown>;
  const missing = ADAPTER.filter((name) => !(name in module));
  if (missing.length > 0) throw new Error(`${file}: no adapter export ${missing.join(", ")}`);
  const meta = module["meta"] as Partial<Meta> | undefined;
  if (meta?.tier !== "stage1" && meta?.tier !== "lite")
    throw new Error(`${file}: meta ${JSON.stringify(meta)} is not { tier: "stage1" | "lite" }`);
  const effects = meta.tier === "stage1";
  const wrong = EFFECT_EXPORTS.filter((name) => (typeof module[name] === "function") !== effects);
  if (wrong.length > 0)
    throw new Error(
      `${file}: tier ${meta.tier} but ${wrong.join(", ")} ${effects ? "missing" : "defined"}`,
    );
  return meta as Meta;
};

/** The cases the variant cannot run, from its meta. */
export const unrunnable = (meta: Meta): ReadonlySet<string> =>
  meta.tier === "lite" ? EFFECT_CASES : new Set();
