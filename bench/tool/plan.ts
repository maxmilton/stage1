// Planning from measured walls: s per round per (engine, variant) from the newest records that ran
// it (this tool's records/<suite>/ and the suite's history), σ from their A/A columns (both from
// records of the same --cases first; unclean cells left out, report.ts `masked`; per case a robust
// σ, stats.ts `noiseOf`), and the rounds where the report's `*` rule catches a target effect 80% of
// the time (`roundsFor`: stats.ts rulePower, the model of the report's resolving power, at the
// geomean's σ or the robust case σ; only at counts where `*` peaks, stats.ts `isGood`: a run stops
// at its --rounds), and what `*` catches at those rounds, or, when the budget cuts them, at the
// largest round count where `*` peaks that fits (none below MIN_ROUNDS); a short budget also gets
// the smaller engine sets that fit (`subsetLines`). A smoke record's walls become its printed
// full-size estimate (an upper bound), marked est.; an engine with no record for a variant takes
// that variant's slowest known engine, marked; old engine names stand in for new ones, marked.
// Rounds and the reach of `*` count the judged engines only (information engines still count in the walls
// and the budget); an engine with no A/A record has no σ ("?"), never a borrowed one.
//   bun bench/tool/bench.ts plan <suite> [column…] [--engines=…] [--cases=…] [--target=geo:2%|case:5%[@p75]] [--budget=20m]
// Records come from JSON, so lookups the types call total can miss
// oxlint-disable node/no-sync typescript/no-unnecessary-condition no-continue oxclippy/similar-names

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { MAX_BUDGET_S, RECORDS } from "./config.ts";
import { ENGINES, pageFamily } from "./engines.ts";
import { aggregateCases, inAggregate, isHeap, type RunRecord } from "./record.ts";
import { masked } from "./report.ts";
import {
  capOf,
  FLOOR_CASE,
  FLOOR_GEOMEAN,
  isGood,
  kOf,
  largestGood,
  median,
  MIN_ROUNDS,
  noiseOf,
  type Paired,
  paired,
  rulePower,
} from "./stats.ts";
import { type ColumnSources, variantOf } from "./suite.ts";

/** Older records' engine names a new engine borrows walls and σ from. */
const ALIASES: Record<string, string[]> = {
  "chrome-fieldtrial": ["chromium"],
  chrome: ["chromium-tf", "chromium"],
  "chrome-turbolev": ["chromium"],
  "node-turbolev": ["node"],
};
/** Smoke samples are 1 + 2 at a 20th of the size; full runs 3 + 7. */
const SMOKE_TO_FULL = 10 * 20 - 3;
/**
 * Per-run setup (bundles, engine checks, browser launches) and per-round overhead (the quiet check
 * and the record's write: rounds of quiet runs start 0.32–0.36 s after the previous one ends, with
 * about 0.02 s between processes, 2026-11-27), s.
 */
const SETUP_S = { perBundle: 0.15, perPageEngine: 4, perProcessEngine: 1, start: 4 };
const ROUND_OVERHEAD_S = 0.4;

export interface Sigma {
  /** SD over rounds of the per-round mean log ratio over timed cases (the geomean's noise). */
  geo: number;
  /** Median and p75 over cases of the robust σ of per-round log ratios (stats.ts `noiseOf`). */
  caseMed: number;
  caseP75: number;
  from: string;
}
/**
 * The σ to plan with when no record has an A/A column (`sigmaOf`, robust per case): of the store
 * suite's signals~aa in an A/A run on a quiet 16-CPU desktop (2026-11-26, the default engines, 18
 * rounds, prelude, every case), and for the engines that borrow chromium's (chrome-turbolev,
 * chrome-fieldtrial) of its chrome-turbolev in an earlier one (2026-11-19, 18 rounds, without the
 * prelude), which replaced an older harness's SD-based σ.
 */
