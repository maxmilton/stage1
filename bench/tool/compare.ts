// Two records of one suite side by side: whether a run reproduces an older one (a re-run, another
// harness's record, the tool's output after a change to the tool). Per pair of engines:
// - machine: the CPU model and the virtualization (env.ts `env`) when they differ (another machine:
//   margins measured on one need not hold), and the frequency settings (governor, EPP, boost,
//   scaling_max_freq) of each record's first round: a ratio can move with the clock, not the code;
// - build: the engine's version (with a Firefox or WebKit engine's path: host build or image) when it
//   differs between the records: a ratio can move with the engine, not the code;
// - setup: the CPU counts the engines saw (procs[].cpus) or the CPUs the runs may use (--pin) when
//   they differ, with what that moved in measured runs on one machine (`setupLine`; bench/METHODOLOGY.md "Small
//   machines"), and the CPU accounting when it differs (`accountingLine`);
// - result cells: the (case, column) result cells only one record has, n/a rows that differ, and `ops` that
//   differ (smoke against smoke: sizes ÷ 20);
// - ratios: per column but the base and per timed case both ran (a column with none says so),
//   whether the two ratios to the base agree: their mean per-round log ratios m (stats.ts
//   `paired`'s per-round ratios), |m₁ − m₂| ≤ √(ln(1 + h₁)² + ln(1 + h₂)²) with h the 95% t
//   half-widths of those means; the same for the geomean over the cases both ran (its per-round
//   values), with create/get/set (the picks) beside it; each shown as the pooled median and
//   exp(m). The A/A twin's column takes the same test (`agree`: calibrated across runs). Records
//   without ± (one round) get no verdict.
// Both records' unclean cells are left out first (report.ts `masked`), as in their reports.
//   bun bench/tool/bench.ts compare <new.json> <old.json> [--engines=chrome:chromium,bun,…]
// Records come from JSON, so lookups the types call total can miss; maps are filled before reads
// oxlint-disable typescript/no-unnecessary-condition typescript/no-non-null-assertion no-continue
// oxlint-disable oxclippy/similar-names

import type { EngineCheck } from "./engines.ts";
import { freqChanges } from "./machine.ts";
import { aggregateCases, isHeap, type RunRecord } from "./record.ts";
import { masked } from "./report.ts";
import { aggregateOf, bimodal, type Paired, paired, roundsRatio } from "./stats.ts";

/** A comparison's mean per-round log ratio (NaN with no rounds). */
const meanLog = (compared: Paired): number => Math.log(roundsRatio(compared) ?? Number.NaN);

/**
 * Whether two comparisons agree: their mean per-round log ratios lie within the combined 95% t
 * half-widths of those means (each from its own per-round values, so exact); undefined: no ±.
 * Same-setup pairs of runs (three at 16 CPUs, three at 2; 2026-11-28): klass against signals
 * missed 26 of 432 cases (6.0%) and 2 of 24 geomeans, where the pooled medians missed 34 (7.9%)
 * and 5. The A/A twin's column takes it too: it missed 13 of the twin's 432 cases (3.0%; pooled
 * medians 14) and no geomean, and 4.1% of cases under 400 within-setup round permutations (pooled
 * medians 5.1%), inside the rule set before computing them (at most 6.0%, and 4.0–6.0% permuted).
 */
export const agree = (one: Paired, other: Paired): boolean | undefined => {
  if (!Number.isFinite(one.half) || !Number.isFinite(other.half)) return undefined;
  const limit = Math.hypot(Math.log1p(one.half), Math.log1p(other.half));
  return Math.abs(meanLog(one) - meanLog(other)) <= limit;
};

/** A comparison as text: the pooled median, exp of the mean per-round log ratio, and its ±. */
const ratio = (compared: Paired): string => {
  const rounds = roundsRatio(compared);
  const width = Number.isFinite(compared.half) ? ` ±${(compared.half * 100).toFixed(1)}%` : "";
  return `${compared.ratio.toFixed(3)} pooled${rounds === undefined ? "" : ` (paired ${rounds.toFixed(3)}${width})`}`;
};
const verdict = (ok: boolean | undefined): string => {
  if (ok === undefined) return "no ±";
  return ok ? "within" : "MISS";
};

