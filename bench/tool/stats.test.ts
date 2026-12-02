// The decision rule's parts (stats.ts), the planner's round count (plan.ts) and the report's verdicts
// on a synthetic record, loud cells left out (report.ts). Run under the lock: bun test counts as benchmark-like load.
//   cd bench && flock ~/.cache/stage1-bench.lock bun test tool

import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { TOOL } from "./config.ts";
import type { EngineCheck } from "./engines.ts";
import { codeHash } from "./env.ts";
import {
  estimate,
  fitRounds,
  type LoadedRunRecord,
  parseTarget,
  planText,
  roundsFor,
  sigmaOf,
  wallOf,
} from "./plan.ts";
import type { ProcRecord, RunRecord } from "./record.ts";
import { analyse, masked, noStarText, render, resolvingLine, virtText } from "./report.ts";
import {
  bimodal,
  detectable,
  disagree,
  geomeanOf,
  halfWidth,
  isGood,
  isReal,
  kOf,
  largestGood,
  mannWhitney,
  nextGood,
  noiseOf,
  type Paired,
  paired,
  robustSd,
  roundsRatio,
  rulePower,
  sd,
  uniform,
} from "./stats.ts";

/** Rounds of 7 samples around each centre (±0.5%, deterministic). */
const rounds = (...centres: number[]): number[][] =>
  centres.map((centre) => [0.995, 0.998, 1, 1, 1, 1.002, 1.005].map((spread) => centre * spread));

/** A comparison with `count` paired rounds, `side` of them on the ratio's side. */
const compared = (ratio: number, count: number, side: number): Paired => ({
  ratio,
  byRound: [],
  half: 0.01,
  mwu: 0.01,
  rounds: count,
  side,
});

describe("kOf", () => {
  test("is the 5% sign test's K: 6 of 6, 9 of 10, 14 of 18, 15 of 20", () => {
    expect.assertions(1);
    expect([kOf(6), kOf(10), kOf(18), kOf(20)]).toEqual([6, 9, 14, 15]);
  });
  test("is out of reach below 6 rounds (all 5 on one side: two-sided p = 0.0625)", () => {
    expect.assertions(1);
    expect(kOf(5)).toBe(6);
  });
});

describe("mannWhitney", () => {
  test("gives the exact two-sided p of full separation of 5 and 5", () => {
    expect.assertions(1);
    expect(mannWhitney([1, 2, 3, 4, 5], [6, 7, 8, 9, 10])).toBeCloseTo(2 / 252, 6);
  });
  test("gives 1 for identical groups", () => {
    expect.assertions(1);
    expect(mannWhitney([1, 2, 3], [1, 2, 3])).toBe(1);
  });
});

describe("paired", () => {
  test("skips a round one column lacks (null in JSON)", () => {
    expect.assertions(2);
    const result = paired(rounds(10, 10, 10, 10), [...rounds(11), null, ...rounds(11, 11)]);
    expect(result?.rounds).toBe(3);
    expect(result?.byRound[1]).toBeUndefined();
  });
  test("takes the ratio of pooled medians", () => {
    expect.assertions(1);
    expect(paired([[1, 2, 9]], [[2, 4, 4]])?.ratio).toBe(2);
  });
  test("counts the rounds on the ratio's side of 1", () => {
    expect.assertions(1);
    expect(paired(rounds(10, 10, 10, 10), rounds(11, 11, 9, 11))?.side).toBe(3);
  });
  test("gives nothing without a common round", () => {
    expect.assertions(1);
    expect(paired([[1, 2]], [undefined, [1, 2]])).toBeUndefined();
  });
  test("pairs each process's median sample", () => {
    expect.assertions(1);
    expect(paired([[10, 12, 14]], [[9, 13, 13]])?.byRound).toEqual([13 / 12]);
  });
});

describe("robustSd", () => {
  test("is 1.4826 × the median absolute deviation × the small-sample factor, whatever the outlier", () => {
    expect.assertions(1);
    // |x − 3|: 2 1 0 1 97, median 1; Croux and Rousseeuw's factor at n = 5: 1.206
    expect(robustSd([1, 2, 3, 4, 100])).toBeCloseTo(1.4826 * 1.206, 12);
  });
  test.each([6, 9, 17, 40])("estimates a normal sample's SD without bias at %i values", (count) => {
    expect.assertions(1);
    const random = uniform(count);
    const normal = (): number =>
      Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random());
    const draws = 20_000;
    let sum = 0;
    for (let draw = 0; draw < draws; draw++) sum += robustSd(Array.from({ length: count }, normal));
    // the published factors leave ±1.1% with this median (even n averaged), 20 000 draws ±0.6% (2
    // se at n = 6); without them the MAD reads 0.84, 0.91, 0.95 and 0.98
    expect(Math.abs(sum / draws - 1)).toBeLessThan(0.015);
  });
});

describe("isReal", () => {
  test("accepts a change past the floor, outside the band, on K of R ≥ 6 rounds", () => {
    expect.assertions(1);
    expect(isReal(compared(1.05, 10, 9), 0.01, 0.03)).toBe(true);
  });
  test("accepts 14 of 18 rounds on its side, not 13", () => {
    expect.assertions(1);
    expect([
      isReal(compared(1.05, 18, 14), 0, 0.03),
      isReal(compared(1.05, 18, 13), 0, 0.03),
    ]).toEqual([true, false]);
  });
  test("accepts a speed-up as well", () => {
    expect.assertions(1);
    expect(isReal(compared(0.95, 6, 6), 0.01, 0.03)).toBe(true);
  });
  test("rejects a change under the floor", () => {
    expect.assertions(1);
    expect(isReal(compared(1.02, 10, 10), 0.01, 0.03)).toBe(false);
  });
  test("rejects a change inside the A/A band", () => {
    expect.assertions(1);
    expect(isReal(compared(1.05, 10, 10), 0.06, 0.03)).toBe(false);
  });
  test("rejects fewer than K of R rounds on its side", () => {
    expect.assertions(1);
    expect(isReal(compared(1.05, 10, 8), 0.01, 0.03)).toBe(false);
  });
  test("rejects 5 rounds, all on its side", () => {
    expect.assertions(1);
    expect(isReal(compared(1.05, 5, 5), 0.01, 0.03)).toBe(false);
  });
});

