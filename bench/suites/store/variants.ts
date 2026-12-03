// Store variant lookup for the suite and its sizes (ported from the earlier store harness). The
// variants are defined in variants/*.ts (variants/README.md); BENCH_VARIANTS=<dir> takes them from another
// directory (such as research variants kept outside this tree). A variant's src/ imports resolve
// into the run's root tree (bundle.ts rootPlugin).
// oxlint-disable node/no-sync typescript/no-non-null-assertion unicorn/prefer-type-error -- kept as ported

import { existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

/** The suite's variants; BENCH_VARIANTS=<dir> looks there instead. */
export const VARIANTS = resolve(
  // oxlint-disable-next-line node/no-process-env -- documented in variants/README.md
  process.env["BENCH_VARIANTS"] ?? `${import.meta.dir}/variants`,
);

export const FORMS = ["store", "model", "class", "signals", "legacy"] as const;
export type Form = (typeof FORMS)[number];

export interface Meta {
  /** Reads are tracked signal reads; false (legacy) makes the TRACKED cases n/a. */
  tracked: boolean;
  /** `signal4` gives the key's signal; false makes the SIGNAL_OF cases n/a. */
  signalOf: boolean;
  form: Form;
}

/** The adapter exports every variant has (README.md); `signal4` may be undefined. */
export const ADAPTER = [
  "meta",
  "make4",
  "make16",
  "sum4",
  "sum16",
  "write4",
  "signal4",
  "makePoly",
  "readA",
] as const;

/** Cases that need tracked reads (effects re-running on a write): n/a when meta.tracked is false. */
export const TRACKED: ReadonlySet<string> = new Set([
  "track4",
  "track16",
  "write_effect",
  "batch4",
  "component",
]);
/** Cases that need `signal4`: n/a when meta.signalOf is false. */
export const SIGNAL_OF: ReadonlySet<string> = new Set(["write_sub", "signalof"]);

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
  if (
    typeof meta?.tracked !== "boolean"
    || typeof meta.signalOf !== "boolean"
    || !FORMS.includes(meta.form!)
  )
    throw new Error(`${file}: meta ${JSON.stringify(meta)} is not { tracked, signalOf, form }`);
  if (meta.signalOf !== (typeof module["signal4"] === "function"))
    throw new Error(
      `${file}: meta.signalOf is ${meta.signalOf} but signal4 is ${typeof module["signal4"]}`,
    );
  return meta as Meta;
};

/** The cases the variant cannot run, from its meta. */
export const unrunnable = (meta: Meta): ReadonlySet<string> =>
  new Set([...(meta.tracked ? [] : TRACKED), ...(meta.signalOf ? [] : SIGNAL_OF)]);

/**
 * The module with the form's static access to keys b, c and d (batch4 and component; the adapter
 * covers key a): `get(s.b)` / `set(s.b, v)` for `signals`, `s.b` / `s.b = v` for the others.
 */
export const formFile = (form: Form): string =>
  `${import.meta.dir}/form-${form === "signals" ? "signals" : "prop"}.ts`;
