// Derive cost estimates from per-round medians, applying the runner's clean-cell mask.
// oxlint-disable no-console, node/no-top-level-await -- command-line report

import type { RunRecord } from "../../tool/record.ts";
import { masked } from "../../tool/report.ts";
import { mean, median } from "../../tool/stats.ts";
import { type Case, DIRECTIONS, type Features, LENGTHS } from "./fixtures.ts";

interface Meta {
  cases: Case[];
  costs?: Features;
}

const [path, column = "collect"] = Bun.argv.slice(2);
if (!path) throw new Error("Usage: bun bench/suites/collect/calibrate.ts <record.json> [column]");
const record = masked((await Bun.file(path).json()) as RunRecord);
if (record.smoke) throw new Error("A smoke run cannot calibrate costs");
const meta = record.metas?.[column] as Meta | undefined;
if (!meta) throw new Error(`Missing metadata for ${column}`);
// The original external study predates recording the planner's constants.
const current = meta.costs ?? [2, 48, 20, 11];
const { cases } = meta;
const names = cases.map((item) => item.name);
if (record.selectedCases && names.some((name) => !record.selectedCases?.includes(name)))
  throw new Error("Calibration requires all cases");
const byName = new Map(cases.map((item) => [item.name, item.features]));
const [short, middle, long] = LENGTHS;
const slope = (round: Record<string, number>, name: string) =>
  (round[`${name}_${long}`] - round[`${name}_${short}`]) / (long - short);

const estimate = (round: Record<string, number>) => {
  const step = slope(round, "reset");
  const fresh = DIRECTIONS.map((direction) => slope(round, `${direction}_new`) - step);
  const seen = DIRECTIONS.map((direction) => slope(round, `${direction}_seen`) - step);
  const up = slope(round, "climb") - slope(round, "climb_reset") - step;
  const costs: Features = [step, mean(fresh), mean(seen), up];
  return { costs, fresh, seen };
};

const format = (values: number[]) =>
  `${median(values).toFixed(2)} (${Math.min(...values).toFixed(2)}–${Math.max(...values).toFixed(2)})`;
const costOf = (name: string, costs: Features) => {
  const features = byName.get(name);
  if (!features) throw new Error(`Missing features: ${name}`);
  return features.reduce((sum, value, index) => sum + value * costs[index], 0);
};

for (const [engine, rows] of Object.entries(record.results)) {
  const rounds: Record<string, number>[] = [];
  for (let index = 0; index < record.rounds; index++) {
    const round: Record<string, number> = {};
    for (const name of names) {
      const cell = rows[name]?.columns[column];
      const samples = cell?.rounds[index];
      if (!cell || !samples?.length) break;
      round[name] = (median(samples) * 1e6) / cell.ops;
    }
    if (Object.keys(round).length === names.length) rounds.push(round);
  }
  if (rounds.length === 0) {
    console.log(`\n${engine}: no complete clean rounds (calibration requires all cases)`);
    // oxlint-disable-next-line no-continue -- no complete rounds to analyse for this engine
    continue;
  }
  const estimates = rounds.map((round) => estimate(round));
  const indices = [0, 1, 2, 3] as const;
  const model: Features = [
    median(estimates.map((item) => item.costs[0])),
    median(estimates.map((item) => item.costs[1])),
    median(estimates.map((item) => item.costs[2])),
    median(estimates.map((item) => item.costs[3])),
  ];
  console.log(`\n${engine}: ${rounds.length} clean rounds, ns (median, min–max)`);
  for (const index of indices)
    console.log(
      `COST_${["STEP", "NEW", "SEEN", "UP"][index]}: ${format(estimates.map((item) => item.costs[index]))}`,
    );
  console.log("direction: new / seen");
  for (const [index, direction] of DIRECTIONS.entries())
    console.log(
      `${direction}: ${format(estimates.map((item) => item.fresh[index]))} / ${format(estimates.map((item) => item.seen[index]))}`,
    );

  console.log("Midpoint residuals (ns/call; a large residual suggests nonlinear costs):");
  for (const name of names.filter((candidate) => candidate.endsWith(`_${middle}`))) {
    const prefix = name.slice(0, -String(middle).length);
    const residual = median(
      rounds.map(
        (round) => round[name] - (round[`${prefix}${short}`] + round[`${prefix}${long}`]) / 2,
      ),
    );
    console.log(`${name}: ${residual.toFixed(1)}`);
  }

  console.log("Mixed paths, head minus plan: measured / fitted / planner estimate (ns/call)");
  for (const state of ["new", "seen"]) {
    const fittedErrors: number[] = [];
    const currentErrors: number[] = [];
    for (const plan of names.filter((name) => name.endsWith(`_plan_${state}`))) {
      const head = plan.replace("_plan_", "_head_");
      const delta = rounds.map((round) => round[head] - round[plan]);
      const fitted = costOf(head, model) - costOf(plan, model);
      const planned = costOf(head, current) - costOf(plan, current);
      fittedErrors.push(Math.abs(median(delta) - fitted));
      currentErrors.push(Math.abs(median(delta) - planned));
      console.log(`${plan}: ${format(delta)} / ${fitted.toFixed(1)} / ${planned.toFixed(1)}`);
    }
    console.log(
      `${state} mean absolute error: fitted ${mean(fittedErrors).toFixed(1)}, planner ${mean(currentErrors).toFixed(1)}`,
    );
  }
}
