// Analysis and report of a run record (this tool's, or an older harness's): per engine, every
// column's create/get/set (the suite's picks) beside its geomean, each a pooled-median ratio to the
// base ± the 95% t half-width of the per-round paired ratios, `*` when real by the decision rule
// (stats.ts); then the A/A calibration, what `*` can catch at this run's own A/A σ and clean
// rounds, the real per-case changes, bimodal cells, cases whose two estimates disagree, the cases
// the per-round min's guard held back (a record of `run --per-round=min`), and the run's
// diagnostics (its gate waits and redos among them). Unclean cells (`masked`) are left out of every
// statistic. `--cases` (and every run's .txt) adds the per-case tables.
//   bun bench/tool/bench.ts report <run.json> [--base=<column>] [--pick=create:create4,…] [--cases]

// Records come from JSON, so lookups the types call total can miss; maps are filled before reads
// oxlint-disable typescript/no-unnecessary-condition typescript/no-non-null-assertion no-continue
// oxlint-disable oxclippy/similar-names no-nested-ternary unicorn/no-nested-ternary

import { BENCH_SLICE, BUSY_MAX } from "./config.ts";
import { type Check, ENGINES, NO_GC_NOTE } from "./engines.ts";
import type { PageFacts } from "./hosts/browsers.ts";
import { freqChanges } from "./machine.ts";
import type { Cell, Git, ProcRecord, RedoMode, RunRecord } from "./record.ts";
import {
  bimodal,
  BIMODAL_GAP,
  detectable,
  disagree,
  FLOOR_CASE,
  FLOOR_GEOMEAN,
  geomean,
  geomeanOf,
  guarded,
  isReal,
  kOf,
  mean,
  median,
  MIN_GUARD,
  MIN_ROUNDS,
  minGap,
  type Noise,
  noiseOf,
  type Paired,
  paired,
  type PerRound,
  quantile,
  type Rounds,
  roundsRatio,
} from "./stats.ts";

/**
 * Picks for records that carry none: the first family whose cases exist (the store suite's, then an
 * older harness's).
 */
const FALLBACK_PICKS: [string, string][][] = [
  [
    ["create", "create4"],
    ["get", "read4"],
    ["set", "write_nosub"],
    ["effect", "write_effect"],
    ["app", "component"],
  ],
  [
    ["create", "create_1k"],
    ["set", "write_sub1"],
    ["sub", "sub_first"],
    ["batch", "batch_s4"],
    ["app", "app_mixed"],
  ],
];

export const isMem = (kase: string): boolean => kase.startsWith("mem");
/** In geomeans and A/A lines: not cold (mem cases never get ratios: engineStats). */
const isTimed = (kase: string): boolean => !kase.startsWith("cold");

/** Items listed inline before "… +N" in the concise report. */
const LIST_MAX = 8;

// ── unclean cells ──

/** The run's loud threshold (config.ts `busyMaxFor`); a record from before it: BUSY_MAX. */
export const busyMaxOf = (run: Pick<RunRecord, "busyMax">): number => run.busyMax ?? BUSY_MAX;
/** The run's clean threshold (config.ts `cleanMaxFor`); a record from before it: `busyMaxOf`. */
export const cleanMaxOf = (run: Pick<RunRecord, "busyMax" | "cleanMax">): number =>
  run.cleanMax ?? busyMaxOf(run);

/** A counted process (no redo replaced it) that saw more than `max` cores busy outside the run. */
export const isOver = (proc: Pick<ProcRecord, "busy" | "replaced">, max: number): boolean =>
  !(proc.replaced ?? false) && proc.busy !== undefined && proc.busy > max;

/**
 * The unclean (round, engine, group) cells, "engine group round": a counted process of it saw more
 * than the clean threshold.
 */
export const uncleanCells = (run: RunRecord): Set<string> => {
  const cleanMax = cleanMaxOf(run);
  return new Set(
    (run.procs ?? [])
      .filter((proc) => isOver(proc, cleanMax))
      .map(({ engine, group, round }) => `${engine} ${group} ${round}`),
  );
};

/**
 * The record every statistic reads: each unclean cell's round emptied in every column of its timed
 * cases (mem cases count bytes, the same under any load); the record itself when none is unclean.
 */
export const masked = (run: RunRecord): RunRecord => {
  const loud = uncleanCells(run);
  if (loud.size === 0) return run;
  const results = Object.fromEntries(
    Object.entries(run.results).map(([engine, byCase]) => [
      engine,
      Object.fromEntries(
        Object.entries(byCase).map(([kase, entry]) => {
          if (isMem(kase)) return [kase, entry];
          const columns = Object.fromEntries(
            Object.entries(entry.columns).map(([column, cell]) => [
              column,
              cell && {
                ...cell,
                rounds: cell.rounds.map((samples, round) =>
                  loud.has(`${engine} ${entry.suite} ${round}`) ? [] : samples,
                ),
              },
            ]),
          );
          return [kase, { ...entry, columns }];
        }),
      ),
    ]),
  );
  return { ...run, results };
};

export interface CaseStat {
  median: number;
  mean: number;
  samples: number;
  sampleMs: number;
  ratioMedian?: number;
  ratioMean?: number;
  /** The per-round paired estimate (stats.ts `roundsRatio`). */
  ratioRounds?: number;
  roundRatios?: number[];
  ratioFirst?: number;
  half?: number;
  /** Mann-Whitney p on the per-round values. */
  mwu?: number;
  /** Paired rounds and how many lie on the ratio's side. */
  pairedRounds?: number;
  side?: number;
  /** The A/A |ratio − 1| for this case (0 without an A/A column). */
  band?: number;
  real?: boolean;
  /**
   * Per-round min only: the min-based per-round estimate over the median-based one, − 1 (stats.ts
   * `minGap`), and whether the guard held back a `*` the rule gave on the min (more than MIN_GUARD
   * apart, and none on the median).
   */
  minGap?: number;
  held?: boolean;
  bimodal?: string;
}

export interface GeoStat {
  ratio: number;
  half: number;
  cases: number;
  first?: number;
  rounds: number;
  side: number;
  band: number;
  real: boolean;
}

type EngineSummary = Record<string, Record<string, CaseStat | null>>;

/** An engine's A/A noise over timed cases, and its (mem-less) cases with too few clean rounds. */
export interface EngineNoise {
  aa?: Noise;
  cases: number;
  /** Cases whose base has fewer than MIN_ROUNDS clean rounds: no `*` possible there. */
  few: number;
  /** Rounds with a clean case, and the median case's clean rounds (rounded down), of the base. */
  rounds: number;
  caseRounds: number;
}

export interface Analysis {
  base: string;
  aa?: string;
  summary: Record<string, EngineSummary>;
  geomeans: Record<string, Record<string, GeoStat>>;
  noise: Record<string, EngineNoise>;
}

const pooled = (cell: Cell): number[] => cell.rounds.flatMap((samples) => samples ?? []);
const firstSample = (cell: Cell): number =>
  median(cell.rounds.flatMap((samples) => (samples?.length ? [samples[0]] : [])));

