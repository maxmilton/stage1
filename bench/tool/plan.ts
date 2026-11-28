// Planning from measured walls: s per round per (engine, variant) from the newest records that ran
// it (this tool's records/<suite>/ and the suite's history), σ from their A/A columns (both from
// records of the same --cases first; unclean cells left out, report.ts `masked`; per case a robust
// σ, stats.ts `noiseOf`; on the record's per-round value, report.ts `perRoundOf`), and the rounds a
// target effect needs at 80% power, two-sided α = 5%: n = ((1.96 + 0.84)·σ / ln(1 + d))², + 2
// rounds below 10 and + 1 above (t; per case at the robust σ, so fewer than the report's SD-based
// ± needs where a process slowed), at least MIN_ROUNDS, up to the next count where `*` peaks
// (stats.ts `isGood`: a run stops at its --rounds), and what the report's `*` rule catches at
// those rounds (stats.ts rulePower: less, K of R being a sign test), or, when the budget cuts them,
// at the largest round count where `*` peaks that fits (stats.ts `isGood`; none below MIN_ROUNDS);
// a short budget also gets the smaller engine sets that fit (`subsetLines`). A smoke record's
// walls become its printed full-size estimate (an upper bound), marked est.; an engine with no
// record for a variant takes that variant's slowest known engine, marked; old engine names stand
// in for new ones, marked. Rounds and the reach of `*` count the judged arms only (information arms
// still count in the walls and the budget); an engine with no A/A record has no σ ("?"), never a
// borrowed one.
//   bun bench/tool/bench.ts plan <suite> [column…] [--engines=…] [--cases=…] [--target=geo:1%|case:3%[@p75]] [--budget=20m]

// Records come from JSON, so lookups the types call total can miss
// oxlint-disable node/no-sync typescript/no-unnecessary-condition no-continue oxclippy/similar-names

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { RECORDS } from "./config.ts";
import { ENGINES, pageFamily } from "./engines.ts";
import type { RunRecord } from "./record.ts";
import { masked, perRoundOf } from "./report.ts";
import {
  capOf,
  FLOOR_CASE,
  FLOOR_GEOMEAN,
  isGood,
  kOf,
  largestGood,
  median,
  MIN_ROUNDS,
  nextGood,
  noiseOf,
  type Paired,
  paired,
  rulePower,
} from "./stats.ts";
import { variantOf } from "./suite.ts";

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
 * rounds, prelude, every case), and for the arms that borrow chromium's (chrome-turbolev,
 * chrome-fieldtrial) of its chrome-turbolev in an earlier one (2026-11-19, 18 rounds, without the
 * prelude), which replaced an older harness's SD-based σ.
 */
const FALLBACK_SIGMA: Record<string, Sigma> = {
  bun: { geo: 0.014, caseMed: 0.037, caseP75: 0.049, from: "store A/A, built in" },
  node: { geo: 0.016, caseMed: 0.034, caseP75: 0.059, from: "store A/A, built in" },
  chrome: { geo: 0.008, caseMed: 0.019, caseP75: 0.037, from: "store A/A, built in" },
  "chrome-maglev": { geo: 0.012, caseMed: 0.016, caseP75: 0.024, from: "store A/A, built in" },
  chromium: { geo: 0.011, caseMed: 0.021, caseP75: 0.031, from: "store A/A, built in" },
};

export interface Loaded {
  file: string;
  run: RunRecord;
}