describe("geomeanOf", () => {
  const one: Paired = {
    ratio: 1.21,
    byRound: [1.21, 1.21, undefined],
    half: 0,
    mwu: 0,
    rounds: 2,
    side: 2,
  };
  const two: Paired = { ratio: 1, byRound: [1, 1, 1], half: 0, mwu: 0, rounds: 3, side: 0 };
  test("is the geomean of the cases' ratios", () => {
    expect.assertions(1);
    expect(geomeanOf([one, two]).ratio).toBeCloseTo(1.1, 6);
  });
  test("leaves incomplete aggregate rounds empty", () => {
    expect.assertions(1);
    expect(geomeanOf([one, two]).byRound[2]).toBeUndefined();
  });
  test("counts complete rounds", () => {
    expect.assertions(1);
    expect(geomeanOf([one, two]).rounds).toBe(2);
  });
});

describe("good round counts", () => {
  test("are 6 and every R where K(R) = K(R − 1): 6, 9, 12, 15, 17, 20, 23, 25, 28", () => {
    expect.assertions(1);
    expect(Array.from({ length: 30 }, (_, at) => at).filter((count) => isGood(count))).toEqual([
      6, 9, 12, 15, 17, 20, 23, 25, 28,
    ]);
  });
  test("the largest up to 8 is 6, and none up to 5", () => {
    expect.assertions(1);
    expect([largestGood(8), largestGood(5)]).toEqual([6, undefined]);
  });
  test("the next after 9 is 12, and after 0 is 6", () => {
    expect.assertions(1);
    expect([nextGood(9), nextGood(0)]).toEqual([12, 6]);
  });
});

describe("detectable", () => {
  test("is the floor, nearly, without noise", () => {
    expect.assertions(1);
    expect(detectable(0.0001, 6, 0.03)).toBeCloseTo(0.03, 3);
  });
  test("is the smallest change caught 80% of the time", () => {
    expect.assertions(2);
    const change = detectable(0.02, 9, 0.01) ?? Number.NaN;
    expect(rulePower(0.02, change, 9, 0.01)).toBeGreaterThanOrEqual(0.8);
    expect(rulePower(0.02, change - 0.002, 9, 0.01)).toBeLessThan(0.8);
  });
  test("is none below 6 rounds", () => {
    expect.assertions(1);
    expect(detectable(0.01, 5, 0.01)).toBeUndefined();
  });
});

describe("roundsRatio", () => {
  test("is the geometric mean of the per-round ratios, holes left out", () => {
    expect.assertions(1);
    expect(roundsRatio({ byRound: [1, undefined, 4] })).toBeCloseTo(2, 12);
  });
  test("is undefined without a paired round", () => {
    expect.assertions(1);
    expect(roundsRatio({ byRound: [undefined] })).toBeUndefined();
  });
});

describe("disagree", () => {
  // chrome-maglev read4 in a hold beside 16 busy threads: pooled 1.087, rounds 1.25–2.06
  test("is true for a pooled median outside the per-round estimate's ±", () => {
    expect.assertions(1);
    expect(disagree(1.087, 1.6, 0.12)).toBe(true);
  });
  test("is false within it", () => {
    expect.assertions(1);
    expect(disagree(1.05, 1.04, 0.02)).toBe(false);
  });
  test("is false without a ± (one round)", () => {
    expect.assertions(1);
    expect(disagree(1.087, 1.6, Number.NaN)).toBe(false);
  });
  test("reads the ± as a ratio: ×1.1 apart is its edge at ±10%", () => {
    expect.assertions(1);
    expect([disagree(1.0999, 1, 0.1), disagree(1.101, 1, 0.1), disagree(1, 1.101, 0.1)]).toEqual([
      false,
      true,
      true,
    ]);
  });
});

describe("halfWidth", () => {
  test("is 0 for identical rounds", () => {
    expect.assertions(1);
    expect(halfWidth([0.1, 0.1, 0.1])).toBeCloseTo(0, 12);
  });
  test("is NaN for one round", () => {
    expect.assertions(1);
    expect(halfWidth([0.1])).toBeNaN();
  });
});

describe("bimodal", () => {
  test("flags two process modes with the gap and the rounds in each", () => {
    expect.assertions(1);
    expect(bimodal(rounds(10, 10, 10, 10, 20, 20, 20, 20, 20, 20))).toBe("×2.00 (4/6 rounds)");
  });
  test("ignores one outlier process", () => {
    expect.assertions(1);
    expect(bimodal(rounds(10, 10, 10, 10, 10, 10, 10, 10, 10, 25))).toBeUndefined();
  });
  test("ignores unimodal process spread", () => {
    expect.assertions(1);
    expect(bimodal(rounds(10, 10.2, 9.9, 10.1, 10, 9.8, 10.3, 10, 10.1, 9.9))).toBeUndefined();
  });
  test("needs 4 rounds", () => {
    expect.assertions(1);
    expect(bimodal(rounds(10, 10, 20))).toBeUndefined();
  });
  test("flags a split from 5%", () => {
    expect.assertions(1);
    // A recorded A/A twin, chrome batch4: processes at ~14.35 or ~15.45 ms
    const split = rounds(...Array.from({ length: 18 }, (_, round) => (round < 11 ? 14.35 : 15.45)));
    expect(bimodal(split)).toBe("×1.08 (11/7 rounds)");
  });
  test("ignores a split under 5%", () => {
    expect.assertions(1);
    expect(bimodal(rounds(10, 10, 10, 10, 10.45, 10.45, 10.45, 10.45))).toBeUndefined();
  });
  test("ignores a split under 4× the within-process SD", () => {
    expect.assertions(2);
    // samples 2… SD 1.9% in log: 4× is 7.4%, so a 7% split is within-process noise
    const noisy = [10, 10, 10, 10, 10.7, 10.7, 10.7, 10.7].map((centre) =>
      [0.97, 0.98, 1, 1.02, 1.03, 0.99, 1.01].map((factor) => centre * factor),
    );
    expect(bimodal(noisy)).toBeUndefined();
    expect(bimodal(rounds(10, 10, 10, 10, 10.7, 10.7, 10.7, 10.7))).toBe("×1.07 (4/4 rounds)");
  });
  test("ignores V8's slow first sample in the within-process spread", () => {
    expect.assertions(1);
    // As recorded on chrome-fieldtrial read4_one: sample 1 ~1.7× the rest (V8 mid tier)
    const firstSlow = rounds(10, 10, 10, 10, 13, 13, 13, 13);
    for (const samples of firstSlow) samples[0] *= 1.7;
    expect(bimodal(firstSlow)).toBe("×1.30 (4/4 rounds)");
  });
});

