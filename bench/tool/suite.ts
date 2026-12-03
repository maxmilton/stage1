// A suite: one harness's cases and columns as a config the runner calls (the only per-harness
// code). suites/<name>/suite.ts exports `suite`. Bundles run in the hosts (hosts/*): an entry calls
// the suite's prelude first (unless --no-prelude), imports the column's code and the group's cases,
// sets `globalThis.benchLoaded`, and calls `globalThis.benchReport(rows, error)` once (rows:
// hosts/globals.ts `Row`); cases size their work with hosts/common.ts (`n`, `measure`, SMOKE).

import { realpath } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { INFRA } from "./config.ts";

/** Whether a case is selected and runnable for the variant. */
export type CaseFilter = (caseName: string) => boolean;

export interface LoadedVariant {
  /** Recorded in the run's `metas`. */
  meta: unknown;
  /** Cases the variant cannot run: null rows, never run. */
  na: ReadonlySet<string>;
}

export interface SizeSet {
  /** Virtual files (Bun.build `files`) the entries import. */
  files: Record<string, string>;
  /** Entry name -> entry source. */
  entries: Record<string, string>;
  /** One line on what the variant contributes. */
  info: string;
}

export interface Suite {
  /** Set by the loader for the suite source hash. */
  directory?: string;
  name: string;
  /** Group -> its cases in run order; one process or page per (column, group) per round. */
  groups: Readonly<Record<string, readonly string[]>>;
  defaults: { columns: string[]; engines?: string[] };
  /** label -> case shown beside every geomean (create/get/set first). */
  picks: [label: string, caseName: string][];
  /** The stage1 tree whose src/ every import resolves into, unless --root says otherwise. */
  root: string;
  /** Every variant a column can name. */
  variants: () => string[];
  /** Checks the variant (adapter, meta) and says what it cannot run. */
  load: (variant: string) => Promise<LoadedVariant>;
  /** The entry source running `group`'s cases matching `cases` (a regex source), less `na`. */
  entry: (
    variant: string,
    loaded: LoadedVariant,
    group: string,
    cases: string,
    na: string[],
  ) => string;
  /**
   * A module exporting `prelude()`, which every entry calls first, at bundle load: after the
   * modules it imports have loaded, before any case runs. The app-state prelude puts the library in
   * the state an app's code finds it in; without one, V8 keeps fields Smi-only that apps
   * generalize, and the columns that never store anything else get optimized code no app runs
   * (chrome TurboFan read/write ×1.15–1.19 in their favour). A call, not a bare import: Bun drops a
   * module imported only for its effects from a package marked `"sideEffects": false`, as stage1
   * is (a bare import once left a smoke run's bundles without the prelude).
   */
  prelude?: string;
  /**
   * `diag --what=maps`: the source of an entry that builds the column's objects worth a map check
   * (and runs them through their read and write paths), then sets `globalThis.benchObjects` to
   * `{ label: object[] }`. The tool bundles it like a case entry (prelude first) and appends the
   * V8 checks: fast properties, one map per label, fast prototypes.
   */
  objects?: (variant: string, loaded: LoadedVariant) => string;
  /** Older harnesses' record files the planner also reads (walls and A/A noise). */
  history?: string[];
  /**
   * Groups whose rows read the heap (`benchHeap`): an engine with none (engines.ts `heap: false`,
   * WebKit) runs them as n/a rows.
   */
  excludeFromAggregate?: readonly string[];
  heapGroups?: readonly string[];
  size?: {
    entries: (variant: string) => Promise<SizeSet>;
    /** A problem with an entry's Bun bundle, if any (exit 1). */
    sanity?: (entry: string, variant: string, bunText: string) => string | undefined;
  };
}

export const loadSuite = async (arg: string): Promise<Suite & { directory: string }> => {
  const file = /^[\w-]+$/u.test(arg) ? `${INFRA}/suites/${arg}/suite.ts` : resolve(arg);
  if (basename(file) !== "suite.ts") throw new Error(`No suite ${arg} (${file})`);
  const { suite } = (await import(pathToFileURL(file).href)) as { suite: Suite };
  if (typeof suite.name !== "string" || !/^[\w-]+$/u.test(suite.name))
    throw new Error(`Invalid suite name in ${file}`);
  return { ...suite, directory: dirname(await realpath(file)) };
};

/** Groups and case names in the order they run. */
export const selectedCases = (suite: Suite, pattern: string): Record<string, string[]> => {
  const filter = new RegExp(pattern, "u");
  const selected = Object.create(null) as Record<string, string[]>;
  for (const [group, names] of Object.entries(suite.groups)) {
    const matches = names.filter((name) => filter.test(name));
    if (matches.length > 0) selected[group] = matches;
  }
  if (Object.keys(selected).length === 0) throw new Error(`No case matches --cases=${pattern}`);
  return selected;
};

