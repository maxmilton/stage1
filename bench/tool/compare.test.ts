// compare: the cells and ratios of two records (compare.ts).
//   cd bench && flock ~/.cache/stage1-bench.lock bun test tool

import { describe, expect, test } from "bun:test";
import { accountingLine, agree, buildLine, compare, machineLine, setupLine } from "./compare.ts";
import type { EngineCheck } from "./engines.ts";
import type { ProcRecord, ResultCell, RoundMeta, RunRecord } from "./record.ts";
import type { Paired } from "./stats.ts";

/** A comparison: its pooled-median ratio, ± and per-round ratios (each at `rounds`, else `ratio`). */
const at = (ratio: number, half: number, rounds = ratio): Paired => ({
  ratio,
  byRound: Array.from({ length: 10 }, () => rounds),
  half,
  mwu: Number.NaN,
  rounds: 10,
  side: 10,
});

/** 10 rounds of 7 equal samples at `centre` ms. */
const resultCell = (centre: number, ops = 1000): ResultCell => ({
  ops,
  rounds: Array.from({ length: 10 }, (_, round) =>
    Array.from({ length: 7 }, () => centre * (1 + ((round % 3) - 1) * 0.01)),
  ),
});

/** A bun record of columns signals (the base) and klass: case -> their cells (null: n/a). */
const record = (cases: Record<string, [ResultCell, ResultCell | null]>): RunRecord => ({
  date: "2026-11-26T00:00:00.000Z",
  seconds: 1,
  smoke: false,
  rounds: 10,
  roundsPlanned: 10,
  cases: ".",
  minify: "terser",
  columns: ["signals", "klass"],
  engines: ["bun"],
  versions: {},
  gate: "",
  bundles: {},
  wall: {},
  results: {
    bun: Object.fromEntries(
      Object.entries(cases).map(([caseName, [base, next]]) => [
        caseName,
        { suite: "s", columns: { signals: base, klass: next } },
      ]),
    ),
  },
  errors: [],
});

describe("agree", () => {
  test("is true within the combined half-widths", () => {
    expect.assertions(1);
    // |ln 1.10 − ln 1.13| = 0.027 ≤ √2 · ln 1.03 = 0.042
    expect(agree(at(1.1, 0.03), at(1.13, 0.03))).toBe(true);
  });
  test("is false outside them", () => {
    expect.assertions(1);
    // |ln 1.10 − ln 1.16| = 0.053 > 0.042
    expect(agree(at(1.1, 0.03), at(1.16, 0.03))).toBe(false);
  });
  test("is undefined without a half-width (one round)", () => {
    expect.assertions(1);
    expect(agree(at(1.1, Number.NaN), at(1.1, 0.03))).toBeUndefined();
  });
  test("tests the mean per-round log ratios, not the pooled medians", () => {
    expect.assertions(2);
    // Pooled medians 1.10 and 1.16 (a miss), per round both 1.13
    expect(agree(at(1.1, 0.03, 1.13), at(1.16, 0.03, 1.13))).toBe(true);
    // Pooled medians both 1.13, per round 1.10 and 1.16
    expect(agree(at(1.13, 0.03, 1.1), at(1.13, 0.03, 1.16))).toBe(false);
  });
});