/** The run records in `paths` (files or directories), newest first. */
export const loadRecords = (paths: string[]): Loaded[] => {
  const files = paths.flatMap((path) => {
    if (!existsSync(path)) return [];
    if (!statSync(path).isDirectory()) return [path];
    return readdirSync(path)
      .filter((name) => name.endsWith(".json"))
      .map((name) => `${path}/${name}`);
  });
  const loaded: Loaded[] = [];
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

export const suiteRecords = (suite: string, history: string[] = []): Loaded[] =>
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
  for (const [kase, { columns }] of Object.entries(run.results[engine] ?? {})) {
    const samples = kase.startsWith("mem")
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
const wallIn = ({ file, run }: Loaded, name: string, variant: string): Wall | undefined => {
  const column = run.columns.find(
    (each) => variantOf(each) === variant && run.wall[name]?.[each] !== undefined,
  );
  if (column === undefined) return undefined;
  const seconds = run.smoke
    ? smokeEstimate(run, name, column)
    : sum(Object.values(run.wall[name][column])) / run.rounds / 1000;
  return seconds === undefined ? undefined : { seconds, from: short(file) };
};

/**
 * s per round of `variant` on `engine` (or an alias), from the newest record in this order: the
 * same --cases before any other (other cases are another workload: full-suite walls planned a
 * two-case run 3.6–9× too long per engine), then measured full-size walls before smoke estimates,
 * then the engine before its aliases.
 */
const directWall = (
  runs: Loaded[],
  engine: string,
  variant: string,
  cases: string,
): Wall | undefined => {
  const names = [engine, ...(ALIASES[engine] ?? [])];
  const tiers = [true, false].flatMap((same) =>
    [false, true].flatMap((smoke) => names.map((name) => ({ same, smoke, name }))),
  );
  for (const { same, smoke, name } of tiers) {
    for (const loaded of runs) {
      const wall =
        loaded.run.smoke === smoke && (loaded.run.cases === cases) === same
          ? wallIn(loaded, name, variant)
          : undefined;
      if (wall !== undefined) {
        const notes = [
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
  runs: Loaded[],
  engines: string[],
  engine: string,
  variant: string,
  cases: string,
): Wall | undefined => {
  const direct = directWall(runs, engine, variant, cases);
  if (direct !== undefined) return direct;
  let slowest: Wall | undefined;
  for (const other of engines) {
    const wall = other === engine ? undefined : directWall(runs, other, variant, cases);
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

/** The A/A twin's comparisons to the base over an engine's timed cases (not mem, not cold). */
const aaPairs = (run: RunRecord, engine: string, base: string, aa: string): Paired[] =>
  Object.entries(run.results[engine]).flatMap(([kase, { columns }]) => {
    const left = columns[base];
    const right = columns[aa];
    if (kase.startsWith("mem") || kase.startsWith("cold") || !left || !right) return [];
    const compared = paired(left.rounds, right.rounds, perRoundOf(run));
    return compared === undefined ? [] : [compared];
  });

/**
 * A/A noise of `engine` (or an alias) from the newest record with a `base~tag` column and ≥
 * MIN_ROUNDS rounds, its unclean cells left out (stats.ts `noiseOf`): of the same --cases before
 * any other, as for walls (the σ of a two-case geomean is not a full suite's: one two-case record's
 * set every full-suite plan after it), marked. Never an older version's block run's: its rounds mix
 * treatments and a warm-up (its walls still count: the treatments run at the same speed).
 */
export const sigmaOf = (runs: Loaded[], engine: string, cases: string): Sigma | undefined => {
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
      const noise = noiseOf(aaPairs(masked(run), name, base, aa));
      if (noise !== undefined) {
        return {
          geo: noise.geo,
          caseMed: noise.caseMed,
          caseP75: noise.caseP75,
          from: `${short(file)}${name === engine ? "" : ` via ${name}`}${same ? "" : `, cases /${run.cases}/`}${perRoundOf(run) === "min" ? ", per-round min" : ""}`,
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

/** Rounds for 80% power at α = 5% two-sided (t interval, MWU), at least MIN_ROUNDS. */
export const roundsFor = (sigma: number, effect: number): number => {
  const normal = Math.ceil(((2.8 * sigma) / Math.log1p(effect)) ** 2);
  return Math.max(MIN_ROUNDS, normal + (normal < 10 ? 2 : 1));
};

export interface Target {
  kind: "geo" | "case";
  effect: number;
  p75: boolean;
}
export const parseTarget = (text: string): Target => {
  const groups = /^(?<kind>geo|case):(?<effect>[\d.]+)%(?<p75>@p75)?$/u.exec(text)?.groups;
  if (groups === undefined) throw new Error(`--target=${text}: geo:<d>% or case:<d>%[@p75]`);
  return {
    kind: groups["kind"] as Target["kind"],
    effect: Number(groups["effect"]) / 100,
    p75: groups["p75"] !== undefined,
  };
};

export interface PlanInput {
  runs: Loaded[];
  columns: string[];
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
}: PlanInput): Estimate => {
  const lines: string[] = [];
  const missing: string[] = [];
  let roundS = ROUND_OVERHEAD_S;
  let rough = false;
  for (const column of columns) {
    const cells: string[] = [];
    for (const engine of engines) {
      const wall = wallOf(runs, engines, engine, variantOf(column), cases);
      if (wall === undefined) missing.push(`${engine} ${column}`);
      else roundS += wall.seconds;
      rough ||= wall?.note !== undefined;
      cells.push(
        wall === undefined
          ? "?"
          : `${wall.seconds.toFixed(1)}${wall.note === undefined ? "" : ` (${wall.note}; ${wall.from})`}`,
      );
    }
    lines.push(`  ${column}: ${cells.join(" / ")}`);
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
    : `${engine} geo ${(sigma.geo * 100).toFixed(1)}% case robust ${(sigma.caseMed * 100).toFixed(1)}/${(sigma.caseP75 * 100).toFixed(1)}% (${sigma.from})`;

/**
 * From how many rounds `*` catches the target with 80% power on every arm of `sigmas` (each with
 * a σ), within the `fit` rounds the budget fits, over the counts where its power peaks (stats.ts
 * `isGood`): " from N rounds" or " within the N rounds that fit: no".
 */
const reachOf = (
  sigmas: readonly (readonly [string, Sigma | undefined])[],
  target: Target,
  floor: number,
  fit: number,
): string => {
  for (let count = MIN_ROUNDS; count <= fit; count++) {
    if (!isGood(count)) continue;
    const all = sigmas.every(
      ([, sigma]) =>
        sigma !== undefined
        && rulePower(sigmaValue(sigma, target), target.effect, count, floor) >= 0.8,
    );
    if (all) return ` from ${count} rounds`;
  }
  return ` within the ${fit} rounds that fit: no`;
};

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
  const sigmas = new Map(pool.map((engine) => [engine, sigmaOf(input.runs, engine, input.cases)]));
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

/** What `reachLines` weighs: planText's rounds, the budget's, and the arms that count. */
interface Reach {
  input: PlanInput;
  target: Target;
  budgetS: number;
  sigmas: readonly (readonly [string, Sigma | undefined])[];
  /** Whether `sigmas` are the judged arms (else every listed one). */
  judged: boolean;
  rounds: number;
  /** Rounds the budget fits (undefined: walls missing). */
  fit: number | undefined;
  /** Arms with no σ. */
  unknown: readonly string[];
}

/**
 * After the rounds: what unclean cells add, what `*` catches at the rounds that will run (as
 * planned, else the largest count where it peaks that the budget fits), or that no `*` is possible
 * below MIN_ROUNDS; and when the budget cuts the rounds, the smaller engine sets that fit.
 */
const reachLines = ({
  input,
  target,
  budgetS,
  sigmas,
  judged,
  rounds,
  fit,
  unknown,
}: Reach): string[] => {
  const out: string[] = [];
  const what = `${target.kind} ${(target.effect * 100).toFixed(0)}%${target.p75 ? " (p75 case)" : ""}`;
  if (fit !== undefined)
    out.push(
      `unclean cells: a timed run goes on past --rounds until every (engine, group) cell has that many clean rounds, to at most the largest count where * peaks up to twice as many (${capOf(rounds, true)} with --rounds=${rounds}), as the budget allows`,
    );
  // What `*` itself catches: K of R + floor + band (stats.ts rulePower), at the rounds that will run
  const floor = target.kind === "geo" ? FLOOR_GEOMEAN : FLOOR_CASE;
  const at = fit === undefined || rounds <= fit ? rounds : largestGood(fit);
  if (at === undefined) {
    out.push(
      `no \`*\` possible: the ${(budgetS / 60).toFixed(0)}-min budget fits ${fit} rounds, fewer than the ${MIN_ROUNDS} the sign test needs`,
    );
  } else {
    const powers = sigmas.map(([engine, sigma]) =>
      sigma === undefined
        ? `${engine} ?`
        : `${engine} ${(100 * rulePower(sigmaValue(sigma, target), target.effect, at, floor)).toFixed(0)}%`,
    );
    let reachText = " within the budget: unknown (walls missing)";
    if (fit !== undefined)
      reachText =
        unknown.length > 0
          ? `: unknown (no A/A σ for ${unknown.join(", ")})`
          : reachOf(sigmas, target, floor, fit);
    out.push(
      `* (≥ ${(floor * 100).toFixed(0)}% floor, outside the A/A band, K of R rounds on its side by the 5% sign test: ${kOf(at)} of ${at}) catches ${what} at ${at} rounds: ${powers.join(", ")}; 80% on ${judged ? "every judged engine" : "every engine"}${reachText}${target.effect <= floor ? " (a change at the floor is marked at most about half the time)" : ""}`,
    );
  }
  if (fit === undefined || (at ?? 0) >= rounds || input.engines.length < 2) return out;
  const subsets = subsetLines(input, target, budgetS);
  return [
    ...out,
    subsets.length === 0
      ? `no smaller engine set fits ${MIN_ROUNDS} rounds in this budget either`
      : `smaller engine sets in this budget (s per round, the most rounds where * peaks that fit, its chance of catching ${what} there):`,
    ...subsets,
  ];
};

/** The `plan` command's text. */
export const planText = (input: PlanInput, target: Target, budgetS: number): string => {
  const { roundS, setupS, lines, missing } = estimate(input);
  const out = [`walls per round, s (${input.engines.join(" / ")}):`, ...lines];
  if (missing.length > 0)
    out.push(`  no record for ${missing.join(", ")}: run --mode=smoke on them first`);
  out.push(
    `per round ≈ ${roundS.toFixed(1)} s (with ${ROUND_OVERHEAD_S} s for the quiet check and record write), setup ≈ ${setupS.toFixed(0)} s`,
  );
  const listed = input.engines.map(
    (engine) => [engine, sigmaOf(input.runs, engine, input.cases)] as const,
  );
  out.push(`σ (A/A): ${listed.map(([engine, sigma]) => sigmaText(engine, sigma)).join("; ")}`);
  // The judged arms decide the rounds (every listed arm when none is judged)
  const judged = listed.filter(([engine]) => ENGINES[engine]?.role === "judged");
  const sigmas = judged.length > 0 ? judged : listed;
  if (sigmas.length < listed.length)
    out.push(
      `rounds and reach count judged arms only: ${listed
        .filter((entry) => !sigmas.includes(entry))
        .map(([engine]) => engine)
        .join(", ")} not counted (information)`,
    );
  const needed = sigmas.map(
    ([engine, sigma]) =>
      [
        engine,
        sigma === undefined ? undefined : roundsFor(sigmaValue(sigma, target), target.effect),
      ] as const,
  );
  // An arm with no σ needs rounds no one knows: the others' (at least MIN_ROUNDS) are a floor
  const unknown = needed.filter(([, count]) => count === undefined).map(([engine]) => engine);
  const most = Math.max(MIN_ROUNDS, ...needed.map(([, count]) => count ?? MIN_ROUNDS));
  // A count where `*` peaks (stats.ts `isGood`): a run stops at its --rounds
  const rounds = nextGood(most - 1);
  const minutes = (setupS + rounds * roundS) / 60;
  // A missing wall leaves the minutes and the budget's rounds unknown (its round would count as
  // free: hundreds of rounds would "fit", each searched below with rulePower)
  const fit = missing.length > 0 ? undefined : fitRounds(budgetS, setupS, roundS);
  const per = needed.map(([engine, count]) => `${engine} ${count ?? "?"}`).join(", ");
  const what = `${target.kind} ${(target.effect * 100).toFixed(0)}%${target.p75 ? " (p75 case)" : ""}`;
  const noSigma = `no A/A σ for ${unknown.join(", ")}`;
  let time = "minutes unknown (walls missing)";
  if (fit !== undefined) {
    const budget = `the ${(budgetS / 60).toFixed(0)}-min budget fits ${fit} rounds`;
    time =
      unknown.length > 0
        ? `minutes unknown (${noSigma}; ${budget})`
        : `≈ ${minutes.toFixed(1)} min: ${rounds <= fit ? "fits" : "over"} (${budget})`;
  }
  out.push(
    `rounds for ${what} at 80% power (${target.kind === "geo" ? "t interval / MWU" : "normal model at the robust σ; the report's ± reads an SD"}): ${per} -> ${unknown.length > 0 ? `at least ${rounds}` : rounds} rounds${rounds > most ? " (the next count where * peaks)" : ""} ${time}`,
    ...reachLines({
      input,
      target,
      budgetS,
      sigmas,
      judged: judged.length > 0,
      rounds,
      fit,
      unknown,
    }),
  );
  return out.join("\n");
};