/** A column's own numbers in one case: per-op (ns, or bytes for mem) medians, and modes. */
const ownStat = (kase: string, cell: Cell): CaseStat | undefined => {
  const samples = pooled(cell);
  if (samples.length === 0) return undefined;
  const perOp = isMem(kase) ? samples : samples.map((ms) => (ms * 1e6) / cell.ops);
  const modes = isMem(kase) ? undefined : bimodal(cell.rounds);
  return {
    median: median(perOp),
    mean: mean(perOp),
    samples: perOp.length,
    sampleMs: median(samples),
    ...(modes !== undefined && { bimodal: modes }),
  };
};

/** The record's per-round value (stats.ts `PerRound`): a record without one is median. */
export const perRoundOf = (run: Pick<RunRecord, "perRound">): PerRound => run.perRound ?? "median";

/**
 * What a case's comparison `compared` (on the record's per-round value) gives its column's geomean:
 * itself, but under the min its median-based comparison where the two lie past the guard (stats.ts
 * `guarded`); and under the min that comparison (`byMedian`, whose verdict the guard defers to:
 * `analyse`) and their gap (stats.ts `minGap`).
 */
const forGeomean = (
  perRound: PerRound,
  base: Rounds,
  column: Rounds,
  compared: Paired,
): { geo: Paired; byMedian?: Paired; gap?: number } => {
  if (perRound === "median") return { geo: compared };
  // Both sides have the rounds `compared` pairs, so the median's pairs them too
  const byMedian = paired(base, column)!;
  const gap = minGap(compared, byMedian);
  return { geo: guarded(gap) ? byMedian : compared, byMedian, ...(gap !== undefined && { gap }) };
};

/**
 * One engine: every case's stats, and each column's paired comparisons to the base by case (on the
 * record's per-round value; under the min, each with its median-based one too: `byMedian`), and
 * those its geomean reads (`geoPairs`, `forGeomean`).
 */
const engineStats = (
  run: RunRecord,
  engine: string,
  base: string,
): {
  stats: EngineSummary;
  pairs: Map<string, Map<string, Paired>>;
  byMedian: Map<string, Map<string, Paired>>;
  geoPairs: Map<string, Map<string, Paired>>;
} => {
  const perRound = perRoundOf(run);
  const stats: EngineSummary = {};
  const pairs = new Map<string, Map<string, Paired>>();
  const onMedian = new Map<string, Map<string, Paired>>();
  const geoPairs = new Map<string, Map<string, Paired>>();
  for (const [kase, { columns }] of Object.entries(run.results[engine] ?? {})) {
    const byColumn: Record<string, CaseStat | null> = {};
    stats[kase] = byColumn;
    for (const column of run.columns) {
      const cell = columns[column];
      if (cell === null) byColumn[column] = null;
      const own = cell ? ownStat(kase, cell) : undefined;
      if (own !== undefined) byColumn[column] = own;
    }
    const baseCell = columns[base];
    const baseStat = byColumn[base];
    if (!baseCell || !baseStat || isMem(kase)) continue;
    for (const column of run.columns) {
      const cell = columns[column];
      const stat = byColumn[column];
      const compared =
        column === base || !cell || !stat
          ? undefined
          : paired(baseCell.rounds, cell.rounds, perRound);
      if (compared === undefined || !cell || !stat) continue;
      if (!pairs.has(column)) {
        pairs.set(column, new Map());
        onMedian.set(column, new Map());
        geoPairs.set(column, new Map());
      }
      pairs.get(column)!.set(kase, compared);
      Object.assign(stat, {
        ratioMedian: compared.ratio,
        ratioMean: stat.mean / baseStat.mean,
        ratioRounds: roundsRatio(compared),
        roundRatios: compared.byRound.filter((value) => value !== undefined),
        ratioFirst: firstSample(cell) / firstSample(baseCell),
        half: compared.half,
        mwu: compared.mwu,
        pairedRounds: compared.rounds,
        side: compared.side,
      });
      const { geo, byMedian, gap } = forGeomean(perRound, baseCell.rounds, cell.rounds, compared);
      if (gap !== undefined) stat.minGap = gap;
      if (byMedian !== undefined) onMedian.get(column)!.set(kase, byMedian);
      geoPairs.get(column)!.set(kase, geo);
    }
  }
  return { stats, pairs, byMedian: onMedian, geoPairs };
};

/**
 * A column's geomean over its timed cases (`byCase`: engineStats' `geoPairs`), its A/A band over
 * the same cases, and the verdict.
 */
const geoStat = (
  byCase: Map<string, Paired>,
  stats: EngineSummary,
  column: string,
  aaPairs: Map<string, Paired> | undefined,
): GeoStat | undefined => {
  const timed = [...byCase].filter(([kase]) => isTimed(kase));
  if (timed.length === 0) return undefined;
  const geo = geomeanOf(timed.map(([, compared]) => compared));
  // Over the cases the twin has: a twin that lost a case (a failed process) still bands the geomean
  const aaTimed = timed.map(([kase]) => aaPairs?.get(kase)).filter((value) => value !== undefined);
  const band = aaTimed.length > 0 ? Math.abs(geomean(aaTimed.map((each) => each.ratio)) - 1) : 0;
  const firsts = timed
    .map(([kase]) => stats[kase][column]!.ratioFirst!)
    .filter((value) => Number.isFinite(value));
  return {
    ratio: geo.ratio,
    half: geo.half,
    cases: timed.length,
    ...(firsts.length > 0 && { first: geomean(firsts) }),
    rounds: geo.rounds,
    side: geo.side,
    band,
    real: isReal(geo, band, FLOOR_GEOMEAN),
  };
};

/** An engine's noise (`EngineNoise`) in a masked record. */
const noiseIn = (
  run: RunRecord,
  engine: string,
  base: string,
  aaPairs: Map<string, Paired> | undefined,
): EngineNoise => {
  const aa = noiseOf(
    [...(aaPairs ?? [])].filter(([kase]) => isTimed(kase)).map(([, each]) => each),
  );
  const present = Object.entries(run.results[engine] ?? {}).flatMap(([kase, { columns }]) => {
    const cell = columns[base];
    if (isMem(kase) || !cell) return [];
    return [cell.rounds.flatMap((samples, round) => (samples?.length ? [round] : []))];
  });
  const clean = present.map((rounds) => rounds.length);
  return {
    ...(aa !== undefined && { aa }),
    cases: clean.length,
    few: clean.filter((rounds) => rounds < MIN_ROUNDS).length,
    rounds: new Set(present.flat()).size,
    caseRounds: clean.length === 0 ? 0 : Math.floor(median(clean)),
  };
};

/** Every statistic of `record`, its unclean cells left out (`masked`). */
export const analyse = (record: RunRecord, baseOption?: string): Analysis => {
  const run = masked(record);
  const base = baseOption ?? run.columns[0];
  const aa = run.columns.find((column) => column.startsWith(`${base}~`));
  const summary: Analysis["summary"] = {};
  const geomeans: Analysis["geomeans"] = {};
  const noise: Analysis["noise"] = {};
  for (const engine of run.engines.filter((name) => run.results[name] !== undefined)) {
    const { stats, pairs, byMedian, geoPairs } = engineStats(run, engine, base);
    summary[engine] = stats;
    geomeans[engine] = {};
    const aaPairs = aa === undefined ? undefined : pairs.get(aa);
    noise[engine] = noiseIn(run, engine, base, aaPairs);
    for (const [column, byCase] of pairs) {
      // Per case against the A/A column's |ratio − 1| for that case (so the twin itself never passes)
      for (const [kase, compared] of byCase) {
        const stat = stats[kase][column]!;
        const aaCompared = aaPairs?.get(kase);
        stat.band = aaCompared === undefined ? 0 : Math.abs(aaCompared.ratio - 1);
        // Under the per-round min, a `*` the median does not give is held back where the two lie
        // past the guard (stats.ts MIN_GUARD)
        const real = isReal(compared, stat.band, FLOOR_CASE);
        stat.real =
          real
          && (!guarded(stat.minGap)
            || isReal(byMedian.get(column)!.get(kase)!, stat.band, FLOOR_CASE));
        if (real && !stat.real) stat.held = true;
      }
      const geo = geoStat(geoPairs.get(column)!, stats, column, aaPairs);
      if (geo !== undefined) geomeans[engine][column] = geo;
    }
  }
  return { base, ...(aa !== undefined && { aa }), summary, geomeans, noise };
};