describe("compare", () => {
  test("keeps an excluded timing individually comparable when the geomean is empty", () => {
    expect.assertions(2);
    const older = record({ startup: [resultCell(10), resultCell(15)] });
    const newer = {
      ...record({ startup: [resultCell(10), resultCell(20)] }),
      excludeFromAggregate: ["startup"],
    };
    const text = compare(newer, older, [["bun", "bun"]]);
    expect(text).toContain("no cases in the aggregate");
    expect(text).toContain("misses: startup");
  });
  test("names a case only one record ran, a differing n/a row and differing ops", () => {
    expect.assertions(1);
    const older = record({
      read4: [resultCell(10), resultCell(10)],
      read16: [resultCell(10), resultCell(10)],
      track4: [resultCell(10), null],
    });
    const newer = record({
      read4: [resultCell(10), resultCell(10, 2000)],
      read16: [resultCell(10), null],
    });
    const lines = compare(newer, older, [["bun", "bun"]]).split("\n");
    expect(lines.find((line) => line.startsWith("cells:"))).toBe(
      "cells: 3 differ: cases only in old: track4; read4 klass: ops 2000 vs 1000; read16 klass: n/a in new only",
    );
  });
  test("takes the geomean over the cases both ran", () => {
    expect.assertions(1);
    const older = record({
      read4: [resultCell(10), resultCell(12)],
      read16: [resultCell(10), resultCell(30)],
    });
    const newer = record({ read4: [resultCell(10), resultCell(12)] });
    expect(compare(newer, older, [["bun", "bun"]])).toContain("klass: geomean (1 cases) 1.200");
  });
  test("lists a case whose ratios disagree as a miss, the pooled median and per round", () => {
    expect.assertions(1);
    const older = record({ read4: [resultCell(10), resultCell(12)] });
    const newer = record({ read4: [resultCell(10), resultCell(15)] });
    expect(compare(newer, older, [["bun", "bun"]])).toContain(
      "misses: read4 1.500 pooled (paired 1.500 ±0.0%) vs 1.200 pooled (paired 1.200 ±0.0%)",
    );
  });
  // The twin is calibrated across runs on the mean per-round test too (same-setup pairs and a
  // round-permutation null, 2026-11-28)
  test("tests the A/A twin's column as every other: on the mean per-round log ratios", () => {
    expect.assertions(2);
    // New: the twin and klass 1.5× slower in 4 of 10 rounds (pooled medians stay ~1, per round 1.18)
    const shifted = resultCell(10);
    for (const round of [6, 7, 8, 9])
      shifted.rounds[round] = shifted.rounds[round].map((sample) => sample * 1.5);
    const three = (next: ResultCell, twin: ResultCell): RunRecord => {
      const run = record({ read4: [resultCell(10), next] });
      run.columns = ["signals", "klass", "signals~aa"];
      run.results["bun"]["read4"].columns["signals~aa"] = twin;
      return run;
    };
    const lines = compare(three(shifted, shifted), three(resultCell(10), resultCell(10)), [
      ["bun", "bun"],
    ]).split("\n");
    expect(lines.find((line) => line.startsWith("klass:"))).toContain("cases within 0 of 1");
    expect(lines.find((line) => line.startsWith("signals~aa:"))).toContain("cases within 0 of 1");
  });
  test("joins a column's parts without empty ones when no pick is among the cases", () => {
    expect.assertions(1);
    const run: RunRecord = {
      ...record({ read4: [resultCell(10), resultCell(12)] }),
      picks: [["create", "create4"]],
    };
    const lines = compare(run, run, [["bun", "bun"]]).split("\n");
    expect(lines.find((line) => line.startsWith("klass:"))).toMatch(
      /^klass: geomean \(1 cases\) [^;]+ within; cases within 1 of 1$/u,
    );
  });
  test("says when a column has no timed case with rounds in both records", () => {
    expect.assertions(1);
    const empty: ResultCell = { ops: 1000, rounds: [] };
    const run = record({ read4: [empty, empty] });
    expect(compare(run, run, [["bun", "bun"]])).toContain(
      "klass: no timed case with rounds in both records: ratios not compared",
    );
  });
  test("leaves a record's loud cells out of its ratios", () => {
    expect.assertions(1);
    const older = record({ read4: [resultCell(10), resultCell(12)] });
    const slowed = resultCell(12);
    const loud = [0, 1, 2, 3, 4, 5];
    for (const round of loud)
      slowed.rounds[round] = slowed.rounds[round].map((sample) => sample * 2);
    const newer: RunRecord = {
      ...record({ read4: [resultCell(10), slowed] }),
      busyMax: 1,
      procs: loud.map((round) => ({
        round,
        engine: "bun",
        column: "klass",
        group: "s",
        ms: 1,
        busy: 3,
      })),
    };
    expect(compare(newer, older, [["bun", "bun"]])).toContain("klass: geomean (1 cases) 1.200");
  });
});

/**
 * `resultCell(centre)` with each round's first sample at `fast` ms (a fast mode within its
 * process).
 */
const fastFirst = (centre: number, fast: number): ResultCell => {
  const out = resultCell(centre);
  for (const samples of out.rounds) samples[0] = fast;
  return out;
};