describe("roundsFor", () => {
  test("is the first count where * peaks at which rulePower reaches 80%", () => {
    expect.assertions(1);
    // σ 1.5%, a 2% geomean: 54% in 6 rounds, 46% in 8, 79% in 9, 72% in 11, 90% in 12
    const powers = [6, 8, 9, 11, 12].map((count) => rulePower(0.015, 0.02, count, 0.01));
    expect([roundsFor(0.015, 0.02, 0.01), powers.map((power) => power >= 0.8)]).toEqual([
      12,
      [false, false, false, false, true],
    ]);
  });
  // A run stops at its --rounds: 13 would be judged worse than 12 but for Monte Carlo noise
  test("passes over a count where * does not peak, though its power reads 80%", () => {
    expect.assertions(1);
    // σ 3.1%, a 4% case: 79.8% in 12 rounds, 80.2% in 13 and 14, 86.7% in 15
    expect(roundsFor(0.031, 0.04, 0.03)).toBe(15);
  });
  test("is 6 for a change far past the floor, where the sign test can first mark anything", () => {
    expect.assertions(1);
    expect(roundsFor(0.001, 0.05, 0.03)).toBe(6);
  });
  test("is none at the floor, which * marks at most about half the time", () => {
    expect.assertions(1);
    expect(roundsFor(0.005, 0.01, 0.01)).toBeUndefined();
  });
  test("is none past 100 rounds", () => {
    expect.assertions(1);
    // A 2% geomean: from 94 rounds at σ 5.2%, from 101 at 5.4%
    expect([roundsFor(0.052, 0.02, 0.01), roundsFor(0.054, 0.02, 0.01)]).toEqual([94, undefined]);
  });
});

describe("rulePower", () => {
  test("catches a change far past the floor in 6 quiet rounds", () => {
    expect.assertions(1);
    expect(rulePower(0.02, 0.1, 6, 0.03)).toBeGreaterThan(0.95);
  });
  test("never marks a change under the floor", () => {
    expect.assertions(1);
    expect(rulePower(0.005, 0.02, 18, 0.03)).toBe(0);
  });
  test("matches injected 18-round A/A twins at their median σ: 3% caught about 4 in 10", () => {
    expect.assertions(2);
    // Injected: 39% (3%), 84% (5%); this model at σ 4.4%: 39%, 92%
    const power = rulePower(0.044, 0.03, 18, 0.03);
    expect(power).toBeGreaterThan(0.3);
    expect(power).toBeLessThan(0.5);
  });
  test("is the same every call (seeded)", () => {
    expect.assertions(1);
    expect(rulePower(0.03, 0.04, 10, 0.03)).toBe(rulePower(0.03, 0.04, 10, 0.03));
  });
});

describe("fitRounds", () => {
  test("adds the runner's 1.15 margin only to the next round", () => {
    expect.assertions(1);
    // 17 + 21 × 52.8 + 1.15 × 52.8 = 1186.5 ≤ 1200; one more round needs 1239.3
    expect(fitRounds(1200, 17, 52.8)).toBe(22);
  });
});

/** A one-round bun record of `signals` whose `read` group took `seconds` (smoke: as its estimate). */
const walled = (smoke: boolean, cases: string, seconds: number): LoadedRunRecord => ({
  file: `/records/store/${smoke ? "smoke" : "full"}.json`,
  run: {
    date: "2026-11-26T00:00:00.000Z",
    seconds: 1,
    smoke,
    rounds: 1,
    roundsPlanned: 1,
    cases,
    minify: "terser",
    columns: ["signals"],
    engines: ["bun"],
    versions: {},
    gate: "",
    bundles: {},
    wall: { bun: { signals: { read: seconds * 1000 } } },
    ...(smoke && { estimates: { bun: { signals: seconds } } }),
    results: {},
    errors: [],
  },
});

describe("wallOf", () => {
  test("prefers the requested source tree when two labels run one variant", () => {
    expect.assertions(1);
    const match = walled(false, ".", 4);
    match.run.columns = ["before", "after"];
    match.run.wall = { bun: { before: { read: 2000 }, after: { read: 4000 } } };
    match.run.rounds = 1;
    match.run.columnSources = {
      before: { variant: "signals", root: "/first", git: { dir: "/first" } },
      after: { variant: "signals", root: "/second", git: { dir: "/second" } },
    };
    expect(
      wallOf([match], ["bun"], "bun", { variant: "signals", root: "/second" }, ".")?.seconds,
    ).toBe(4);
  });
  test("identifies a wall borrowed from another root", () => {
    expect.assertions(1);
    const older = walled(false, ".", 2);
    older.run.root = "/other";
    expect(
      wallOf([older], ["bun"], "bun", { variant: "signals", root: "/requested" }, ".")?.note,
    ).toContain("/other");
  });
  // Regression: a full-suite wall planned a two-case run 3.6–9× too long
  test("takes a smoke estimate of the same cases before a full-size wall of other cases", () => {
    expect.assertions(2);
    const runs = [walled(false, ".", 2.7), walled(true, "^read4$", 0.3)];
    const wall = wallOf(runs, ["bun"], "bun", { variant: "signals" }, "^read4$");
    expect(wall?.seconds).toBe(0.3);
    expect(wall?.note).toBe("est.");
  });
  test("takes a full-size wall before a smoke estimate of the same cases", () => {
    expect.assertions(1);
    const runs = [walled(true, ".", 3), walled(false, ".", 2.7)];
    expect(wallOf(runs, ["bun"], "bun", { variant: "signals" }, ".")?.seconds).toBe(2.7);
  });
});