/** The variant a column runs: `variant~tag` (the same code bundled separately: an A/A twin). */
export const variantOf = (column: string): string => column.split("~")[0];

export type ColumnSources = Record<string, { variant: string; root: string }>;

export const parseColumns = (
  suite: Suite,
  specs: string[],
  root: string,
): { columns: string[]; sources: ColumnSources } => {
  const columns: string[] = [];
  const available = new Set(suite.variants());
  const sources = Object.create(null) as ColumnSources;
  for (const arg of specs) {
    const match = /^(?<label>[\w.-]+)=(?<variant>[\w.-]+)@(?<root>.+)$/u.exec(arg)?.groups;
    const label = match?.["label"] ?? arg;
    const base = variantOf(label);
    const inherited = Object.hasOwn(sources, base) ? sources[base] : undefined;
    const variant = match?.["variant"] ?? inherited?.variant ?? base;
    if (!/^[\w.-]+(?:~[\w.-]+)?$/u.test(label) || !available.has(variant))
      throw new Error(`No variant ${variant} in suite ${suite.name} (${arg})`);
    if (Object.hasOwn(Object.prototype, label)) throw new Error(`Reserved column label: ${label}`);
    if (Object.hasOwn(sources, label)) throw new Error(`A column is listed twice: ${label}`);
    columns.push(label);
    sources[label] = { variant, root: resolve(match?.["root"] ?? inherited?.root ?? root) };
  }
  return { columns, sources };
};

/** `source` calling the suite's prelude first when `prelude` (every entry the tool bundles). */
export const withPrelude = (suite: Suite, prelude: boolean, source: string): string =>
  prelude && suite.prelude !== undefined
    ? `import { prelude as benchPrelude } from ${JSON.stringify(suite.prelude)};\nbenchPrelude();\n${source}`
    : source;

/** The entry the runner bundles: the suite's, calling its prelude first when `prelude`. */
export const entryOf = (
  suite: Suite,
  prelude: boolean,
  ...args: Parameters<Suite["entry"]>
): string => withPrelude(suite, prelude, suite.entry(...args));

/** Source calling the `<group>Group` export synchronously with an adapter and a case predicate. */
export const adapterEntry =
  (
    adapter: readonly string[],
    variantFile: (variant: string) => string,
    casesFile: string,
  ): Suite["entry"] =>
  (variant, _loaded, group, cases, na) => {
    const fn = `${group}Group`;
    const quote = JSON.stringify;
    return [
      `import { ${adapter.join(", ")} } from ${quote(variantFile(variant))};`,
      `import { ${fn} } from ${quote(casesFile)};`,
      "globalThis.benchLoaded = performance.now();",
      `const api = { ${adapter.join(", ")} };`,
      `const cases = new RegExp(${quote(cases)}, "u");`,
      `const skip = new Set(${quote(na)});`,
      "const log = [];",
      "let rows = [];",
      `try { rows = ${fn}(api, (name) => cases.test(name) && !skip.has(name)); }`,
      "catch (error) { log.push(String(error?.stack ?? error)); }",
      `globalThis.benchReport(rows, log.length > 0 ? log.join("\\n") : undefined);`,
    ].join("\n");
  };

/** Check the complete host response before any of its samples enter a round. */
export const rowProblem = (
  rows: unknown,
  expected: readonly string[],
  heap: boolean,
  counts: Readonly<Record<string, number>>,
): string | undefined => {
  if (!Array.isArray(rows)) return "expected a list of rows";
  const missing = new Set(expected);
  for (const entry of rows) {
    if (!Array.isArray(entry) || entry.length !== 3) return "malformed result row";
    const [name, ops, samples] = entry as [string, number, unknown];
    if (!missing.delete(name)) return `unexpected or duplicate case ${name}`;
    if (
      !Number.isSafeInteger(ops)
      || ops <= 0
      || !Array.isArray(samples)
      || samples.length === 0
      || !samples.every(
        (value: unknown) =>
          typeof value === "number" && Number.isFinite(value) && (heap || value > 0),
      )
    )
      return `invalid operation count or samples for ${name}`;
    if (!heap && Object.hasOwn(counts, name) && counts[name] !== ops)
      return `${name}: ${ops} ops, expected ${counts[name]}`;
  }
  return missing.size > 0 ? `missing cases: ${[...missing].join(", ")}` : undefined;
};
