// When variant lookup for the suite and its sizes. Variants are defined in variants/*.ts
// (variants/README.md); a variant's src/ imports resolve into the run's root tree (bundle.ts
// rootPlugin).
// oxlint-disable node/no-sync -- one check per command

import { existsSync, readdirSync } from "node:fs";
import { type Meta, unrunnable } from "./groups.ts";

export const VARIANTS = `${import.meta.dir}/variants`;

/** The adapter exports every variant has (README.md); `when` is undefined in the source form. */
export const ADAPTER = [
  "meta",
  "signal",
  "get",
  "set",
  "computed",
  "scope",
  "when",
  "whenSource",
  "drop",
] as const;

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
  if (
    (meta?.tier !== "stage1" && meta?.tier !== "lite")
    || (meta.form !== "predicate" && meta.form !== "source")
  ) {
    throw new Error(
      `${file}: meta ${JSON.stringify(meta)} is not { tier: "stage1" | "lite", form: "predicate" | "source" }`,
    );
  }
  const stage1 = meta.tier === "stage1";
  const wrong: string[] = ["computed", "scope"].filter(
    (name) => (typeof module[name] === "function") !== stage1,
  );
  if ((typeof module["when"] === "function") !== (meta.form === "predicate")) wrong.push("when");
  if (wrong.length > 0) {
    throw new Error(`${file}: meta ${JSON.stringify(meta)} but ${wrong.join(", ")} disagree`);
  }
  return meta as Meta;
};

export const variantNa = async (variant: string): Promise<ReadonlySet<string>> =>
  unrunnable(await variantMeta(variant));