/** Whether `estimate` calls the walls of `runs` rough, planning bun `signals` on `cases`. */
const rough = (runs: LoadedRunRecord[], cases: string): boolean =>
  estimate({ runs, columns: ["signals"], engines: ["bun"], cases, groups: 1, pageEngines: 0 })
    .rough;

describe("estimate", () => {
  // A smoke estimate overstated timed walls 1.3–1.9× here: a run trusts it no further than round 1
  test("calls a smoke estimate rough", () => {
    expect.assertions(1);
    expect(rough([walled(true, ".", 3)], ".")).toBe(true);
  });
  test("calls another --cases' wall rough", () => {
    expect.assertions(1);
    expect(rough([walled(false, ".", 2.7)], "^read4$")).toBe(true);
  });
  test("trusts a timed wall of the same cases", () => {
    expect.assertions(1);
    expect(rough([walled(false, ".", 2.7)], ".")).toBe(false);
  });
});

/** A 6-round bun A/A record (`signals` and `signals~aa`, two cases) of `cases`, dated `date`. */
const aaRun = (name: string, date: string, cases: string): LoadedRunRecord => {
  const base = { ops: 1000, rounds: rounds(10, 10, 10, 10, 10, 10) };
  const twin = { ops: 1000, rounds: rounds(10, 10.2, 9.8, 10.3, 9.9, 10) };
  const result = { suite: "read", columns: { signals: base, "signals~aa": twin } };
  return {
    file: `/records/store/${name}.json`,
    run: {
      date,
      seconds: 1,
      smoke: false,
      rounds: 6,
      roundsPlanned: 6,
      cases,
      minify: "terser",
      columns: ["signals", "signals~aa"],
      engines: ["bun"],
      versions: {},
      gate: "",
      bundles: {},
      wall: {},
      results: { bun: { read4: result, write_nosub: result } },
      errors: [],
    },
  };
};

describe("sigmaOf", () => {
  // Regression: a two-case A/A run set the σ of every full-suite plan after it
  test("takes the A/A noise of the same cases before a newer record of other cases", () => {
    expect.assertions(1);
    const runs = [
      aaRun("two-cases", "2026-11-26T13:00:00.000Z", "^(read4|write_nosub)$"),
      aaRun("full", "2026-11-26T12:00:00.000Z", "."),
    ];
    expect(sigmaOf(runs, "bun", ".")?.from).toBe("store/full");
  });
  test("falls back to a record of other cases, marked", () => {
    expect.assertions(1);
    const runs = [aaRun("full", "2026-11-26T12:00:00.000Z", ".")];
    expect(sigmaOf(runs, "bun", "^read4$")?.from).toBe("store/full, cases /./");
  });
  test("reads a record of the removed per-round min on its medians, unmarked", () => {
    expect.assertions(1);
    const loaded = aaRun("min", "2026-11-26T12:00:00.000Z", ".");
    const run = Object.assign(loaded.run, { perRound: "min" });
    // The twin's first sample twice as fast in every other round: its fastest samples spread, its
    // medians not
    const twin = run.results["bun"]["read4"].columns["signals~aa"]?.rounds ?? [];
    for (const [round, samples] of twin.entries()) if (round % 2 === 0) samples[0] /= 2;
    const sigma = sigmaOf([{ ...loaded, run }], "bun", ".");
    // The SD of the twin's per-round log ratios: ln 1, 1.02, 0.98, 1.03, 0.99, and 1
    expect([sigma?.from, sigma?.geo.toFixed(4)]).toEqual(["store/min", "0.0185"]);
  });
});

/** The first line of `bench.ts plan store signals klass …`: the columns it plans. */
const plan = (...extra: string[]): string =>
  Bun.spawnSync(["bun", `${TOOL}/bench.ts`, "plan", "store", "signals", "klass", ...extra])
    .stdout.toString()
    .split("\n", 1)[0];

/** planText for bun `signals` with no records (the built-in σ, no walls) and `target`. */
const builtInPlan = (target: string): string =>
  planText(
    { runs: [], columns: ["signals"], engines: ["bun"], cases: ".", groups: 7, pageEngines: 0 },
    parseTarget(target),
    1200,
  );

describe("plan", () => {
  test("defaults to a 2% geomean target, which * can reach (at the 1% floor it never does)", () => {
    expect.assertions(1);
    expect(
      Bun.spawnSync([
        "bun",
        `${TOOL}/bench.ts`,
        "plan",
        "store",
        "signals",
        "klass",
      ]).stdout.toString(),
    ).toContain("rounds where * catches geo 2% 80% of the time");
  });
  test("plans the A/A twin a timed run adds", () => {
    expect.assertions(1);
    expect(plan()).toContain("signals klass signals~aa");
  });
  test("plans no twin with --no-aa", () => {
    expect.assertions(1);
    expect(plan("--no-aa")).not.toContain("~aa");
  });
  test("calls the case σ robust", () => {
    expect.assertions(1);
    expect(builtInPlan("geo:1%")).toContain(
      "σ (A/A): bun geo 1.4% case robust 3.9/5.1% (store A/A, built in)",
    );
  });
  test("sizes a target's rounds by * itself at the geomean's σ or the robust case σ, and says so", () => {
    expect.assertions(1);
    expect(
      ["geo:5%", "case:5%"].map(
        (target) => /80% of the time \((?<how>[^)]*)\)/u.exec(builtInPlan(target))?.groups?.["how"],
      ),
    ).toEqual([
      "stats.ts rulePower at the geomean's σ, as below and in the report's resolving power",
      "stats.ts rulePower at the robust case σ, as below and in the report's resolving power",
    ]);
  });
  test("sizes a geomean target at its σ and 1% floor, a case target at its σ and 3% floor", () => {
    expect.assertions(1);
    // The built-in bun σ (geo 1.4%, case 3.9/5.1%) by rulePower: geo 2% from 9 rounds (none at
    // the 3% floor); case 4% from 17 (15 at the 1% floor, 6 at the geomean's σ), at the p75 from 30
    expect(
      ["geo:2%", "case:4%", "case:4%@p75"].map(
        (target) => /: bun (?<count>\S+) -> /u.exec(builtInPlan(target))?.groups?.["count"],
      ),
    ).toEqual(["9", "17", "30"]);
  });
  // Regression: a missing wall counted as a free round, so 790 rounds "fit" the budget
  test("leaves the minutes open without a wall", () => {
    expect.assertions(1);
    expect(builtInPlan("geo:2%")).toContain("-> 9 rounds minutes unknown (walls missing)");
  });
});