const FALLBACK_SIGMA: Record<string, Sigma> = {
  bun: { geo: 0.014, caseMed: 0.039, caseP75: 0.051, from: "store A/A, built in" },
  node: { geo: 0.016, caseMed: 0.035, caseP75: 0.061, from: "store A/A, built in" },
  chrome: { geo: 0.008, caseMed: 0.02, caseP75: 0.039, from: "store A/A, built in" },
  "chrome-maglev": { geo: 0.012, caseMed: 0.016, caseP75: 0.025, from: "store A/A, built in" },
  chromium: { geo: 0.011, caseMed: 0.022, caseP75: 0.032, from: "store A/A, built in" },
};

export interface LoadedRunRecord {
  file: string;
  run: RunRecord;
}

/** The run records in `paths` (files or directories), newest first. */
export const loadRecords = (paths: string[]): LoadedRunRecord[] => {
  const files = paths.flatMap((path) => {
    if (!existsSync(path)) return [];
    if (!statSync(path).isDirectory()) return [path];
    return readdirSync(path)
      .filter((name) => name.endsWith(".json"))
      .map((name) => `${path}/${name}`);
  });
  const loaded: LoadedRunRecord[] = [];
  for (const file of files) {
    try {
      const run = JSON.parse(readFileSync(file, "utf8")) as RunRecord;
      if (run.wall !== undefined && run.results !== undefined && run.rounds > 0)
        loaded.push({ file, run });
    } catch {
      // not a run record
    }
  }
  return loaded.toSorted((left, right) => right.run.date.localeCompare(left.run.date));
};

export const suiteRecords = (suite: string, history: string[] = []): LoadedRunRecord[] =>
  loadRecords([`${RECORDS}/${suite}`, ...history]);

const short = (file: string): string =>
  file
    .split("/")
    .slice(-2)
    .join("/")
    .replace(/\.json$/u, "");
const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0);

/** A smoke run's full-size estimate per round, s. */
export const smokeEstimate = (
  run: RunRecord,
  engine: string,
  column: string,
): number | undefined => {
  const recorded = run.estimates?.[engine]?.[column];
  if (recorded !== undefined) return recorded;
  const groups = run.wall[engine]?.[column];
  if (groups === undefined) return undefined;
  let extraMs = 0;
  for (const [caseName, { columns }] of Object.entries(run.results[engine] ?? {})) {
    const samples = isHeap(run, caseName)
      ? []
      : (columns[column]?.rounds.flatMap((each) => each ?? []) ?? []);
    if (samples.length > 0) extraMs += SMOKE_TO_FULL * median(samples);
  }
  return (sum(Object.values(groups)) / run.rounds + extraMs) / 1000;
};

export interface Wall {
  seconds: number;
  from: string;
  note?: string;
}

/** The wall of `variant` on engine `name` in one record (smoke: its estimate), if it ran there. */
const wallIn = (
  { file, run }: LoadedRunRecord,
  name: string,
  variant: string,
  root?: string,
  exact = false,
): Wall | undefined => {
  const column = run.columns.find(
    (each) =>
      (run.columnSources?.[each]?.variant ?? variantOf(each)) === variant
      && (!exact || (run.columnSources?.[each]?.root ?? run.root) === root)
      && run.wall[name]?.[each] !== undefined,
  );
  if (column === undefined) return undefined;
  const seconds = run.smoke
    ? smokeEstimate(run, name, column)
    : sum(Object.values(run.wall[name][column])) / run.rounds / 1000;
  return seconds === undefined
    ? undefined
    : {
        seconds,
        from: short(file),
        ...(root !== undefined
          && (run.columnSources?.[column]?.root ?? run.root) !== root && {
            note: `root ${run.columnSources?.[column]?.root ?? run.root ?? "unknown"}`,
          }),
      };
};