// ── text ──

const ratioText = (value: number): string =>
  value.toFixed(value >= 10 ? 1 : value >= 0.995 && value < 1.005 ? 3 : 2);
const pm = (half: number | undefined): string =>
  half !== undefined && Number.isFinite(half)
    ? ` ±${(half * 100).toFixed(half < 0.1 ? 1 : 0)}%`
    : "";
const time = (ns: number): string =>
  ns < 1e3
    ? `${ns.toPrecision(3)}ns`
    : ns < 1e6
      ? `${(ns / 1e3).toPrecision(3)}µs`
      : `${(ns / 1e6).toPrecision(3)}ms`;
const count = (value: number): string =>
  value >= 1e6
    ? `${Number((value / 1e6).toPrecision(3))}M`
    : value >= 1e3
      ? `${Number((value / 1e3).toPrecision(3))}k`
      : String(value);
const pct = (fraction: number): string => `${(fraction * 100).toFixed(1)}%`;

/** Whether a case's pooled-median and per-round estimates disagree (stats.ts `disagree`). */
const disagrees = (stat: CaseStat): boolean =>
  stat.ratioMedian !== undefined
  && stat.ratioRounds !== undefined
  && stat.half !== undefined
  && disagree(stat.ratioMedian, stat.ratioRounds, stat.half);

/**
 * A ratio cell: value, `*` real, `~` bimodal (either side), `!` the two estimates disagree, ±
 * half-width.
 */
const cellText = (
  stat: CaseStat | null | undefined,
  baseStat: CaseStat | null | undefined,
): string => {
  if (stat === null) return "n/a";
  if (stat?.ratioMedian === undefined) return "-";
  const modes = stat.bimodal !== undefined || baseStat?.bimodal !== undefined ? "~" : "";
  return `${ratioText(stat.ratioMedian)}${stat.real ? "*" : ""}${modes}${disagrees(stat) ? "!" : ""}${pm(stat.half)}`;
};

const table = (head: string[], rows: string[][]): string[] => [
  `| ${head.join(" | ")} |`,
  `|${head.map((_, index) => (index === 0 ? "---" : "---:")).join("|")}|`,
  ...rows.map((row) => `| ${row.join(" | ")} |`),
];

const picksOf = (run: RunRecord, cases: EngineSummary, option?: string): [string, string][] => {
  if (option !== undefined)
    return option.split(",").map((pair) => pair.split(":") as [string, string]);
  const all =
    run.picks ?? FALLBACK_PICKS.find((family) => family.some(([, kase]) => kase in cases)) ?? [];
  return all.filter(([, kase]) => kase in cases);
};

const gitText = (label: string, { dir, sha, dirty, diff }: Git): string =>
  `${label} ${dir} ${sha ?? "?"}${dirty ? ` +${dirty} changed or untracked` : ""}${diff === undefined ? "" : ` (tracked diff ${diff})`}`;

/** "a×3 b×2 c×1 +2 more": counts of `values`, most first. */
const tally = (values: readonly (number | string)[], show = 4): string => {
  const counts = new Map<number | string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  const sorted = [...counts].toSorted((left, right) => right[1] - left[1]);
  const shown = sorted.slice(0, show).map(([value, times]) => `${value}×${times}`);
  return `${shown.join(" ")}${sorted.length > show ? ` +${sorted.length - show} more` : ""}`;
};

/**
 * Covariates of processes (a redo's originals left out): the CPUs they last ran on, their main
 * thread's run-queue wait, their huge-page share, the CPU count their engine saw, and with --perf
 * their clock; undefined for records without them.
 */
export const covariatesText = (procs: readonly ProcRecord[]): string | undefined => {
  const counted = procs.filter((proc) => !(proc.replaced ?? false));
  const last = counted.flatMap((proc) => (proc.cpu === undefined ? [] : [`cpu${proc.cpu}`]));
  if (last.length === 0) return undefined;
  const waits = counted.flatMap((proc) => proc.waitMs ?? []);
  const shares = counted.flatMap((proc) =>
    proc.waitMs === undefined || proc.runMs === undefined || proc.runMs + proc.waitMs <= 0
      ? []
      : [proc.waitMs / (proc.runMs + proc.waitMs)],
  );
  const huge = counted.flatMap((proc) =>
    proc.hugeKB === undefined || !proc.anonKB ? [] : [proc.hugeKB / proc.anonKB],
  );
  const seen = counted.flatMap((proc) => proc.cpus ?? []);
  const ghz = counted.flatMap((proc) => proc.ghz ?? []);
  return [
    `covariates (${counted.length} processes): last CPU ${tally(last)}`,
    ...(waits.length === 0
      ? []
      : [
          `run-queue wait median ${median(waits).toFixed(1)} ms, p90 ${quantile(waits, 0.9).toFixed(1)} ms (${pct(median(shares))} of run + wait)`,
        ]),
    ...(huge.length === 0 ? [] : [`huge pages median ${pct(median(huge))} of anonymous memory`]),
    ...(seen.length === 0 ? [] : [`CPU count seen ${tally(seen)}`]),
    ...(ghz.length === 0 ? [] : [`clock median ${median(ghz).toFixed(2)} GHz`]),
  ].join("; ");
};

/** An engine's covariates line, when its record has them. */
const covariateLines = (run: RunRecord, engine: string): string[] => {
  const text = covariatesText((run.procs ?? []).filter((proc) => proc.engine === engine));
  return text === undefined ? [] : [text];
};

/** Ranges of round numbers (1-based): "1-2,5". */
const roundRanges = (rounds: readonly number[]): string => {
  const parts: string[] = [];
  for (let at = 0; at < rounds.length;) {
    let end = at;
    while (end + 1 < rounds.length && rounds[end + 1] === rounds[end] + 1) end++;
    parts.push(end === at ? `${rounds[at] + 1}` : `${rounds[at] + 1}-${rounds[end] + 1}`);
    at = end + 1;
  }
  return parts.join(",");
};

/** Preflight warnings, and the yield settings a killed run left that this run cleared. */
const preflightLines = (run: RunRecord): string[] => {
  const lines: string[] = [];
  const warnings = (run.preflight ?? []).filter(({ level }) => level === "warn");
  if (run.preflight !== undefined)
    lines.push(
      warnings.length === 0
        ? `preflight: no warnings (${run.preflight.length} ok/info lines in the JSON)`
        : `preflight WARNINGS (${warnings.length}): ${warnings.map(({ text }) => text).join("; ")}`,
    );
  const cleared = run.cleared ?? [];
  if (cleared.length > 0)
    lines.push(`cleared yield settings a killed run left: ${cleared.join("; ")}`);
  if ((run.stopped ?? []).length > 0) lines.push(`stopped: ${run.stopped!.join("; ")}`);
  return lines;
};