describe("codeHash", () => {
  test("changes with a file's content and ignores tests", () => {
    expect.assertions(2);
    const dir = mkdtempSync(`${tmpdir()}/code-hash-`);
    try {
      writeFileSync(`${dir}/a.ts`, "1");
      writeFileSync(`${dir}/a.test.ts`, "1");
      const before = codeHash([dir]);
      writeFileSync(`${dir}/a.test.ts`, "2");
      expect(codeHash([dir])).toBe(before);
      writeFileSync(`${dir}/a.ts`, "2");
      expect(codeHash([dir])).not.toBe(before);
    } finally {
      rmSync(dir, { recursive: true });
    }
  });
});

/** A cell of `count` rounds around `centre`. */
const resultCell = (centre: number, count = 10): { ops: number; rounds: number[][] } => ({
  ops: 1000,
  rounds: rounds(...Array.from({ length: count }, () => centre)),
});

/** A 10-round bun record; each case gives [base, base~aa, next] centres (mem4: 1 round, bytes). */
const record = (cases: Record<string, [number, number, number]>): RunRecord => ({
  date: "2026-11-19T00:00:00.000Z",
  seconds: 1,
  smoke: false,
  rounds: 10,
  roundsPlanned: 10,
  cases: ".",
  minify: "terser",
  columns: ["base", "base~aa", "next"],
  engines: ["bun"],
  versions: {},
  gate: "",
  bundles: {},
  wall: {},
  results: {
    bun: Object.fromEntries(
      Object.entries(cases).map(([caseName, [base, aa, next]]) => {
        const count = caseName.startsWith("mem") ? 1 : 10;
        return [
          caseName,
          {
            suite: "g",
            columns: {
              base: resultCell(base, count),
              "base~aa": resultCell(aa, count),
              next: resultCell(next, count),
            },
          },
        ];
      }),
    ),
  },
  errors: [],
});
/** `next` 5% slower on one of two cases; mem4 20% bigger. */
const SLOWER: Record<string, [number, number, number]> = {
  slower: [10, 10, 10.5],
  same: [10, 10, 10],
  mem4: [100, 100, 120],
};

describe("analyse", () => {
  test("regression: includes cold-prefixed timings from legacy records in the geomean", () => {
    expect.assertions(1);
    expect(analyse(record({ cold_active: [10, 10, 11] })).geomeans["bun"]["next"]?.cases).toBe(1);
  });
  test("marks a 5% case real", () => {
    expect.assertions(1);
    expect(analyse(record(SLOWER)).summary["bun"]["slower"]["next"]?.real).toBe(true);
  });
  test("leaves an unchanged case unmarked", () => {
    expect.assertions(1);
    expect(analyse(record(SLOWER)).summary["bun"]["same"]["next"]?.real).toBe(false);
  });
  test("never marks the A/A twin, even 6% off", () => {
    expect.assertions(1);
    expect(
      analyse(record({ drift: [10, 10.6, 10] })).summary["bun"]["drift"]["base~aa"]?.real,
    ).toBe(false);
  });
  test("leaves a change inside the case's A/A band unmarked", () => {
    expect.assertions(1);
    expect(analyse(record({ noisy: [10, 10.6, 10.5] })).summary["bun"]["noisy"]["next"]?.real).toBe(
      false,
    );
  });
  test("keeps mem cases out of the geomean", () => {
    expect.assertions(2);
    const geo = analyse(record(SLOWER)).geomeans["bun"]["next"];
    expect(geo.cases).toBe(2);
    expect(geo.ratio).toBeCloseTo(Math.sqrt(1.05), 6);
  });
  test("marks a 2.5% geomean real", () => {
    expect.assertions(1);
    expect(analyse(record(SLOWER)).geomeans["bun"]["next"].real).toBe(true);
  });
  test("bands a geomean by the cases the A/A twin has when it lost one", () => {
    expect.assertions(1);
    const run = record({ off: [10, 10.4, 10.25], lost: [10, 10, 10.25] });
    delete run.results["bun"]["lost"].columns["base~aa"];
    // The twin's 4% on `off` bands next's 2.5% geomean (no band at all before)
    expect(analyse(run).geomeans["bun"]["next"].real).toBe(false);
  });
  test("reads a record of the removed per-round min on its medians", () => {
    expect.assertions(1);
    const run = Object.assign(record({ split: [10, 10, 10.5] }), { perRound: "min" });
    // One fast sample in each of the base's processes: 7 ms on the min, 10 on the median
    for (const column of ["base", "base~aa"])
      for (const samples of run.results["bun"]["split"].columns[column]?.rounds ?? [])
        samples[0] = 7;
    expect(analyse(run).summary["bun"]["split"]["next"]?.ratioRounds).toBeCloseTo(1.05, 6);
  });
});