describe("compare (a record of the removed per-round min)", () => {
  test("reads it on its medians, as the record without it", () => {
    expect.assertions(1);
    const median = record({ read4: [resultCell(10), fastFirst(10, 6)] });
    const min = Object.assign(structuredClone(median), { perRound: "min" });
    // klass's fastest samples about 0.6 of the base's; its medians equal
    expect(compare(min, median, [["bun", "bun"]])).toMatch(
      /^klass: geomean \(1 cases\) 1\.000 pooled \(paired 1\.000 ±0\.0%\) vs 1\.000 pooled \(paired 1\.000 ±0\.0%\) within;/mu,
    );
  });
});

/** A WebKit check on `path`, as a run records it. */
const webkit = (path: "host" | "container", version: string): EngineCheck => ({
  label: "webkit",
  role: "information",
  version,
  launch: "",
  flags: {},
  browser: { path, skipped: [], revision: "2388", target: "27.2", client: "1.65.1", core: "/x" },
  pass: true,
  problems: [],
  notes: [],
});

describe("buildLine", () => {
  test("flags an engine that moved from the container to the host", () => {
    expect.assertions(1);
    const container = "27.2 (rev 2388, image v1.65.1-resolute@c7f896c7a37f) (Playwright 1.65.1)";
    const host = "27.2 (rev 2388, host build 2026-11-02T09:25:00) (Playwright 1.65.1)";
    expect(buildLine(webkit("host", host), webkit("container", container))).toEqual([
      `build changed: ${host} on the host (new) vs ${container} on the container (old)`,
    ]);
  });
  test("says nothing when the build and path are the same", () => {
    expect.assertions(1);
    const version = "27.2 (rev 2388, image v1.65.1-resolute@c7f896c7a37f) (Playwright 1.65.1)";
    expect(buildLine(webkit("container", version), webkit("container", version))).toEqual([]);
  });
});

/** A record whose first round ran at EPP `epp`. */
const ranAt = (epp: string): RunRecord => ({
  ...record({}),
  roundsMeta: [
    {
      machine: { governor: "performance", epp, boost: "1 / 1", maxKHz: "4830600", slices: {} },
    } as RoundMeta,
  ],
});

/** `ranAt(epp)` on a machine of CPU model `cpu` under virtualization `virt` (env.ts `env`). */
const on = (cpu: string, virt: string, epp: string): RunRecord => ({
  ...ranAt(epp),
  env: { cpu, virt },
});

describe("machineLine", () => {
  test("flags an EPP that differs between the records' first rounds, old to new", () => {
    expect.assertions(1);
    expect(machineLine(ranAt("balance_performance"), ranAt("performance"))).toEqual([
      "machine differs (old -> new): epp performance -> balance_performance",
    ]);
  });
  test("says nothing when the frequency settings match", () => {
    expect.assertions(1);
    expect(machineLine(ranAt("performance"), ranAt("performance"))).toEqual([]);
  });
  test("flags another CPU model or virtualization, before the frequency settings", () => {
    expect.assertions(1);
    expect(
      machineLine(on("Xeon", "kvm", "balance_performance"), on("Ryzen", "none", "performance")),
    ).toEqual([
      'machine differs (old -> new): cpu Ryzen -> Xeon, virt none -> kvm, epp performance -> balance_performance: margins measured on one machine need not hold here (bench/METHODOLOGY.md "Records")',
    ]);
  });
  test("says nothing when the CPU model and the virtualization match", () => {
    expect.assertions(1);
    expect(
      machineLine(on("Ryzen", "none", "performance"), on("Ryzen", "none", "performance")),
    ).toEqual([]);
  });
  test("compares no host fact a record does not state (older records)", () => {
    expect.assertions(1);
    const newer = { ...ranAt("performance"), env: { cpu: "Xeon", virt: "kvm" } };
    expect(machineLine(newer, { ...ranAt("performance"), env: {} })).toEqual([]);
  });
});

/** A record whose bun processes saw `cpus` CPUs each. */
const sawCpus = (...cpus: number[]): RunRecord => ({
  ...record({}),
  procs: cpus.map((count): ProcRecord => ({
    round: 0,
    engine: "bun",
    column: "signals",
    group: "s",
    ms: 1,
    cpus: count,
  })),
});

