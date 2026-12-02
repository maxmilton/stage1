// The selftest suite's known answers (suites/selftest/README.md "Columns"): each column runs its
// percent of the base's units per sample in every case, at the base's ops.

import { beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { GROUPS } from "../suites/selftest/groups.ts";
import { suite } from "../suites/selftest/suite.ts";
import { bunBundle } from "./bundle.ts";
import { INFRA, TREE } from "./config.ts";
import { HOST_BUN } from "./engines.ts";
import type { Row } from "./hosts/globals.ts";
import { runProcess } from "./run.ts";
import { entryOf } from "./suite.ts";

/** Each column's work in percent of the base's (the README's table), in its default order. */
const PERCENT: Record<string, number> = { base: 100, up2: 102, up5: 105, up10: 110, down5: 95 };
const COLUMNS = Object.keys(PERCENT);

/**
 * The rows of `variant`'s bundle of `group` as a smoke run builds it (run.ts), run in the bun host
 * with `performance.now` reading cases.ts's `work()`, which adds a unit's k as the unit ends: each
 * sample's "ms" is k times its units (the outer loop's count, not the steps inside a unit).
 */
const workRows = async (variant: string, group: string): Promise<Row[]> => {
  const dir = mkdtempSync(`${tmpdir()}/stage1-bench-selftest-`);
  try {
    const cases = JSON.stringify(`${INFRA}/suites/selftest/cases.ts`);
    const entry = entryOf(suite, true, variant, await suite.load(variant), group, ".", []);
    writeFileSync(
      `${dir}/entry.js`,
      `import { work } from ${cases};\nperformance.now = work;\n${entry}`,
    );
    const js = await bunBundle({
      entry: `${dir}/entry.js`,
      root: TREE,
      define: { BENCH_SMOKE: "true" },
    });
    writeFileSync(`${dir}/bundle.mjs`, js);
    const { rows, error } = await runProcess([process.execPath, HOST_BUN, `${dir}/bundle.mjs`], 60);
    if (error !== undefined) throw new Error(`${variant}/${group}: ${error}`);
    return rows;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

describe("selftest suite", () => {
  /** Every column's rows, all groups in order (read only). */
  const rows: Record<string, Row[]> = {};
  beforeAll(async () => {
    const lists = await Promise.all(
      COLUMNS.flatMap((column) => Object.keys(GROUPS).map((group) => workRows(column, group))),
    );
    const groups = Object.keys(GROUPS).length;
    for (const [index, column] of COLUMNS.entries())
      rows[column] = lists.slice(index * groups, (index + 1) * groups).flat();
  }, 120_000);
  const opsOf = (column: string): [string, number][] =>
    rows[column].map(([caseName, ops]) => [caseName, ops]);

  test("lists its five columns as defaults, base first", () => {
    expect.assertions(1);
    expect(suite.defaults.columns).toEqual(COLUMNS);
  });
  test("has a variant for each column and no other", () => {
    expect.assertions(1);
    expect(suite.variants()).toEqual(COLUMNS.toSorted());
  });
  test.each(COLUMNS)("records %s's percent as its meta", async (column) => {
    expect.assertions(1);
    const { meta } = await suite.load(column);
    expect(meta).toEqual({ percent: PERCENT[column] });
  });
  test("runs each group's cases in groups.ts's order", () => {
    expect.assertions(1);
    expect(rows["base"].map(([name]) => name)).toEqual(
      Object.values(GROUPS).flatMap(({ cases }) => cases),
    );
  });
  test.each(COLUMNS.slice(1))("%s reports the base's ops in every case", (column) => {
    expect.assertions(1);
    expect(opsOf(column)).toEqual(opsOf("base"));
  });
  test.each(COLUMNS)("%s runs its percent of the base's units in every sample", (column) => {
    expect.assertions(1);
    // Smoke runs keep 2 samples; each sample's "ms" is k times its units (`workRows`)
    expect(rows[column].map(([name, , samples]) => [name, samples])).toEqual(
      opsOf(column).map(([name, ops]) => {
        const work = (ops * PERCENT[column]) / 100;
        return [name, [work, work]];
      }),
    );
  });
});