/** A process of group g that saw `busy` cores busy in `round`. */
const busyProc = (round: number, busy = 3): ProcRecord => ({
  round,
  engine: "bun",
  column: "next",
  group: "g",
  ms: 1,
  busy,
});
/** `run` with a process of its group g that saw 3 cores busy in each of `at` (busyMax 1). */
const loud = (run: RunRecord, at: number[]): RunRecord => ({
  ...run,
  busyMax: 1,
  procs: at.map((round) => busyProc(round)),
});
/** `run` with `column`'s samples of `caseName` × `factor` in the rounds `at`. */
const scaled = (
  run: RunRecord,
  caseName: string,
  column: string,
  at: number[],
  factor: number,
): RunRecord => {
  const target = run.results["bun"][caseName].columns[column];
  if (!target) throw new Error(`no ${caseName} ${column}`);
  for (const round of at) target.rounds[round] = target.rounds[round].map((ms) => ms * factor);
  return run;
};

describe("masked", () => {
  test("empties a loud cell's round in every column of its timed cases", () => {
    expect.assertions(1);
    const { columns } = masked(loud(record(SLOWER), [2])).results["bun"]["slower"];
    expect(Object.values(columns).map((each) => each?.rounds[2])).toEqual([[], [], []]);
  });
  test("keeps mem cases, which count bytes", () => {
    expect.assertions(1);
    const { columns } = masked(loud(record(SLOWER), [0])).results["bun"]["mem4"];
    expect(columns["next"]?.rounds[0]).toHaveLength(7);
  });
  test("keeps a round whose only loud process a redo replaced", () => {
    expect.assertions(1);
    const run: RunRecord = {
      ...record(SLOWER),
      busyMax: 1,
      procs: [{ ...busyProc(2), replaced: true }],
    };
    expect(masked(run).results["bun"]["slower"].columns["next"]?.rounds[2]).toHaveLength(7);
  });
  test("empties a cell whose process read over the record's cleanMax, under its busyMax", () => {
    expect.assertions(1);
    const run: RunRecord = {
      ...record(SLOWER),
      busyMax: 1,
      cleanMax: 0.5,
      procs: [busyProc(2, 0.7)],
    };
    expect(masked(run).results["bun"]["slower"].columns["next"]?.rounds[2]).toEqual([]);
  });
  test("holds a record without busyMax to 1 core (BUSY_MAX), not to a 2-CPU run's 0.25", () => {
    expect.assertions(1);
    const run: RunRecord = { ...record(SLOWER), procs: [busyProc(2, 0.5)] };
    expect(masked(run)).toBe(run);
  });
});

describe("analyse (loud cells)", () => {
  test("pairs no loud round", () => {
    expect.assertions(1);
    const run = loud(record(SLOWER), [2]);
    expect(analyse(run).summary["bun"]["slower"]["next"]?.pairedRounds).toBe(9);
  });
  test("flags no process modes that only loud rounds make", () => {
    expect.assertions(2);
    const run = scaled(record(SLOWER), "same", "base", [5, 6, 7, 8, 9], 2);
    expect(analyse(run).summary["bun"]["same"]["base"]?.bimodal).toBeDefined();
    expect(
      analyse(loud(run, [5, 6, 7, 8, 9])).summary["bun"]["same"]["base"]?.bimodal,
    ).toBeUndefined();
  });
  test("bands by the A/A twin's quiet rounds only", () => {
    expect.assertions(1);
    // The twin 50% off in six loud rounds would band next's 5% away
    const run = scaled(record(SLOWER), "slower", "base~aa", [0, 1, 2, 3, 4, 5], 1.5);
    expect(
      analyse(loud(run, [0, 1, 2, 3, 4, 5])).summary["bun"]["slower"]["next"]?.band,
    ).toBeCloseTo(0, 6);
  });
  test("takes the first sample from quiet rounds only", () => {
    expect.assertions(1);
    const run = scaled(record(SLOWER), "slower", "next", [0, 1, 2, 3, 4, 5], 3);
    expect(
      analyse(loud(run, [0, 1, 2, 3, 4, 5])).summary["bun"]["slower"]["next"]?.ratioFirst,
    ).toBeCloseTo(1.05, 6);
  });
  test("counts the cases left with fewer than 6 clean rounds, mem cases apart", () => {
    expect.assertions(1);
    const run = loud(record(SLOWER), [0, 1, 2, 3, 4]);
    expect(analyse(run).noise["bun"]).toMatchObject({
      cases: 2,
      few: 2,
      rounds: 5,
      caseRounds: 5,
    });
  });
});

describe("noStarText", () => {
  test("takes the median case's clean rounds rounded down (the base's, without an A/A twin)", () => {
    expect.assertions(1);
    // 5 and 6 clean rounds: the median 5.5 is no round count `*` could use
    const run = { ...record(SLOWER), columns: ["base", "next"] };
    const empty = (caseName: string, holes: number[]): void => {
      const { base } = run.results["bun"][caseName].columns;
      for (const round of holes) if (base) base.rounds[round] = [];
    };
    empty("slower", [0, 1, 2, 3, 4]);
    empty("same", [0, 1, 2, 3]);
    expect(noStarText(analyse(run).noise["bun"])).toBe(
      "geomean needs 6 complete rounds: 5 rounds available",
    );
  });
  const aa = { geo: 0.01, caseMed: 0.01, caseP75: 0.01, geoRounds: 9, caseRounds: 9 };
  const base = { cases: 4, few: 0, rounds: 9, caseRounds: 9 };
  test("names an engine with fewer than 6 rounds with a clean case", () => {
    expect.assertions(1);
    const { noise } = analyse(loud(record(SLOWER), [0, 1, 2, 3, 4]));
    expect(noStarText(noise["bun"])).toBe("geomean needs 6 complete rounds: 5 rounds available");
  });
  test("reads the A/A twin's rounds with a clean case over the base's", () => {
    expect.assertions(1);
    expect(noStarText({ ...base, aa: { ...aa, geoRounds: 5 } })).toBe(
      "geomean needs 6 complete rounds: 5 rounds available",
    );
  });
  test("says 1 round, not 1 rounds", () => {
    expect.assertions(1);
    expect(noStarText({ ...base, rounds: 1 })).toBe(
      "geomean needs 6 complete rounds: 1 round available",
    );
  });
  test("names an engine whose median case has fewer than 6 clean rounds, its geomean's * possible", () => {
    expect.assertions(1);
    expect(noStarText({ ...base, aa: { ...aa, caseRounds: 5 } })).toBe(
      "the median case has 5 clean rounds: no `*` on half the cases or more (the geomean's is possible)",
    );
  });
  test("passes an engine with 6 clean rounds on both", () => {
    expect.assertions(1);
    expect(noStarText({ ...base, aa: { ...aa, geoRounds: 6, caseRounds: 6 } })).toBeUndefined();
  });
  test("reads the base's rounds without an A/A twin", () => {
    expect.assertions(2);
    expect(noStarText({ ...base, rounds: 4 })).toBe(
      "geomean needs 6 complete rounds: 4 rounds available",
    );
    expect(noStarText({ ...base, caseRounds: 5 })).toBe(
      "the median case has 5 clean rounds: no `*` on half the cases or more (the geomean's is possible)",
    );
  });
  test("names an engine that ran no round", () => {
    expect.assertions(1);
    expect(noStarText()).toBe("geomean needs 6 complete rounds: 0 rounds available");
  });
  test("passes an engine with no timed case (nothing to judge)", () => {
    expect.assertions(1);
    expect(noStarText({ cases: 0, few: 0, rounds: 0, caseRounds: 0 })).toBeUndefined();
  });
});