/**
 * s per round of `variant` on `engine` (or an alias), from the newest record in this order: the
 * same --cases before any other (other cases are another workload: full-suite walls planned a
 * two-case run 3.6–9× too long per engine), then measured full-size walls before smoke estimates,
 * within a case selection prefer the requested root, then the engine before its aliases.
 */
const directWall = (
  runs: LoadedRunRecord[],
  engine: string,
  variant: string,
  cases: string,
  root?: string,
): Wall | undefined => {
  const names = [engine, ...(ALIASES[engine] ?? [])];
  const tiers = [true, false].flatMap((same) =>
    (root === undefined ? [false] : [true, false]).flatMap((exact) =>
      [false, true].flatMap((smoke) => names.map((name) => ({ same, exact, smoke, name }))),
    ),
  );
  for (const { same, exact, smoke, name } of tiers) {
    for (const loaded of runs) {
      const wall =
        loaded.run.smoke === smoke && (loaded.run.cases === cases) === same
          ? wallIn(loaded, name, variant, root, exact)
          : undefined;
      if (wall !== undefined) {
        const notes = [
          ...(wall.note ? [wall.note] : []),
          ...(name === engine ? [] : [`via ${name}`]),
          ...(smoke ? ["est."] : []),
          ...(same ? [] : [`cases /${loaded.run.cases}/`]),
        ];
        return notes.length > 0 ? { ...wall, note: notes.join(", ") } : wall;
      }
    }
  }
  return undefined;
};

export const wallOf = (
  runs: LoadedRunRecord[],
  engines: string[],
  engine: string,
  source: { variant: string; root?: string },
  cases: string,
): Wall | undefined => {
  const { variant, root } = source;
  const direct = directWall(runs, engine, variant, cases, root);
  if (direct !== undefined) return direct;
  let slowest: Wall | undefined;
  for (const other of engines) {
    const wall = other === engine ? undefined : directWall(runs, other, variant, cases, root);
    if (wall !== undefined && (slowest === undefined || wall.seconds > slowest.seconds))
      slowest = wall;
  }
  return (
    slowest && {
      ...slowest,
      note: `no ${engine} record: slowest engine's${slowest.note === undefined ? "" : `, ${slowest.note}`}`,
    }
  );
};

/** The A/A twin's comparisons to the base over an engine's aggregate cases. */
const aaPairs = (run: RunRecord, engine: string, base: string, aa: string): Paired[] =>
  Object.entries(run.results[engine]).flatMap(([caseName, { columns }]) => {
    const left = columns[base];
    const right = columns[aa];
    if (!inAggregate(run, caseName) || !left || !right || left.ops !== right.ops) return [];
    const compared = paired(left.rounds, right.rounds);
    return compared === undefined ? [] : [compared];
  });

/**
 * A/A noise of `engine` (or an alias) from the newest record with a `base~tag` column and ≥
 * MIN_ROUNDS rounds, its unclean cells left out (stats.ts `noiseOf`): of the same --cases before
 * any other, as for walls (the σ of a two-case geomean is not a full suite's: one two-case record's
 * set every full-suite plan after it), marked. Never an older version's block run's: its rounds mix
 * treatments and a warm-up (its walls still count: the treatments run at the same speed).
 */
export const sigmaOf = (
  runs: LoadedRunRecord[],
  engine: string,
  cases: string,
  kind: Target["kind"] = "geo",
): Sigma | undefined => {
  const tiers = [true, false].flatMap((same) =>
    [engine, ...(ALIASES[engine] ?? [])].map((name) => ({ same, name })),
  );
  for (const { same, name } of tiers) {
    for (const { file, run } of runs) {
      const [base] = run.columns;
      const aa = run.columns.find((column) => column.startsWith(`${base}~`));
      if (
        run.smoke
        || run.yield?.blockRounds !== undefined
        || (run.cases === cases) !== same
        || run.rounds < MIN_ROUNDS
        || run.results[name] === undefined
        || aa === undefined
      )
        continue;
      const noise = noiseOf(
        aaPairs(masked(run), name, base, aa),
        aggregateCases(run, name, base, aa).length,
      );
      if (noise !== undefined && (kind === "case" || Number.isFinite(noise.geo))) {
        return {
          geo: noise.geo,
          caseMed: noise.caseMed,
          caseP75: noise.caseP75,
          from: `${short(file)}${name === engine ? "" : ` via ${name}`}${same ? "" : `, cases /${run.cases}/`}`,
        };
      }
    }
  }
  return FALLBACK_SIGMA[engine] ?? FALLBACK_SIGMA[ALIASES[engine]?.[0] ?? ""];
};

