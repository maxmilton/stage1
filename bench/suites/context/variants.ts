// Context variant lookup for the suite and its sizes (the lease suite's, for this adapter). The
// variants are defined in variants/*.ts (variants/README.md); BENCH_VARIANTS=<dir> takes them from another
// directory. A variant's src/ imports resolve into the run's root tree (bundle.ts rootPlugin).
// oxlint-disable node/no-sync unicorn/prefer-type-error -- one check per command; as the store suite's

import { existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { LOOKUP_CASES, type Meta } from "./groups.ts";

/** The suite's variants; BENCH_VARIANTS=<dir> looks there instead. */
export const VARIANTS = resolve(
  // oxlint-disable-next-line node/no-process-env -- as the store suite's
  process.env["BENCH_VARIANTS"] ?? `${import.meta.dir}/variants`,
);

/** The adapter exports every variant has (variants/README.md). */
export const ADAPTER = ["meta", "context", "provide", "inject"] as const;

/** The variant a column runs (its name without the `~tag`). */
export const variantOf = (column: string): string => column.split("~")[0];

/** Every variant file's name, sorted. */
export const allVariants = (): string[] =>
  readdirSync(VARIANTS)
    .filter((file) => file.endsWith(".ts") && !/^[_.]/u.test(file))
    .map((file) => file.slice(0, -3))
    .toSorted();

/** The column's variant source, or an error when there is none. */
export const variantFile = (column: string): string => {
  const name = variantOf(column);
  const file = `${VARIANTS}/${name}.ts`;
  if (!/^[\w-][\w.-]*$/u.test(name) || /^[_.]/u.test(name) || !existsSync(file))
    throw new Error(`No variant ${name} (${file})`);
  return file;
};

/** The column's meta, checked, with its module's exports checked against the adapter contract. */
export const variantMeta = async (column: string): Promise<Meta> => {
  const file = variantFile(column);
  const module = (await import(file)) as Record<string, unknown>;
  const missing = ADAPTER.filter((name) => !(name in module));
  if (missing.length > 0) throw new Error(`${file}: no adapter export ${missing.join(", ")}`);
  const meta = module["meta"] as Partial<Meta> | undefined;
  if (typeof meta?.lookup !== "boolean")
    throw new Error(`${file}: meta ${JSON.stringify(meta)} is not { lookup }`);
  return meta as Meta;
};

/** The cases the variant cannot run, from its meta. */
export const unrunnable = (meta: Meta): ReadonlySet<string> =>
  meta.lookup ? new Set() : LOOKUP_CASES;