describe("resolvingLine", () => {
  const noise = { geo: 0.0001, caseMed: 0.0001, caseP75: 0.0001, caseRounds: 9 };
  test("reads the geomean at its own σ and the median case at the cases' rounds", () => {
    expect.assertions(1);
    const aa = { ...noise, geo: 0.02, geoRounds: 9, caseRounds: 5 };
    expect(resolvingLine({ aa, cases: 4, few: 4, rounds: 9, caseRounds: 5 }, true)).toContain(
      `geomean ≥ ${(100 * (detectable(0.02, 9, 0.01) ?? 0)).toFixed(1)}%, case median no \`*\` possible (5 clean rounds)`,
    );
  });
  test("gives the smallest change * catches 80% of the time: the floors without noise", () => {
    expect.assertions(1);
    expect(
      resolvingLine(
        { aa: { ...noise, geoRounds: 9 }, cases: 4, few: 0, rounds: 9, caseRounds: 9 },
        true,
      ),
    ).toContain(
      "`*` catches 80%: geomean ≥ 1.0%, case median ≥ 3.0%; 0 of 4 cases have fewer than 6 clean rounds",
    );
  });
  test("calls the case σ robust", () => {
    expect.assertions(1);
    expect(
      resolvingLine(
        { aa: { ...noise, geoRounds: 9 }, cases: 4, few: 0, rounds: 9, caseRounds: 9 },
        true,
      ),
    ).toContain("case median 0.0% robust σ over 9 clean rounds");
  });
  test("says no * is possible below 6 clean rounds", () => {
    expect.assertions(1);
    expect(
      resolvingLine(
        { aa: { ...noise, geoRounds: 5 }, cases: 4, few: 4, rounds: 5, caseRounds: 5 },
        true,
      ),
    ).toBe(
      "geomean needs 6 complete rounds: 5 rounds available; 4 of 4 cases have fewer than 6 clean rounds",
    );
  });
  test("says the resolving power is unknown without an A/A twin", () => {
    expect.assertions(1);
    expect(resolvingLine({ cases: 4, few: 0, rounds: 9, caseRounds: 9 }, false)).toMatch(
      /^resolving power unknown \(no A\/A twin\)/u,
    );
  });
  // A run that stopped in round 1: its twin's one paired round gives no σ
  test("says no * is possible below 6 rounds with a clean case without the twin's σ", () => {
    expect.assertions(2);
    const one = { cases: 4, few: 4, rounds: 1, caseRounds: 1 };
    const said =
      "geomean needs 6 complete rounds: 1 round available; 4 of 4 cases have fewer than 6 clean rounds";
    expect(resolvingLine(one, true)).toBe(said);
    expect(resolvingLine(one, false)).toBe(said);
  });
  test("names a twin with no σ apart from a missing twin", () => {
    expect.assertions(1);
    expect(resolvingLine({ cases: 4, few: 0, rounds: 9, caseRounds: 9 }, true)).toMatch(
      /^resolving power unknown \(the A\/A twin has no case with 2 paired rounds\)/u,
    );
  });
});

/** SLOWER's record as if run on `chrome` under an arm the registry no longer describes. */
const recorded = (): RunRecord => {
  const run = record(SLOWER);
  const check: EngineCheck = {
    label: "chrome (as recorded)",
    role: "information",
    version: "158",
    launch: "",
    flags: {},
    pass: true,
    problems: [],
    notes: [],
  };
  return {
    ...run,
    engines: ["chrome"],
    checks: { chrome: check },
    results: { chrome: run.results["bun"] },
  };
};

/** A case of 9 paired rounds, one slowed 50% (a cloud episode): the rule resists it, an SD not. */
const outlier = (): Paired => {
  const pair = compared(1, 9, 9);
  pair.byRound = [0.98, 0.99, 1, 1.01, 1.02, 0.99, 1, 1.01, 1.5];
  return pair;
};