/** The comparisons of `column` to the record's base, by timed case (both cells present). */
const pairsOf = (run: RunRecord, engine: string, column: string): Map<string, Paired> => {
  const out = new Map<string, Paired>();
  const [base] = run.columns;
  for (const [caseName, { columns }] of Object.entries(run.results[engine] ?? {})) {
    const baseCell = columns[base];
    const cell = columns[column];
    if (isHeap(run, caseName) || !baseCell || !cell || baseCell.ops !== cell.ops) continue;
    const compared = paired(baseCell.rounds, cell.rounds);
    if (compared !== undefined) out.set(caseName, compared);
  }
  return out;
};

/** An engine's build as its check states it: the full version, and a browser engine's path. */
const buildOf = (check: EngineCheck | undefined): string | undefined =>
  check === undefined
    ? undefined
    : `${check.version}${check.browser?.path === undefined ? "" : ` on the ${check.browser.path}`}`;

/** The line flagging a change of build or path between the records, when there is one. */
export const buildLine = (
  newer: EngineCheck | undefined,
  older: EngineCheck | undefined,
): string[] => {
  const [built, before] = [buildOf(newer), buildOf(older)];
  return built === undefined || before === undefined || built === before
    ? []
    : [`build changed: ${built} (new) vs ${before} (old)`];
};

/** The CPU counts an engine's processes saw in a record ("2", "2/16"); undefined without readings. */
const cpusOf = (run: RunRecord, engine: string): string | undefined => {
  const seen = new Set(
    (run.procs ?? []).flatMap((proc) => (proc.engine === engine ? (proc.cpus ?? []) : [])),
  );
  return seen.size === 0 ? undefined : [...seen].toSorted((left, right) => left - right).join("/");
};

/** The CPUs a run may use as its record states them (a pin: "6-7"); undefined in older records. */
const cpusUsed = (run: RunRecord): string | undefined =>
  run.idleStart === undefined ? undefined : (run.idleStart.cpus ?? "all");

/**
 * What a setup difference moved in measured runs: the store suite's signals against klass, three
 * runs at 16 CPUs and three pinned to 2 on one machine with one seed, up to 6 h apart
 * (2026-11-28); and at one count, which CPUs (bench/METHODOLOGY.md "Small machines").
 */
const SETUP_MOVED =
  "on one machine, across 16 and 2 CPUs geomeans moved by at most ~1.2% per pair of runs, while single cases moved consistently by up to ~18% (bun write_effect and create4_after, node create16 and read4, chrome batch4, component and track4, chrome-maglev component): confirm a decision that rests on one case on the target setup";
const PIN_MOVED =
  "on one machine, at one CPU count which CPUs moved single cases too (bun write_effect read 1.16 pinned to one thread of each of two cores, 1.28–1.37 on the two threads of one core): confirm a decision that rests on one case on the target setup";

/**
 * The line flagging a setup difference between the records, when there is one: CPU counts the
 * engines saw (procs[].cpus; per engine pair when they differ among them) or the CPUs the runs may
 * use (--pin), with what such a difference moved (the CPUs alone: PIN_MOVED).
 */
export const setupLine = (
  newer: RunRecord,
  older: RunRecord,
  engines: readonly [string, string][],
): string[] => {
  const counts = engines.flatMap(([engine, olderEngine]) => {
    const [seen, before] = [cpusOf(newer, engine), cpusOf(older, olderEngine)];
    return seen === undefined || before === undefined || seen === before
      ? []
      : [{ engine, text: `${seen} (new) vs ${before} (old)` }];
  });
  const texts = new Set(counts.map(({ text }) => text));
  const parts =
    counts.length === 0
      ? []
      : [
          `CPU count seen ${
            texts.size === 1 && counts.length === engines.length
              ? [...texts][0]
              : counts.map(({ engine, text }) => `${engine} ${text}`).join(", ")
          }`,
        ];
  const [used, before] = [cpusUsed(newer), cpusUsed(older)];
  if (used !== undefined && before !== undefined && used !== before)
    parts.push(`CPUs used ${used} (new) vs ${before} (old)`);
  if (parts.length === 0) return [];
  return [`setup differs: ${parts.join("; ")}: ${counts.length === 0 ? PIN_MOVED : SETUP_MOVED}`];
};