/** The (round, engine, group) cells of `procs`. */
const cellsOf = (procs: readonly ProcRecord[]): string[] => [
  ...new Set(procs.map(({ round, engine, group }) => `round ${round + 1} ${engine} ${group}`)),
];

/**
 * The timed (round, engine, group) cells of a record's counted processes in its finished rounds
 * (heap groups, whose cases are all mem, left out), "engine group" -> round -> unclean.
 */
const timedCells = (run: RunRecord): Map<string, Map<number, boolean>> => {
  const timed = new Set(
    Object.entries(run.results).flatMap(([engine, byCase]) =>
      Object.entries(byCase).flatMap(([kase, { suite }]) =>
        isMem(kase) ? [] : [`${engine} ${suite}`],
      ),
    ),
  );
  const cleanMax = cleanMaxOf(run);
  const cells = new Map<string, Map<number, boolean>>();
  for (const proc of run.procs ?? []) {
    const key = `${proc.engine} ${proc.group}`;
    if ((proc.replaced ?? false) || proc.round >= run.rounds || !timed.has(key)) continue;
    const rounds = cells.get(key) ?? new Map<number, boolean>();
    cells.set(key, rounds);
    rounds.set(proc.round, (rounds.get(proc.round) ?? false) || isOver(proc, cleanMax));
  }
  return cells;
};

/** A record's burst redos (`RedoMode`; older records' true: at once, false: off). */
export const redoMode = (run: Pick<RunRecord, "redo">): RedoMode | undefined => {
  if (typeof run.redo !== "boolean") return run.redo;
  return run.redo ? "now" : "off";
};
const REDO_TEXT: Record<RedoMode, string> = {
  off: "off",
  now: "on, at once",
  gate: "on, after the gate",
};

/**
 * The burst redos: their mode, the cells redone, and those whose redo did not count (finished
 * rounds).
 */
const redoLines = (run: RunRecord): string[] => {
  const mode = redoMode(run);
  if (mode === undefined) return [];
  const redone = (run.procs ?? []).filter(
    (proc) => (proc.redo ?? false) && proc.round < run.rounds,
  );
  const cells = cellsOf(redone);
  const voided = cellsOf(redone.filter((proc) => proc.replaced ?? false));
  return [
    `burst redos (${REDO_TEXT[mode]}): ${cells.length === 0 ? "none" : `${cells.length} (${cells.join(", ")})`}${voided.length === 0 ? "" : `; ${voided.length} did not count (a redo process failed: the first pass stands): ${voided.join(", ")}`}`,
  ];
};

/**
 * The gate (timed records that have one): its waits for quiet after unclean passes, their seconds
 * in all (and as a share of the finished rounds' time) and the longest; the redos and the share
 * that came out clean (counted, no process over the clean threshold); the unclean timed cells left
 * out, of all, in the finished rounds; and the rounds a gate out of budget finished without gates.
 */
const gateLines = (run: RunRecord): string[] => {
  if (run.gateWindowMs === undefined || run.smoke) return [];
  const metas = run.roundsMeta ?? [];
  const waits = metas.reduce((sum, meta) => sum + (meta.gates ?? 0), 0);
  const waitS = metas.reduce((sum, meta) => sum + (meta.gateS ?? 0), 0);
  const roundsS = metas.reduce((sum, meta) => sum + meta.ms, 0) / 1000;
  const longest = Math.max(0, ...metas.map((meta) => meta.gateMaxS ?? 0));
  const rushed = metas.filter((meta) => meta.rushed ?? false).length;
  const cleanMax = cleanMaxOf(run);
  const redone = Map.groupBy(
    (run.procs ?? []).filter((proc) => (proc.redo ?? false) && proc.round < run.rounds),
    ({ round, engine, group }) => `${round} ${engine} ${group}`,
  );
  const clean = [...redone.values()].filter((list) =>
    list.every((proc) => !(proc.replaced ?? false) && !isOver(proc, cleanMax)),
  ).length;
  const redoText =
    redoMode(run) === "off"
      ? "off"
      : `${redone.size}${redone.size === 0 ? "" : ` (${pct(clean / redone.size)} clean)`}`;
  let loud = 0;
  let all = 0;
  for (const rounds of timedCells(run).values())
    for (const each of rounds.values()) {
      all++;
      loud += Number(each);
    }
  return [
    `gate: ${waits} waits, ${waitS.toFixed(0)} s (${pct(waitS / Math.max(1, roundsS))} of the rounds' time), longest ${longest.toFixed(1)} s; redos ${redoText}; unclean timed cells left out ${loud} of ${all}${rushed === 0 ? "" : `; rounds finished without gates (the budget) ${rushed}`}`,
  ];
};

/** An older version's yield treatments: arms and rounds (warm-up apart), settings, problems. */
const yieldLines = (run: RunRecord): string[] => {
  if (run.yield === undefined) return [];
  const metas = run.roundsMeta ?? [];
  const { arms, blockRounds, blockSeed, settings, problems } = run.yield;
  const byArm = arms.map((arm) => {
    const rounds = metas.filter((meta) => meta.treatment === arm);
    const warm = rounds.filter((meta) => meta.warmup ?? false).map((meta) => meta.round);
    const counted = rounds.filter((meta) => !(meta.warmup ?? false)).map((meta) => meta.round);
    return `${arm} ${counted.length === 0 ? "-" : roundRanges(counted)}${warm.length === 0 ? "" : ` (warm-up ${roundRanges(warm)})`}`;
  });
  const made = Object.entries(settings).map(
    ([arm, list]) =>
      `${arm}: ${list.length === 0 ? "none" : list.map(({ slice, property, value }) => `${slice} ${property}=${value}`).join(", ")}`,
  );
  const how =
    blockRounds === undefined
      ? arms.join(",")
      : `blocks of ${blockRounds} rounds (seed ${blockSeed}), rounds per arm ${byArm.join("; ")}`;
  return [
    `yield: ${how}; settings ${made.length === 0 ? "none" : made.join("; ")}${problems.length === 0 ? "" : `; PROBLEMS: ${problems.join("; ")}`}`,
  ];
};

/**
 * The machine per round: frequency policies (changes from the first round flagged), memory, power,
 * and the user slices' state at the first round end of each treatment.
 */