/**
 * Rounds the runner starts within `budgetS`: the first needs `roundS`, each later one elapsed +
 * 1.15 × the slowest round so far (run.ts), so n rounds fit when setup + (n − 1 + 1.15)·roundS ≤
 * budget.
 */
export const fitRounds = (budgetS: number, setupS: number, roundS: number): number =>
  Math.max(0, Math.floor((budgetS - setupS - 0.15 * roundS) / roundS));

/** The most rounds `roundsFor` searches: 100 rounds of the default engines take 70–90 min. */
export const MAX_PLAN_ROUNDS = 100;

/**
 * The fewest rounds where `*` catches `effect` 80% of the time at per-round σ `sigma` (stats.ts
 * rulePower, the reach line's model and the report's resolving power's), among the counts where
 * its power peaks (stats.ts `isGood`) up to MAX_PLAN_ROUNDS; undefined past them, and at or below
 * `floor`, where `*` marks a change at most about half the time.
 */
export const roundsFor = (sigma: number, effect: number, floor: number): number | undefined => {
  if (effect <= floor) return undefined;
  for (let count = MIN_ROUNDS; count <= MAX_PLAN_ROUNDS; count++)
    if (isGood(count) && rulePower(sigma, effect, count, floor) >= 0.8) return count;
  return undefined;
};

export interface Target {
  kind: "geo" | "case";
  effect: number;
  p75: boolean;
}
export const parseTarget = (text: string): Target => {
  const groups = /^(?<kind>geo|case):(?<effect>[\d.]+)%(?<p75>@p75)?$/u.exec(text)?.groups;
  if (
    groups === undefined
    || !(Number(groups["effect"]) > 0)
    || !Number.isFinite(Number(groups["effect"]))
  )
    throw new Error(`--target=${text}: geo:<d>% or case:<d>%[@p75]`);
  return {
    kind: groups["kind"] as Target["kind"],
    effect: Number(groups["effect"]) / 100,
    p75: groups["p75"] !== undefined,
  };
};

export interface PlanInput {
  runs: LoadedRunRecord[];
  columns: string[];
  sources?: ColumnSources;
  engines: string[];
  cases: string;
  /** Groups that run (bundles = columns × groups) and page engines (browser launches). */
  groups: number;
  pageEngines: number;
}

export interface Estimate {
  /** s per round (walls + overhead), and the one-off setup. */
  roundS: number;
  setupS: number;
  lines: string[];
  missing: string[];
  /**
   * Some wall is not a timed record's of these --cases on this engine: a smoke estimate (an upper
   * bound), another --cases', or another engine's (`Wall.note`).
   */
  rough: boolean;
}

