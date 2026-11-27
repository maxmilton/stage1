// A suite: one harness's cases and columns as a config the runner calls (the only per-harness
// code). suites/<name>/suite.ts exports `suite`. Bundles run in the hosts (hosts/*): an entry calls
// the suite's prelude first (unless --no-prelude), imports the column's code and the group's cases,
// sets `globalThis.benchLoaded`, and calls `globalThis.benchReport(rows, error)` once (rows:
// hosts/globals.ts `Row`); cases size their work with hosts/common.ts (`n`, `measure`, SMOKE).

import { existsSync } from "node:fs";
import { INFRA } from "./config.ts";

export interface Loaded {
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
  name: string;
  /** Group -> its cases in run order; one process or page per (column, group) per round. */
  groups: Readonly<Record<string, readonly string[]>>;
  defaults: { columns: string[]; engines?: string[] };
  /** label -> case shown beside every geomean (create/get/set first). */
  picks: [label: string, kase: string][];
  /** The stage1 tree whose src/ every import resolves into, unless --root says otherwise. */
  root: string;
  /** Every variant a column can name. */
  variants: () => string[];
  /** Checks the variant (adapter, meta) and says what it cannot run. */
  load: (variant: string) => Promise<Loaded>;
  /** The entry source running `group`'s cases matching `cases` (a regex source), less `na`. */
  entry: (variant: string, loaded: Loaded, group: string, cases: string, na: string[]) => string;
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
  objects?: (variant: string, loaded: Loaded) => string;
  /** Older harnesses' record files the planner also reads (walls and A/A noise). */
  history?: string[];
  /**
   * Groups whose rows read the heap (`benchHeap`): an engine with none (engines.ts `heap: false`,
   * WebKit) runs them as n/a rows.
   */
  heapGroups?: readonly string[];
  size?: {
    entries: (variant: string) => Promise<SizeSet>;
    /** A problem with an entry's Bun bundle, if any (exit 1). */
    sanity?: (entry: string, variant: string, bunText: string) => string | undefined;
  };
}

export const loadSuite = async (name: string): Promise<Suite> => {
  const file = `${INFRA}/suites/${name}/suite.ts`;
  // oxlint-disable-next-line node/no-sync -- one check per command
  if (!/^[\w-]+$/u.test(name) || !existsSync(file)) throw new Error(`No suite ${name} (${file})`);
  return ((await import(file)) as { suite: Suite }).suite;
};

/** `source` calling the suite's prelude first when `prelude` (every entry the tool bundles). */
export const withPrelude = (suite: Suite, prelude: boolean, source: string): string =>
  prelude && suite.prelude !== undefined
    ? `import { prelude as benchPrelude } from ${JSON.stringify(suite.prelude)};\nbenchPrelude();\n${source}`
    : source;

/** The variant a column runs: `variant~tag` (the same code bundled separately: an A/A twin). */
export const variantOf = (column: string): string => column.split("~")[0];

/** The entry the runner bundles: the suite's, calling its prelude first when `prelude`. */
export const entryOf = (
  suite: Suite,
  prelude: boolean,
  ...args: Parameters<Suite["entry"]>
): string => withPrelude(suite, prelude, suite.entry(...args));