const machineLines = (run: RunRecord): string[] => {
  const metas = run.roundsMeta ?? [];
  const states = metas.filter((meta) => meta.machine !== undefined);
  if (states.length === 0) return [];
  const first = states[0].machine!;
  const changes = states.flatMap((meta) => {
    const changed = freqChanges(first, meta.machine!);
    return changed.length === 0 ? [] : [`round ${meta.round + 1}: ${changed.join(", ")}`];
  });
  const psi = states.flatMap((meta) => meta.machine?.memPsi10 ?? []);
  const avail = states.flatMap((meta) => meta.machine?.memAvailPct ?? []);
  const watts = metas.flatMap((meta) =>
    meta.energyJ === undefined || meta.ms <= 0 ? [] : [meta.energyJ / (meta.ms / 1000)],
  );
  const memory = [
    ...(psi.length === 0 ? [] : [`memory pressure avg10 max ${Math.max(...psi)}%`]),
    ...(avail.length === 0 ? [] : [`available min ${Math.min(...avail)}%`]),
    ...(watts.length === 0
      ? []
      : [`package power ${Math.min(...watts).toFixed(1)}-${Math.max(...watts).toFixed(1)} W`]),
  ];
  const slices = (meta: (typeof states)[number]): string =>
    Object.entries(meta.machine!.slices)
      .map(
        ([name, state]) =>
          `${name} w${state.weight ?? "?"} i${state.idle ?? "?"} ${state.cpus ?? "?"}`,
      )
      .join(", ");
  const shown = new Map<string, string>();
  for (const meta of states)
    if (!shown.has(meta.treatment ?? "")) shown.set(meta.treatment ?? "", slices(meta));
  return [
    `machine per round: governor ${first.governor}, EPP ${first.epp}, boost ${first.boost}, max ${first.maxKHz} kHz (cap ratio ${first.capRatio ?? "?"})${changes.length === 0 ? ", unchanged" : `; CHANGED ${changes.join("; ")}`}${memory.length === 0 ? "" : `; ${memory.join(", ")}`}`,
    // None read (no user manager, as in a cloud container): no line
    ...([...shown.values()].every((text) => text === "")
      ? []
      : [
          `slices at round ends (weight, cpu.idle, CPUs): ${[...shown].map(([arm, text]) => (arm === "" ? text : `${arm}: ${text}`)).join(" | ")}`,
        ]),
  ];
};

/** Tree accounting's line: what it lacks and its reads (none for a run in its systemd scope). */
const accountingLines = ({ accounting, treeReads: reads }: RunRecord): string[] =>
  accounting === "tree"
    ? [
        `accounting: the run's process tree (BENCH_ACCOUNTING=tree: no systemd scope, so no memory cap and no CPU pressure)${reads === undefined ? "" : `; ${reads.reads} reads, ${reads.retried} read again, ${reads.inconsistent} still inconsistent after ${reads.tries} tries, ${reads.backwards} went backwards`}`,
      ]
    : [];

/**
 * The run's noise lines: tree accounting's, where the online CPUs were read when not /sys,
 * preflight warnings, leftovers cleared, burst redos, the gate, an older record's yield treatments,
 * --weight, the machine per round, and --perf's reach.
 */
export const noiseLines = (run: RunRecord): string[] => [
  ...accountingLines(run),
  ...(run.cpusFrom === undefined
    ? []
    : [
        `online CPUs: from ${run.cpusFrom} (/sys/devices/system/cpu/online unreadable or empty), the thresholds' CPU count`,
      ]),
  ...preflightLines(run),
  ...redoLines(run),
  ...gateLines(run),
  ...yieldLines(run),
  ...(run.weight === undefined
    ? []
    : [`--weight: ${BENCH_SLICE} CPUWeight ${run.weight} while the run held the lock`]),
  ...machineLines(run),
  ...(run.perf === undefined ? [] : [`perf: hosts ${run.perf.hosts}; energy ${run.perf.energy}`]),
];

/**
 * The unclean cells (none without per-process load readings), in all and per engine, and the clean
 * rounds per (engine, group) cell against the run's target, or its rounds when the budget cut it
 * (timed runs).
 */
const uncleanLines = (run: RunRecord): string[] => {
  if (!(run.procs ?? []).some((proc) => proc.busy !== undefined)) return [];
  const cells = timedCells(run);
  const engines = new Map<string, { loud: number; all: number }>();
  let loud = 0;
  let all = 0;
  for (const [key, rounds] of cells) {
    const [engine] = key.split(" ");
    const sums = engines.get(engine) ?? { loud: 0, all: 0 };
    engines.set(engine, sums);
    const hit = [...rounds.values()].filter(Boolean).length;
    sums.all += rounds.size;
    sums.loud += hit;
    all += rounds.size;
    loud += hit;
  }
  const out = [
    `unclean cells (a process saw > ${cleanMaxOf(run)} cores busy outside the run), left out of every statistic: ${loud} of ${all} (${pct(loud / Math.max(1, all))}); per engine ${[...engines].map(([engine, sums]) => `${engine} ${sums.loud}/${sums.all}`).join(", ")}`,
  ];
  if (run.smoke || cells.size === 0) return out;
  const clean = [...cells].map(
    ([key, rounds]) => [key, [...rounds.values()].filter((each) => !each).length] as const,
  );
  const cleanRounds = clean.map(([, rounds]) => rounds);
  const target = Math.min(run.roundsPlanned, run.rounds);
  const short = clean
    .filter(([, rounds]) => rounds < target)
    .map(([key, rounds]) => `${key} ${rounds}`);
  const shortText =
    short.length <= LIST_MAX
      ? short.join(", ")
      : `${short.slice(0, LIST_MAX).join(", ")}, … +${short.length - LIST_MAX}`;
  out.push(
    `clean rounds per (engine, group) cell, target ${target}${target < run.roundsPlanned ? ` (the rounds run, of ${run.roundsPlanned})` : ""}: min ${Math.min(...cleanRounds)}, median ${median(cleanRounds)}, of ${run.rounds} run; ${short.length === 0 ? "none short" : `short (${short.length}): ${shortText}`}`,
  );
  return out;
};

/** The highest of the rounds' readings with its unit; "?" when no round read one (/sys hidden). */
const highest = (values: readonly (number | undefined)[], unit: string): string => {
  const read = values.filter((value) => value !== undefined);
  return read.length === 0 ? "?" : `${Math.max(...read)} ${unit}`;
};

/** Load and scheduling over the run's rounds. */
export const loadLines = (run: RunRecord): string[] => {
  const metas = run.roundsMeta ?? [];
  if (metas.length === 0) return [];
  const contended = metas.filter((each) => each.contended).map((each) => each.round + 1);
  const waited = metas.reduce((total, each) => total + each.waitedS, 0);
  const hosts = (run.procs ?? []).filter(
    (proc) => proc.policy !== undefined && proc.round < run.rounds,
  );
  const steal = Math.max(0, ...metas.map((each) => each.stealMax ?? 0));
  const stealText =
    steal > 0
      ? `; steal (counted as busy) highest round mean ${Math.max(...metas.map((each) => each.stealMean ?? 0)).toFixed(2)}, peak ${steal.toFixed(2)}`
      : "";
  return [
    `load: cores busy outside the run, highest round mean ${Math.max(...metas.map((each) => each.busyMean)).toFixed(2)}, peak ${Math.max(...metas.map((each) => each.busyMax)).toFixed(2)}${stealText}; contended rounds ${contended.length === 0 ? "none" : contended.join(",")}; waited for quiet before rounds ${waited.toFixed(0)} s; Tctl max ${highest(
      metas.map((each) => each.tctlMaxC),
      "°C",
    )}; clock max ${highest(
      metas.map((each) => each.freqMaxMHz),
      "MHz",
    )}`,
    ...uncleanLines(run),
    `scheduling${run.plainNames ? " (an old record: hosts not renamed, no scheduling reset)" : ""}${run.schedStart === undefined ? "" : ` (orchestrator nice/policy ${run.schedStart})`}: hosts SCHED_IDLE at exit ${run.hostsIdle ?? 0}/${hosts.length}; run processes SCHED_IDLE at round ends ${Math.max(...metas.map((each) => each.schedIdle))}, outside the run's scope ${Math.max(...metas.map((each) => each.outsideScope ?? 0))}; last round: ${metas.at(-1)!.sched}`,
  ];
};