/** Per-round and setup time of a run. */
export const estimate = ({
  runs,
  columns,
  engines,
  cases,
  groups,
  pageEngines,
  sources,
}: PlanInput): Estimate => {
  const lines: string[] = [];
  const missing: string[] = [];
  let roundS = ROUND_OVERHEAD_S;
  let rough = false;
  for (const column of columns) {
    const walls: string[] = [];
    for (const engine of engines) {
      const wall = wallOf(
        runs,
        engines,
        engine,
        sources?.[column] ?? { variant: variantOf(column) },
        cases,
      );
      if (wall === undefined) missing.push(`${engine} ${column}`);
      else roundS += wall.seconds;
      rough ||= wall?.note !== undefined;
      walls.push(
        wall === undefined
          ? "?"
          : `${wall.seconds.toFixed(1)}${wall.note === undefined ? "" : ` (${wall.note}; ${wall.from})`}`,
      );
    }
    lines.push(`  ${column}: ${walls.join(" / ")}`);
  }
  const setupS =
    SETUP_S.start
    + SETUP_S.perBundle * columns.length * groups
    + SETUP_S.perPageEngine * pageEngines
    + SETUP_S.perProcessEngine * (engines.length - pageEngines);
  return { roundS, setupS, lines, missing, rough };
};

const sigmaValue = (sigma: Sigma, target: Target): number => {
  if (target.kind === "geo") return sigma.geo;
  return target.p75 ? sigma.caseP75 : sigma.caseMed;
};
const sigmaText = (engine: string, sigma: Sigma | undefined): string =>
  sigma === undefined
    ? `${engine} ?`
    : `${engine} geo ${Number.isFinite(sigma.geo) ? `${(sigma.geo * 100).toFixed(1)}%` : "?"} case robust ${(sigma.caseMed * 100).toFixed(1)}/${(sigma.caseP75 * 100).toFixed(1)}% (${sigma.from})`;

/**
 * Smaller engine sets for a budget too short for every listed one: each proper subset of the judged
 * engines (every listed one when none is judged) whose walls are all known and that fits
 * MIN_ROUNDS, more engines first, then faster: its s per round, the largest round count where `*`
 * peaks that the budget fits (stats.ts `largestGood`), and `*`'s chance of catching `target` there
 * per engine.
 */
export const subsetLines = (input: PlanInput, target: Target, budgetS: number): string[] => {
  const judged = input.engines.filter((engine) => ENGINES[engine]?.role === "judged");
  const pool = judged.length > 0 ? judged : input.engines;
  const floor = target.kind === "geo" ? FLOOR_GEOMEAN : FLOOR_CASE;
  const sigmas = new Map(
    pool.map((engine) => [engine, sigmaOf(input.runs, engine, input.cases, target.kind)]),
  );
  const subsets: string[][] = [[]];
  for (const engine of pool) subsets.push(...subsets.map((set) => [...set, engine]));
  const proper = subsets.filter((set) => set.length > 0 && set.length < input.engines.length);
  const rows = proper.flatMap((engines) => {
    const pageEngines = engines.filter((engine) => pageFamily(ENGINES[engine].family)).length;
    const { roundS, setupS, missing } = estimate({ ...input, engines, pageEngines });
    const rounds = largestGood(fitRounds(budgetS, setupS, roundS));
    if (missing.length > 0 || rounds === undefined) return [];
    const powers = engines.map((engine) => {
      const sigma = sigmas.get(engine);
      return sigma === undefined
        ? `${engine} ?`
        : `${engine} ${(100 * rulePower(sigmaValue(sigma, target), target.effect, rounds, floor)).toFixed(0)}%`;
    });
    return [
      {
        engines,
        roundS,
        text: `  ${engines.join(", ")}: ${roundS.toFixed(1)} s, ${rounds} rounds: ${powers.join(", ")}`,
      },
    ];
  });
  return rows
    .toSorted(
      (left, right) => right.engines.length - left.engines.length || left.roundS - right.roundS,
    )
    .map(({ text }) => text);
};

/** What `reachLines` weighs: planText's rounds, the budget's, and the engines that count. */
interface Reach {
  input: PlanInput;
  target: Target;
  budgetS: number;
  sigmas: readonly (readonly [string, Sigma | undefined])[];
  /** The planned rounds (undefined: none reaches 80%, `roundsFor`). */
  rounds: number | undefined;
  /** Rounds the budget fits (undefined: walls missing). */
  fit: number | undefined;
}