/** `run` as pinned to `cpus` ("all": not pinned), as its idle check at the start records it. */
const pinned = (run: RunRecord, cpus: string): RunRecord => ({
  ...run,
  idleStart: {
    idle: true,
    busyOthers: 0,
    foreign: [],
    ...(cpus !== "all" && { cpus }),
  },
});
const BUN: [string, string][] = [["bun", "bun"]];

describe("accountingLine", () => {
  test("flags records whose runs read their own CPU differently", () => {
    expect.assertions(1);
    const tree: RunRecord = { ...record({}), accounting: "tree" };
    const systemd: RunRecord = { ...record({}), accounting: "systemd" };
    expect(accountingLine(tree, systemd)[0]).toMatch(
      /^setup differs: CPU accounting tree \(new\) vs systemd \(old\): /u,
    );
  });
  test("names the scope as the new record's and the tree as the old's", () => {
    expect.assertions(1);
    const tree: RunRecord = { ...record({}), accounting: "tree" };
    const systemd: RunRecord = { ...record({}), accounting: "systemd" };
    expect(accountingLine(systemd, tree)[0]).toContain(
      "read from the run's systemd scope in the new record, its process tree in the old",
    );
  });
  test("reads a record without accounting as a systemd scope's", () => {
    expect.assertions(1);
    expect(accountingLine({ ...record({}), accounting: "systemd" }, record({}))).toEqual([]);
  });
});

describe("setupLine", () => {
  test("flags CPU counts every engine saw differently, with what that moved", () => {
    expect.assertions(1);
    expect(setupLine(sawCpus(2, 2), sawCpus(16), BUN)).toEqual([
      "setup differs: CPU count seen 2 (new) vs 16 (old): on one machine, across 16 and 2 CPUs geomeans moved by at most ~1.2% per pair of runs, while single cases moved consistently by up to ~18% (bun write_effect and create4_after, node create16 and read4, chrome batch4, component and track4, chrome-maglev component): confirm a decision that rests on one case on the target setup",
    ]);
  });
  test("names every count a record's processes saw", () => {
    expect.assertions(1);
    expect(setupLine(sawCpus(16, 2), sawCpus(16), BUN)[0]).toMatch(
      /^setup differs: CPU count seen 2\/16 \(new\) vs 16 \(old\):/u,
    );
  });
  test("names the engines whose counts differ when not every engine's do", () => {
    expect.assertions(1);
    const newer = { ...sawCpus(2), engines: ["bun", "node"] };
    expect(
      setupLine(newer, sawCpus(16), [
        ["bun", "bun"],
        ["node", "node"],
      ])[0],
    ).toMatch(/^setup differs: CPU count seen bun 2 \(new\) vs 16 \(old\):/u);
  });
  test("flags a pin that differs, at the same CPU count, with what the CPUs alone moved", () => {
    expect.assertions(1);
    const [newer, older] = [pinned(sawCpus(2), "6-7"), pinned(sawCpus(2), "6,10")];
    expect(setupLine(newer, older, BUN)).toEqual([
      "setup differs: CPUs used 6-7 (new) vs 6,10 (old): on one machine, at one CPU count which CPUs moved single cases too (bun write_effect read 1.16 pinned to one thread of each of two cores, 1.28–1.37 on the two threads of one core): confirm a decision that rests on one case on the target setup",
    ]);
  });
  test("flags a pinned run against one that may use every CPU", () => {
    expect.assertions(1);
    const [newer, older] = [pinned(sawCpus(2), "6-7"), pinned(sawCpus(16), "all")];
    expect(setupLine(newer, older, BUN)[0]).toMatch(
      /^setup differs: CPU count seen 2 \(new\) vs 16 \(old\); CPUs used 6-7 \(new\) vs all \(old\): on one machine, across 16 and 2 CPUs/u,
    );
  });
  test("says nothing when the counts and the pins match", () => {
    expect.assertions(1);
    const [newer, older] = [pinned(sawCpus(16), "all"), pinned(sawCpus(16, 16), "all")];
    expect(setupLine(newer, older, BUN)).toEqual([]);
  });
  test("says nothing when a record has no CPU counts or idle check (older records)", () => {
    expect.assertions(1);
    const older = {
      ...record({}),
      procs: [{ round: 0, engine: "bun", column: "signals", group: "s", ms: 1 }],
    };
    const newer = pinned(sawCpus(2), "6-7");
    expect(setupLine(newer, older, BUN)).toEqual([]);
  });
});