/**
 * An engine's role (judged or information) as its record's check states it (the registry can change
 * after a run); records older than roles carry none: the registry's, when it knows the engine.
 */
const roleOf = (engine: string, check: Check | undefined): Check["role"] | undefined =>
  check?.role ?? ENGINES[engine]?.role;
const roleText = (engine: string, check: Check | undefined): string => {
  const role = roleOf(engine, check);
  return role === undefined ? "" : ` [${role}]`;
};
/** An engine's label and role as its record states them. */
const armText = (run: RunRecord, engine: string): string => {
  const check = run.checks?.[engine];
  return `${check?.label ?? ENGINES[engine]?.label ?? engine}${roleText(engine, check)}`;
};

/** A Firefox or WebKit gate page's facts: path, isolation, timer step, sink, GC, heap. */
export const pageText = (page: PageFacts): string =>
  `path ${page.path}, ${page.isolated ? "isolated" : "NOT isolated"}, step ${page.quantumUs} µs, sink ${page.sinkMs} ms, gc ${page.gcHow}${page.gc === undefined ? "" : ` (major +${page.gc.majors}, ${page.gc.ms} ms per call, ${page.gc.missed} missed)`}, heap ${page.heapHow}${page.heap ? " (rough)" : ""}`;

/** Where a Firefox or WebKit arm ran: the host executable or the image. */
const browserText = ({ browser }: Check): string =>
  browser?.path === undefined
    ? ""
    : `; ${browser.path} ${browser.path === "host" ? browser.exe : `${browser.image}@${browser.exe}`}`;

/** The version gate's summary: cache, tier cap, compiler trace, gate, `| 0` witness, page facts. */
const suiteText = ({ suite, browser }: Check): string => {
  if (suite === undefined) return "";
  if (browser !== undefined && browser.path === undefined)
    return "; version gate not run (no path)";
  const { tier, caps, trace, page } = suite;
  const parts = [
    `version gate ${suite.cached ? "cached" : "ran"} ${suite.date.slice(0, 16)} (${suite.file?.split("/").at(-1) ?? "?"})`,
    ...(caps === undefined ? [] : [`cap ${caps.active ?? "?"} (status ${caps.status ?? "-"})`]),
    ...(trace === undefined
      ? []
      : [`trace turbofan ${trace.turbofan} turbolev ${trace.turbolev} maglev ${trace.maglev}`]),
    ...(tier === undefined
      ? []
      : [
          `gate ${tier.loopMs}/${tier.callsMs} ms (| 0: ${tier.wrapMs ?? "-"})${tier.dfg === undefined ? "" : ` dfg ${tier.dfg}`}`,
        ]),
    ...(page === undefined ? [] : [pageText(page)]),
  ];
  return `; ${parts.join(", ")}`;
};

/** One line per engine check: role, version, version gate, timed gate, flags, problems, notes. */
export const checkLine = (engine: string, check: Check): string => {
  const flags = Object.entries(check.flags).map(([line, times]) =>
    times > 1 ? `${line}×${times}` : line,
  );
  // Old records: the per-run natives launch's tier check
  const { tier, gate } = check;
  const tierText =
    tier === undefined
      ? ""
      : `; tier: status ${tier.status ?? "-"}${tier.dfg === undefined ? "" : ` dfg ${tier.dfg}`}, ${tier.loopMs}/${tier.callsMs} ms (| 0: ${tier.wrapMs ?? "-"})${tier.efficiency ? " EFFICIENCY MODE" : ""}`;
  const gateText =
    gate === undefined
      ? ""
      : `; timed gate ${gate.loopMs}/${gate.callsMs} ms (| 0: ${gate.wrapMs ?? "-"})${check.timed === undefined ? "" : `, ${pageText(check.timed)}`}`;
  const problems = check.problems.length > 0 ? `; problems: ${check.problems.join("; ")}` : "";
  const notes = (check.notes ?? []).length > 0 ? `; notes: ${check.notes.join("; ")}` : "";
  const unsupported = check.suite !== undefined && !check.suite.pass;
  const status = check.pass ? "ok" : unsupported ? "UNSUPPORTED" : "FAILED";
  return `${engine} ${status}${roleText(engine, check)}: ${check.version}${browserText(check)}${suiteText(check)}${tierText}${gateText}; flags ${flags.join(" ") || "-"}${problems}${notes}`;
};

/** Which of the run's arms judge and which are information. */
const armsLine = (run: RunRecord): string[] => {
  const role = (engine: string): string | undefined => roleOf(engine, run.checks?.[engine]);
  const known = run.engines.filter((engine) => role(engine) !== undefined);
  if (known.length === 0) return [];
  const by = (wanted: string): string =>
    known.filter((engine) => role(engine) === wanted).join(", ") || "-";
  return [`arms: judged ${by("judged")}; information ${by("information")}`];
};

/**
 * ", virt kvm (container: /.dockerenv)" from an env snapshot (env.ts): either part alone when the
 * other is missing (no systemd-detect-virt, no marker); "" for older records.
 */
export const virtText = (env: Record<string, unknown>): string => {
  const { virt, container } = env;
  const markers = Array.isArray(container) ? container.join(", ") : "";
  const virtPart = typeof virt === "string" ? `, virt ${virt}` : "";
  if (markers === "") return virtPart;
  return virtPart === "" ? `, container: ${markers}` : `${virtPart} (container: ${markers})`;
};

/** The header's stop: why the rounds ended, and a gate's busy stop its gates' seconds. */
const stopText = ({ stop, gatesSinceCleanS }: RunRecord): string => {
  if (stop === undefined) return "";
  const gates =
    gatesSinceCleanS === undefined
      ? ""
      : `: the gates waited ${gatesSinceCleanS} s since the last clean timed cell`;
  return ` (stop: ${stop}${gates})`;
};