/**
 * After the rounds: what unclean cells add, what `*` catches at the rounds that will run (as
 * planned, else the largest count where it peaks that the budget fits), or that no `*` is possible
 * below MIN_ROUNDS; and when the budget cuts the rounds, the smaller engine sets that fit.
 */
const reachLines = ({ input, target, budgetS, sigmas, rounds, fit }: Reach): string[] => {
  const out: string[] = [];
  const what = `${target.kind} ${(target.effect * 100).toFixed(0)}%${target.p75 ? " (p75 case)" : ""}`;
  if (fit !== undefined && rounds !== undefined)
    out.push(
      `unclean cells: a timed run goes on past --rounds until every engine/group pair has that many clean rounds, to at most the largest count where * peaks up to twice as many (${capOf(rounds, true)} with --rounds=${rounds}), as the budget allows`,
    );
  // What `*` itself catches: K of R + floor + band (stats.ts rulePower), at the rounds that will run
  const floor = target.kind === "geo" ? FLOOR_GEOMEAN : FLOOR_CASE;
  const planned = rounds !== undefined && (fit === undefined || rounds <= fit);
  const at = planned || fit === undefined ? rounds : largestGood(fit);
  if (at === undefined) {
    if (fit !== undefined)
      out.push(
        `no \`*\` possible: the ${(budgetS / 60).toFixed(0)}-min budget fits ${fit} rounds, fewer than the ${MIN_ROUNDS} the sign test needs`,
      );
  } else {
    const powers = sigmas.map(([engine, sigma]) =>
      sigma === undefined
        ? `${engine} ?`
        : `${engine} ${(100 * rulePower(sigmaValue(sigma, target), target.effect, at, floor)).toFixed(0)}%`,
    );
    out.push(
      `* (≥ ${(floor * 100).toFixed(0)}% floor, outside the A/A band, K of R rounds on its side by the 5% sign test: ${kOf(at)} of ${at}) catches ${what} at ${at} rounds${planned ? "" : ", the most where it peaks that fit"}: ${powers.join(", ")}`,
    );
  }
  if (
    fit === undefined
    || target.effect <= floor
    || (rounds !== undefined && (at ?? 0) >= rounds)
    || input.engines.length < 2
  )
    return out;
  const subsets = subsetLines(input, target, budgetS);
  return [
    ...out,
    subsets.length === 0
      ? `no smaller engine set fits ${MIN_ROUNDS} rounds in this budget either`
      : `smaller engine sets in this budget (s per round, the most rounds where * peaks that fit, its chance of catching ${what} there):`,
    ...subsets,
  ];
};

/** Planned rounds, or the reason a confirmation command cannot be recommended. */
const recommend = (
  budgetS: number,
  missing: string[],
  unknown: string[],
  rounds: number | undefined,
  fit: number | undefined,
): number | string => {
  if (budgetS > MAX_BUDGET_S) return `the run budget exceeds the ${MAX_BUDGET_S / 60}-minute limit`;
  if (fit === undefined) return `missing timings for ${missing.join(", ")}; run smoke first`;
  if (unknown.length > 0) return `missing A/A noise estimates for ${unknown.join(", ")}`;
  if (rounds === undefined) return `the target is unreachable within ${MAX_PLAN_ROUNDS} rounds`;
  if (rounds > fit) return `the target needs ${rounds} rounds and the budget fits ${fit}`;
  return rounds;
};