describe("noiseOf", () => {
  // Regression: an even number of cases gave 7.5 rounds, which the power model ran as 8
  test("gives the median case's rounds as a round count", () => {
    expect.assertions(1);
    const pairs = [7, 8].map((count) => {
      const pair = compared(1, count, count);
      pair.byRound = [1.01, 0.99, 1.02];
      return pair;
    });
    expect(noiseOf(pairs)?.caseRounds).toBe(7);
  });
  test("gives a case with one outlier round its robust σ, not its SD", () => {
    expect.assertions(2);
    const logs = outlier().byRound.map((value) => Math.log(value ?? Number.NaN));
    // robust 1.5% against an SD of 13.6%
    expect(noiseOf([outlier()])?.caseMed).toBeCloseTo(robustSd(logs), 12);
    expect(noiseOf([outlier()])?.caseMed).toBeLessThan(0.02);
  });
  test("keeps the geomean's σ an SD", () => {
    expect.assertions(1);
    const logs = outlier().byRound.map((value) => Math.log(value ?? Number.NaN));
    expect(noiseOf([outlier()])?.geo).toBeCloseTo(sd(logs), 12);
  });
  test("leaves out a case of one paired round", () => {
    expect.assertions(1);
    const one = compared(1, 1, 1);
    one.byRound = [1.5];
    expect(noiseOf([outlier(), one])?.caseMed).toBe(noiseOf([outlier()])?.caseMed);
  });
});

describe("virtText", () => {
  test("names the container markers without systemd-detect-virt", () => {
    expect.assertions(1);
    expect(virtText({ container: ["/.dockerenv"] })).toBe(", container: /.dockerenv");
  });
  test("names the virtualization and the markers", () => {
    expect.assertions(1);
    expect(virtText({ virt: "kvm", container: ["/run/.containerenv"] })).toBe(
      ", virt kvm (container: /run/.containerenv)",
    );
  });
});

/**
 * An 18-round record whose case `late` runs 10 ms in 12 rounds and 100 ms in 6 in the base (and
 * its twin), 10 ms more in each round in `next`: pooled medians 10 vs 20 (2.0), per-round ratios
 * 2.0 and 1.1 (geometric mean 1.64, ±16%).
 */
const apart = (): RunRecord => {
  const levels = Array.from({ length: 18 }, (_, at) => (at < 12 ? 10 : 100));
  const later = levels.map((level) => level + 10);
  const run = { ...record({ late: [10, 10, 20] }), rounds: 18 };
  run.results["bun"]["late"].columns = {
    base: { ops: 1000, rounds: rounds(...levels) },
    "base~aa": { ops: 1000, rounds: rounds(...levels) },
    next: { ops: 1000, rounds: rounds(...later) },
  };
  return run;
};

describe("render", () => {
  // The registry can change after a run (roles have moved before); the record keeps what was judged
  test("heads an engine's section with its recorded label and role", () => {
    expect.assertions(1);
    const run = recorded();
    expect(render(run, analyse(run))).toMatch(/^## chrome \(as recorded\) \[information\]:/mu);
  });
  test("sorts the arms by their recorded roles", () => {
    expect.assertions(1);
    const run = recorded();
    expect(render(run, analyse(run))).toMatch(/^arms: judged -; information chrome$/mu);
  });
  test("lists a case whose pooled median lies outside the per-round estimate's ±", () => {
    expect.assertions(1);
    const run = apart();
    expect(render(run, analyse(run))).toMatch(
      /^pooled median vs per-round estimate apart \(1\): next late 2\.00 vs per round 1\.64 ±/mu,
    );
  });
  test("marks that case's ratio cell with !", () => {
    expect.assertions(1);
    const run = apart();
    expect(render(run, analyse(run), { cases: true })).toMatch(
      /^\| late \|.* 2\.00\*~! \(pooled\); paired [\d.]+ ±/mu,
    );
  });
  test("lists no case when the estimates agree", () => {
    expect.assertions(1);
    const run = record(SLOWER);
    expect(render(run, analyse(run))).not.toContain("estimate apart");
  });
  test("gives no resolving-power line for an engine name the registry no longer has", () => {
    expect.assertions(1);
    const run = { ...record(SLOWER), engines: ["chromium-old"] };
    run.results = { "chromium-old": run.results["bun"] };
    expect(render(run, analyse(run))).not.toContain("resolving power");
  });
});

test("explicit case metadata determines which cases contribute to the geomean", () => {
  expect.assertions(2);
  const run = record({ memory_copy: [10, 10, 20], retained: [10, 10, 40], startup: [10, 10, 80] });
  run.heapCases = ["retained"];
  run.excludeFromAggregate = ["startup"];
  const result = analyse(run);
  expect(result.geomeans["bun"]["next"].ratio).toBe(2);
  expect(result.summary["bun"]["startup"]["next"]?.ratioMedian).toBe(8);
});

test("a single observed slowdown supplies one complete aggregate round", () => {
  expect.assertions(1);
  const stable = paired(rounds(1, 1, 1, 1, 1, 1), rounds(1, 1, 1, 1, 1, 1));
  const slow = paired([[1]], [[2]]);
  if (!stable || !slow) throw new Error("expected paired observations");
  expect(geomeanOf([stable, slow]).rounds).toBe(1);
});

test("unequal work suppresses the speed ratio and retains each per-op duration", () => {
  expect.assertions(2);
  const run = record({ probe: [2, 2, 7] });
  const cells = run.results["bun"]["probe"].columns;
  cells["base"] = resultCell(2, 10);
  cells["base"].ops = 2;
  cells["next"] = resultCell(7, 10);
  cells["next"].ops = 7;
  const stat = analyse(run).summary["bun"]["probe"]["next"];
  expect(stat?.ratioMedian).toBeUndefined();
  expect(stat?.median).toBe(1e6);
});

test("a 5 µs clock flags a 35 µs candidate sample at the case floor", () => {
  expect.assertions(1);
  const run = record({ fast: [3, 3, 0.035] });
  run.checks = {
    bun: { gate: { quantumUs: 5 }, flags: {}, problems: [], notes: [] } as unknown as EngineCheck,
  };
  expect(render(run, analyse(run), { cases: true })).toContain(
    "next 0.0350 (timer step ≥ target change)",
  );
});

test("missing a configured control round removes the candidate round from inference", () => {
  expect.assertions(1);
  const run = record(SLOWER);
  const twin = run.results["bun"]["slower"].columns["base~aa"];
  if (!twin) throw new Error("expected twin");
  twin.rounds[2] = [];
  expect(analyse(run).geomeans["bun"]["next"].rounds).toBe(9);
});
