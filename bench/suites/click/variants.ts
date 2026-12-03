// Click variant lookup for the suite and its sizes (the lease suite's, for this adapter). The
// variants are defined in variants/*.ts (variants/README.md); BENCH_VARIANTS=<dir> takes them from another
// directory. A variant's src/ imports resolve into the run's root tree (bundle.ts rootPlugin).
// oxlint-disable node/no-sync -- one check per command; as the store suite's

import { existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import type { Meta } from "./groups.ts";

/** The suite's variants; BENCH_VARIANTS=<dir> looks there instead. */
export const VARIANTS = resolve(
  // oxlint-disable-next-line node/no-process-env -- as the store suite's
  process.env["BENCH_VARIANTS"] ?? `${import.meta.dir}/variants`,
);

/** The adapter exports every variant has (variants/README.md). */
export const ADAPTER = ["meta", "start", "attach", "mount", "dispatch"] as const;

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

const LISTENS = new Set<unknown>(["page", "root", "element"]);
const HANDLERS = new Set<unknown>(["each", "added", "one"]);

/** The column's meta, checked, with its module's exports checked against the adapter contract. */
export const variantMeta = async (column: string): Promise<Meta> => {
  const file = variantFile(column);
  const module = (await import(file)) as Record<string, unknown>;
  const missing = ADAPTER.filter((name) => !(name in module));
  if (missing.length > 0) throw new Error(`${file}: no adapter export ${missing.join(", ")}`);
  const meta = module["meta"] as Partial<Meta> | undefined;
  if (
    !LISTENS.has(meta?.listens)
    || !HANDLERS.has(meta?.handlers)
    || typeof meta?.plain !== "boolean"
    || typeof meta.shadow !== "boolean"
  ) {
    throw new Error(
      `${file}: meta ${JSON.stringify(meta)} is not { listens, handlers, plain, shadow }`,
    );
  }
  return meta as Meta;
};