/**
 * The line flagging records whose runs told their own CPU from others' differently (config.ts
 * BENCH_ACCOUNTING; a record without `accounting` is "systemd"): which cells were left out
 * (unclean) was read another way.
 */
export const accountingLine = (newer: RunRecord, older: RunRecord): string[] => {
  const [now, then] = [newer, older].map(({ accounting }) => accounting ?? "systemd");
  return now === then
    ? []
    : [
        `setup differs: CPU accounting ${now} (new) vs ${then} (old): the unclean cells left out were read from the run's ${now === "tree" ? "process tree in the new record, its systemd scope in the old" : "systemd scope in the new record, its process tree in the old"}, which agreed within 0.11 cores per process where both were read (bench/METHODOLOGY.md "Tree accounting")`,
      ];
};

/**
 * The line flagging another machine (the CPU model or the virtualization, env.ts `env`: when both
 * records state it) or frequency settings that differ between the records' first rounds.
 */
export const machineLine = (newer: RunRecord, older: RunRecord): string[] => {
  const host = (["cpu", "virt"] as const).flatMap((key) => {
    const [now, then] = [newer.env?.[key], older.env?.[key]];
    return typeof now !== "string" || typeof then !== "string" || now === then
      ? []
      : [`${key} ${then} -> ${now}`];
  });
  const [state, before] = [newer, older].map((run) => run.roundsMeta?.[0]?.machine);
  const changed = [
    ...host,
    ...(state === undefined || before === undefined ? [] : freqChanges(before, state)),
  ];
  return changed.length === 0
    ? []
    : [
        `machine differs (old -> new): ${changed.join(", ")}${host.length === 0 ? "" : ': margins measured on one machine need not hold here (bench/METHODOLOGY.md "Records")'}`,
      ];
};

/** Result cell differences of one engine pair: one line each, empty when the result cells match. */
const resultCellLines = (
  newer: RunRecord,
  older: RunRecord,
  [engine, olderEngine]: [string, string],
  columns: string[],
): string[] => {
  const ra = newer.results[engine] ?? {};
  const rb = older.results[olderEngine] ?? {};
  const out: string[] = [];
  const only = (from: typeof ra, other: typeof rb, label: string): void => {
    const cases = Object.keys(from).filter((caseName) => other[caseName] === undefined);
    if (cases.length > 0) out.push(`cases only in ${label}: ${cases.join(" ")}`);
  };
  only(ra, rb, "new");
  only(rb, ra, "old");
  for (const caseName of Object.keys(ra).filter((each) => rb[each] !== undefined)) {
    for (const column of columns) {
      const ca = ra[caseName].columns[column];
      const cb = rb[caseName].columns[column];
      if (ca === undefined && cb === undefined) continue;
      const where = `${caseName} ${column}`;
      if (ca === undefined || cb === undefined) out.push(`${where}: only in ${ca ? "new" : "old"}`);
      else if ((ca === null) !== (cb === null))
        out.push(`${where}: n/a in ${ca === null ? "new" : "old"} only`);
      else if (ca !== null && cb !== null && ca.ops !== cb.ops)
        out.push(`${where}: ops ${ca.ops} vs ${cb.ops}`);
    }
  }
  return out;
};

const compareGeomeans = (
  cases: string[],
  left: Map<string, Paired>,
  right: Map<string, Paired>,
  controls: (Map<string, Paired> | undefined)[],
) => {
  if (cases.length === 0) return { text: "no cases in the aggregate", agrees: undefined };
  const current = aggregateOf(cases, left, controls[0]);
  const previous = aggregateOf(cases, right, controls[1]);
  if (!current.rounds || !previous.rounds)
    return { text: "no complete rounds for the shared aggregate", agrees: undefined };
  const agrees = agree(current, previous);
  return {
    text: `geomean (${cases.length} cases) ${ratio(current)} vs ${ratio(previous)} ${verdict(agrees)}`,
    agrees,
  };
};