export const plan = (
  input: PlanInput,
  target: Target,
  budgetS: number,
): { text: string; recommendation: number | string } => {
  const { roundS, setupS, lines, missing } = estimate(input);
  const out = [`walls per round, s (${input.engines.join(" / ")}):`, ...lines];
  if (missing.length > 0)
    out.push(`  no record for ${missing.join(", ")}: run --mode=smoke on them first`);
  out.push(
    `per round ≈ ${roundS.toFixed(1)} s (with ${ROUND_OVERHEAD_S} s for the quiet check and record write), setup ≈ ${setupS.toFixed(0)} s`,
  );
  const listed = input.engines.map(
    (engine) => [engine, sigmaOf(input.runs, engine, input.cases, target.kind)] as const,
  );
  out.push(`σ (A/A): ${listed.map(([engine, sigma]) => sigmaText(engine, sigma)).join("; ")}`);
  // The judged engines decide the rounds (every listed engine when none is judged)
  const judged = listed.filter(([engine]) => ENGINES[engine]?.role === "judged");
  const sigmas = judged.length > 0 ? judged : listed;
  if (sigmas.length < listed.length)
    out.push(
      `rounds and reach count judged engines only: ${listed
        .filter((entry) => !sigmas.includes(entry))
        .map(([engine]) => engine)
        .join(", ")} not counted (information)`,
    );
  const floor = target.kind === "geo" ? FLOOR_GEOMEAN : FLOOR_CASE;
  const needed = sigmas.map(([engine, sigma]) => ({
    engine,
    sigma,
    count:
      sigma === undefined ? undefined : roundsFor(sigmaValue(sigma, target), target.effect, floor),
  }));
  // An engine with no σ needs rounds no one knows: the others' (at least MIN_ROUNDS) are a floor, but
  // none reaches a target at the floor (`roundsFor`), engines with no σ included
  const unknown = needed.filter(({ sigma }) => sigma === undefined).map(({ engine }) => engine);
  const reached =
    target.effect > floor
    && needed.every(({ sigma, count }) => sigma === undefined || count !== undefined);
  // Each a count where `*` peaks, so the most of them is one too
  const rounds = reached
    ? Math.max(MIN_ROUNDS, ...needed.map(({ count }) => count ?? MIN_ROUNDS))
    : undefined;
  // A missing wall leaves the minutes and the budget's rounds unknown (its round would count as
  // free: hundreds of rounds would "fit", each searched below with rulePower)
  const fit = missing.length > 0 ? undefined : fitRounds(budgetS, setupS, roundS);
  const per = needed
    .map(({ engine, sigma, count }) => `${engine} ${count ?? (sigma === undefined ? "?" : "none")}`)
    .join(", ");
  const what = `${target.kind} ${(target.effect * 100).toFixed(0)}%${target.p75 ? " (p75 case)" : ""}`;
  let total = `none up to ${MAX_PLAN_ROUNDS} rounds${target.effect <= floor ? ` (at the ${(floor * 100).toFixed(0)}% floor or under it, * marks a change at most about half the time)` : ""}`;
  if (rounds !== undefined) total = `${unknown.length > 0 ? "at least " : ""}${rounds} rounds`;
  let time = "minutes unknown (walls missing)";
  if (fit !== undefined) {
    const budget = `the ${(budgetS / 60).toFixed(0)}-min budget fits ${fit} rounds`;
    if (rounds === undefined) time = `(${budget})`;
    else if (unknown.length > 0)
      time = `minutes unknown (no A/A σ for ${unknown.join(", ")}; ${budget})`;
    else
      time = `≈ ${((setupS + rounds * roundS) / 60).toFixed(1)} min: ${rounds <= fit ? "fits" : "over"} (${budget})`;
  }
  out.push(
    `rounds where * catches ${what} 80% of the time (stats.ts rulePower at the ${target.kind === "geo" ? "geomean's σ" : "robust case σ"}, as below and in the report's resolving power): ${per} -> ${total} ${time}`,
    ...reachLines({ input, target, budgetS, sigmas, rounds, fit }),
  );
  return {
    text: out.join("\n"),
    recommendation: recommend(budgetS, missing, unknown, rounds, fit),
  };
};

export const planText = (input: PlanInput, target: Target, budgetS: number): string =>
  plan(input, target, budgetS).text;