/** The run's header: provenance, machine, load and scheduling, engine checks, the rule. */
const header = (run: RunRecord): string[] => {
  const { env } = run;
  return [
    `# ${run.suite ?? "?"}/${run.name ?? "?"} (${run.mode ?? (run.smoke ? "smoke" : "?")}): ${run.rounds}/${run.roundsPlanned} rounds${stopText(run)}, ${Math.round(run.seconds)} s, cases /${run.cases}/, minify ${run.minify}, ${run.date}`,
    ...(run.git === undefined
      ? []
      : [
          `${gitText("stage1 root", run.git.root)}; ${gitText("tool", run.git.tool)}${run.code === undefined ? "" : `; code tool ${run.code.tool}, suite ${run.code.suite}`}`,
        ]),
    ...(run.tools === undefined
      ? []
      : [
          `tools: ${Object.entries(run.tools)
            .map(([name, version]) => `${name} ${version}`)
            .join(", ")}`,
        ]),
    ...(run.seed === undefined
      ? []
      : [
          `column order: seeded shuffle, seed ${run.seed}; prelude ${run.prelude ?? "none"}; hosts' environment ${Object.entries(
            run.hostEnv ?? {},
          )
            .map(([key, value]) => (key === "PATH" || key === "HOME" ? key : `${key}=${value}`))
            .join(" ")}, cwd ${run.hostCwd ?? "?"}`,
        ]),
    ...(env === undefined
      ? []
      : [
          `machine: ${String(env["cpu"])}, governor ${String(env["governor"])}, EPP ${String(env["epp"])}, boost ${String(env["boost"])}, profile ${String(env["powerProfile"])}, ananicy ${String(env["ananicy"])}, Tctl ${String(env["tctlC"])} °C, load ${String(env["loadavg"])}${virtText(env)}${run.busyMax === undefined ? "" : `; loud above ${run.busyMax} cores${run.cleanMax === undefined ? "" : `, clean at most ${run.cleanMax}`}`}`,
        ]),
    ...loadLines(run),
    ...noiseLines(run),
    ...armsLine(run),
    ...Object.entries(run.checks ?? {}).map(([engine, check]) => checkLine(engine, check)),
    ...(run.checks === undefined && run.gate ? [run.gate] : []),
    run.smoke
      ? "SMOKE: repeat counts ÷20, 1+2 samples, JIT still tiering: a harness check, never a verdict."
      : `rule: pooled-median ratio ± 95% t of the per-round paired ratios; * = real: ≥ ${pct(FLOOR_CASE)} per case / ${pct(FLOOR_GEOMEAN)} geomean, outside the A/A band, ≥ K of R paired rounds on its side (the 5% sign test, e.g. 14 of 18; R ≥ ${MIN_ROUNDS}); ~ = bimodal across processes (a gap ≥ ${pct(BIMODAL_GAP)} between per-round medians and ≥ 4× the within-process SD: read per-round ratios); ! = the pooled median lies outside the per-round ratios' ± around their geometric mean (shown only: read per-round ratios)`,
    ...(perRoundOf(run) === "min"
      ? [
          `per-round value: each process's fastest timed sample (run --per-round=min), not its median: the paired ratios, their ±, side counts and σ read it; the pooled medians, the A/A band, ~ and the first sample do not; a * the median does not give also needs the case's per-round estimates on the min and on the median within ${pct(MIN_GUARD)} (else held back, listed per engine), and a case past that enters its geomean on the median; the resolving power leaves the guard out and reads about 1 point optimistic per case`,
        ]
      : []),
  ];
};

const bytesText = (stat: CaseStat | null | undefined): string =>
  stat === null ? "n/a" : stat === undefined ? "-" : `${stat.median.toFixed(1)}B`;

/** Every case: ops, the base's ms per sample and time per op, each column's ratio (mem: bytes). */
const caseTable = (run: RunRecord, engine: string, { base, summary }: Analysis): string[] => {
  const others = run.columns.filter((column) => column !== base);
  const rows: string[][] = [];
  for (const [kase, stats] of Object.entries(summary[engine])) {
    const baseStat = stats[base];
    const ops = run.results[engine][kase].columns[base]?.ops;
    const mem = isMem(kase);
    const cells = others.map((column) =>
      mem ? bytesText(stats[column]) : cellText(stats[column], baseStat),
    );
    rows.push([
      kase,
      mem || ops === undefined ? "-" : count(ops),
      baseStat === null
        ? "n/a"
        : baseStat === undefined || mem
          ? "-"
          : baseStat.sampleMs.toFixed(1),
      mem
        ? bytesText(baseStat)
        : baseStat === null
          ? "n/a"
          : baseStat === undefined
            ? "-"
            : time(baseStat.median),
      ...cells,
    ]);
  }
  return table(["case", "ops", "ms/sample", `${base} per op`, ...others], rows);
};

/** Wall per round of each column on `engine`, s. */
const wallLine = (run: RunRecord, engine: string): string => {
  const byColumn = run.wall[engine] ?? {};
  const cells = Object.entries(byColumn).map(([column, groups]) => {
    const total =
      Object.values(groups).reduce((sum, ms) => sum + ms, 0) / Math.max(1, run.rounds) / 1000;
    const estimate = run.estimates?.[engine]?.[column];
    return `${column} ${total.toFixed(1)}${estimate === undefined ? "" : ` (full ≈ ${estimate})`}`;
  });
  return `wall s/round${run.estimates === undefined ? "" : " (smoke; full-size estimate, an upper bound)"}: ${cells.join(", ")}`;
};

/** A Firefox or WebKit arm's page facts: how its samples and mem rows differ from the others'. */
const pageLines = (page: PageFacts | undefined): string[] => [
  ...(page?.gcHow === "none" ? [NO_GC_NOTE] : []),
  ...((page?.heap ?? false) ? [`mem rows: ${page?.heapHow}, a rough heap reading`] : []),
];

/** `many` rounds, as text ("1 round", "5 rounds"). */
const roundsText = (many: number): string => `${many} round${many === 1 ? "" : "s"}`;

/** The smallest change `*` catches 80% of the time at `sigma` and `rounds`, as text. */
const catches = (sigma: number, rounds: number, floor: number): string => {
  if (rounds < MIN_ROUNDS)
    return `no \`*\` possible (${rounds} clean round${rounds === 1 ? "" : "s"})`;
  const change = detectable(sigma, rounds, floor);
  return change === undefined ? "none under 200%" : `≥ ${pct(change)}`;
};

/** An engine's rounds with a clean case: its A/A twin's (the geomean's), else the base's. */
const geoRoundsOf = (noise: EngineNoise): number => noise.aa?.geoRounds ?? noise.rounds;

/** No `*` at all on an engine with `rounds` rounds with a clean case (fewer than MIN_ROUNDS). */
const noneText = (rounds: number): string =>
  `no \`*\` possible: ${roundsText(rounds)} with a clean case`;

/**
 * What `*` can catch in this run: the smallest change it catches 80% of the time (stats.ts
 * `detectable`) at the run's own A/A σ and clean rounds, on the geomean and the median case; and
 * the cases with too few clean rounds for any `*`. Below MIN_ROUNDS rounds with a clean case
 * (`geoRoundsOf`) no `*` is possible, with an A/A twin (`twin`: the record has its column) or
 * not; else without the twin's σ (no twin, or one with no case of 2 paired rounds) it is unknown.
 */
export const resolvingLine = (noise: EngineNoise, twin: boolean): string => {
  const { aa, cases, few } = noise;
  const short = `${few} of ${cases} cases have fewer than ${MIN_ROUNDS} clean rounds`;
  const rounds = geoRoundsOf(noise);
  if (rounds < MIN_ROUNDS) return `${noneText(rounds)}; ${short}`;
  if (aa === undefined)
    return `resolving power unknown (${twin ? "the A/A twin has no case with 2 paired rounds" : "no A/A twin"}); ${short}`;
  return `resolving power (A/A σ: geomean ${pct(aa.geo)} over ${aa.geoRounds} rounds with a clean case, case median ${pct(aa.caseMed)} robust σ over ${aa.caseRounds} clean rounds): \`*\` catches 80%: geomean ${catches(aa.geo, aa.geoRounds, FLOOR_GEOMEAN)}, case median ${catches(aa.caseMed, aa.caseRounds, FLOOR_CASE)}; ${short}`;
};