/** The `compare` command's text: `newer` against `older`, engines paired as `engines` (new, old). */
export const compare = (
  newerRecord: RunRecord,
  olderRecord: RunRecord,
  engines: [string, string][],
): string => {
  const [newer, older] = [masked(newerRecord), masked(olderRecord)];
  if (newer.columns[0] !== older.columns[0])
    throw new Error(`Different bases: ${newer.columns[0]} vs ${older.columns[0]}`);
  const columns = newer.columns.filter((column) => older.columns.includes(column));
  const picks = (newer.picks ?? older.picks ?? []).slice(0, 3);
  const out = [
    `base ${newer.columns[0]}; columns in both: ${columns.join(" ")}`,
    `agreement: mean per-round log ratios within their combined 95% half-widths; each run's own noise only (bench/METHODOLOGY.md "Records")`,
    ...machineLine(newer, older),
    ...setupLine(newer, older, engines),
    ...accountingLine(newer, older),
  ];
  for (const pair of engines) {
    const [engine, olderEngine] = pair;
    out.push(
      "",
      `## ${engine === olderEngine ? engine : `${engine} (new) vs ${olderEngine} (old)`}`,
      ...buildLine(newer.checks?.[engine], older.checks?.[olderEngine]),
    );
    const differences = resultCellLines(newer, older, pair, columns);
    out.push(
      differences.length === 0
        ? "result cells: identical"
        : `result cells: ${differences.length} difference${differences.length === 1 ? "" : "s"}: ${differences.join("; ")}`,
    );
    for (const column of columns.slice(1)) {
      const pa = pairsOf(newer, engine, column);
      const pb = pairsOf(older, olderEngine, column);
      const both = [...pa.keys()].filter((caseName) => pb.has(caseName));
      if (both.length === 0) {
        out.push(`${column}: no timed case with rounds in both records: ratios not compared`);
        continue;
      }
      const misses: string[] = [];
      let agreed = 0;
      let judged = 0;
      for (const caseName of both) {
        const ok = agree(pa.get(caseName)!, pb.get(caseName)!);
        if (ok === undefined) continue;
        judged++;
        if (ok) agreed++;
        else {
          const modes = [newer, older].some((run, side) => {
            const row = run.results[side === 0 ? engine : olderEngine][caseName].columns;
            return [run.columns[0], column].some(
              (each) => row[each] && bimodal(row[each].rounds) !== undefined,
            );
          });
          misses.push(
            `${caseName} ${ratio(pa.get(caseName)!)} vs ${ratio(pb.get(caseName)!)}${modes ? " (bimodal)" : ""}`,
          );
        }
      }
      const workloads = [newer, older].map((record, index) => {
        const engineName = index === 0 ? engine : olderEngine;
        return aggregateCases(record, engineName, record.columns[0], column);
      });
      const aggregate = workloads[0].filter((name) => workloads[1].includes(name));
      const controls = [newer, older].map((record, index) => {
        const twin = record.columns.find((name) => name.startsWith(`${record.columns[0]}~`));
        return twin === undefined
          ? undefined
          : pairsOf(record, index === 0 ? engine : olderEngine, twin);
      });
      const geo = compareGeomeans(aggregate, pa, pb, controls);
      if (judged === 0 && geo.agrees === undefined) {
        out.push(`${column}: no ± (a one-round record): ratios not compared`);
        continue;
      }
      const pickText = picks
        .filter(([, caseName]) => pa.has(caseName) && pb.has(caseName))
        .map(
          ([label, caseName]) =>
            `${label} ${ratio(pa.get(caseName)!)} vs ${ratio(pb.get(caseName)!)} ${verdict(agree(pa.get(caseName)!, pb.get(caseName)!))}`,
        );
      out.push(
        [
          `${column}: ${geo.text}`,
          ...pickText,
          `cases within ${agreed} of ${judged}`,
          ...(misses.length > 0 ? [`misses: ${misses.join("; ")}`] : []),
        ].join("; "),
      );
    }
  }
  return out.join("\n");
};