/**
 * Why `*` can mark too little on an engine to judge it (`noise`: none when it ran nothing), as its
 * resolving-power line says: fewer than MIN_ROUNDS rounds with a clean case (`geoRoundsOf`), so
 * no `*` possible at all; or a median case with fewer than MIN_ROUNDS clean rounds (its A/A twin's
 * counts, else the base's), so none on half its cases or more, while its geomean's is possible.
 * Undefined when neither, or when it has no timed case to judge.
 */
export const noStarText = (noise?: EngineNoise): string | undefined => {
  if (noise === undefined) return noneText(0);
  if (noise.cases === 0) return undefined;
  const rounds = geoRoundsOf(noise);
  if (rounds < MIN_ROUNDS) return noneText(rounds);
  const caseRounds = noise.aa?.caseRounds ?? noise.caseRounds;
  return caseRounds < MIN_ROUNDS
    ? `the median case has ${caseRounds} clean rounds: no \`*\` on half the cases or more (the geomean's is possible)`
    : undefined;
};

/**
 * An engine section's resolving-power line: timed runs, judged arms (not older engine names);
 * `twin`: the record has an A/A column.
 */
const resolvingOf = (
  run: RunRecord,
  engine: string,
  noise: EngineNoise | undefined,
  twin: boolean,
): string[] =>
  run.smoke || noise === undefined || roleOf(engine, run.checks?.[engine]) !== "judged"
    ? []
    : [resolvingLine(noise, twin)];

/** A signed percentage ("+21.3%", "-4.0%"). */
const signedPct = (fraction: number): string => `${fraction >= 0 ? "+" : ""}${pct(fraction)}`;

/**
 * An engine's per-case lists: the real cases, those the per-round min's guard held back, the
 * bimodal cells, and the cases whose pooled-median and per-round estimates disagree (all, or the
 * first LIST_MAX without `--cases`).
 */
const caseLines = (stats: EngineSummary, all: boolean): string[] => {
  const real: string[] = [];
  const held: string[] = [];
  const modes: string[] = [];
  const apart: string[] = [];
  for (const [kase, byColumn] of Object.entries(stats)) {
    for (const [column, stat] of Object.entries(byColumn)) {
      if (stat?.held)
        held.push(
          `${column} ${kase} ${ratioText(stat.ratioMedian!)} (${stat.side}/${stat.pairedRounds}): per round ${ratioText(stat.ratioRounds!)} on the min, ${ratioText(stat.ratioRounds! / (1 + stat.minGap!))} on the median (${signedPct(stat.minGap!)})`,
        );
      if (stat?.bimodal !== undefined) modes.push(`${column} ${kase} ${stat.bimodal}`);
      if (stat && disagrees(stat))
        apart.push(
          `${column} ${kase} ${ratioText(stat.ratioMedian!)} vs per round ${ratioText(stat.ratioRounds!)}${pm(stat.half)}`,
        );
      if (stat?.real)
        real.push(
          `${column} ${kase} ${ratioText(stat.ratioMedian!)}${pm(stat.half)} (${stat.side}/${stat.pairedRounds})`,
        );
    }
  }
  const list = (items: string[]): string =>
    all || items.length <= LIST_MAX
      ? items.join("; ")
      : `${items.slice(0, LIST_MAX).join("; ")}; … +${items.length - LIST_MAX} (report --cases)`;
  return [
    ...(real.length === 0 ? [] : [`real per case (${real.length}): ${list(real)}`]),
    ...(held.length === 0
      ? []
      : [
          `held back by the min guard (no \`*\` on the median, and min and median per-round estimates over ${pct(MIN_GUARD)} apart) (${held.length}): ${list(held)}`,
        ]),
    ...(modes.length === 0 ? [] : [`bimodal (${modes.length}): ${list(modes)}`]),
    ...(apart.length === 0
      ? []
      : [`pooled median vs per-round estimate apart (${apart.length}): ${list(apart)}`]),
  ];
};

/** One engine's section: picks + geomean per column, A/A, real cases, bimodal cells. */
const engineSection = (
  run: RunRecord,
  engine: string,
  analysis: Analysis,
  options: RenderOptions,
): string[] => {
  const { base, aa, summary, geomeans, noise } = analysis;
  const stats = summary[engine];
  const picks = picksOf(run, stats, options.pick);
  const geo = geomeans[engine] ?? {};
  const geoCases = Object.values(geo)[0]?.cases ?? 0;
  const rounds = Math.max(0, ...Object.values(geo).map((each) => each.rounds));
  const out = [
    "",
    `## ${armText(run, engine)}: ratios to ${base}${aa === undefined ? " (no A/A column: bands 0)" : `, A/A ${aa}`}, ${rounds} paired round${rounds === 1 ? "" : "s"} in the geomean (${rounds < MIN_ROUNDS ? `no K below ${MIN_ROUNDS}` : `K = ${kOf(rounds)}`}; a case's own with unclean cells)`,
  ];
  const rows = run.columns.map((column) => {
    if (column === base) {
      const times = picks.map(([, kase]) => {
        const stat = stats[kase]?.[column];
        return stat === null
          ? "n/a"
          : stat === undefined
            ? "-"
            : `${time(stat.median)}${stat.bimodal === undefined ? "" : "~"}`;
      });
      return [`${column} (per op)`, ...times, "", ""];
    }
    const own = geo[column];
    return [
      column,
      ...picks.map(([, kase]) => cellText(stats[kase]?.[column], stats[kase]?.[base])),
      own === undefined ? "-" : `${ratioText(own.ratio)}${own.real ? "*" : ""}${pm(own.half)}`,
      own?.first === undefined ? "-" : ratioText(own.first),
    ];
  });
  out.push(
    ...table(
      ["column", ...picks.map(([label]) => label), `geomean (${geoCases})`, "first sample"],
      rows,
    ),
    wallLine(run, engine),
    ...covariateLines(run, engine),
    ...pageLines(run.checks?.[engine]?.suite?.page),
  );
  const aaStats =
    aa === undefined
      ? []
      : Object.entries(stats)
          .filter(([kase]) => isTimed(kase))
          .map(([, byColumn]) => byColumn[aa])
          .filter((stat) => stat?.ratioMedian !== undefined);
  if (aaStats.length > 0) {
    const errors = aaStats.map((stat) => Math.abs(stat!.ratioMedian! - 1));
    const sig = aaStats.filter((stat) => stat!.mwu! < 0.05).length;
    out.push(
      `A/A ${aa}: |ratio − 1| median ${pct(median(errors))}, p90 ${pct(quantile(errors, 0.9))}, max ${pct(Math.max(...errors))}; MWU p < .05 in ${sig}/${aaStats.length} (≈ 5% expected)`,
    );
  }
  out.push(
    ...resolvingOf(run, engine, noise[engine], aa !== undefined),
    ...caseLines(stats, options.cases ?? false),
    ...(options.cases ? ["", ...caseTable(run, engine, analysis)] : []),
  );
  return out;
};

export interface RenderOptions {
  pick?: string;
  cases?: boolean;
}

export const render = (run: RunRecord, analysis: Analysis, options: RenderOptions = {}): string =>
  [
    ...header(run),
    ...run.engines
      .filter((engine) => analysis.summary[engine] !== undefined)
      .flatMap((engine) => engineSection(run, engine, analysis, options)),
    ...(run.errors.length > 0
      ? [
          "",
          `errors (${run.errors.length}):`,
          ...run.errors.map((text) => `  ${text.split("\n")[0]}`),
        ]
      : []),
  ].join("\n");
