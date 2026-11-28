// The decision rule's parts (stats.ts), the planner's round count (plan.ts) and the report's verdicts
// on a synthetic record, loud cells left out (report.ts). Run under the lock: bun test counts as benchmark-like load.
//   cd bench && flock ~/.cache/stage1-bench.lock bun test tool

import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { TOOL } from "./config.ts";
import type { Check } from "./engines.ts";
import { codeHash } from "./env.ts";
import {
  estimate,
  fitRounds,
  type Loaded,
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
  centredMeans,
  detectable,
  disagree,
  geomeanOf,
  guarded,
  halfWidth,
  isGood,
  isReal,
  kOf,
  largestGood,
  mannWhitney,
  minGap,
  nextGood,
  noiseOf,
  type Paired,
  paired,
  robustSd,
  roundsRatio,
  rulePower,
  sd,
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
  test("pairs each process's median sample by default", () => {
    expect.assertions(1);
    expect(paired([[10, 12, 14]], [[9, 13, 13]])?.byRound).toEqual([13 / 12]);
  });
  test("pairs each process's fastest sample under the per-round min", () => {
    expect.assertions(1);
    expect(paired([[10, 12, 14]], [[9, 13, 13]], "min")?.byRound).toEqual([0.9]);
  });
  test("keeps the pooled medians' ratio under the per-round min", () => {
    expect.assertions(1);
    expect(paired([[10, 12, 14]], [[9, 13, 13]], "min")?.ratio).toBe(13 / 12);
  });
});

describe("robustSd", () => {
  test("is 1.4826 × the median absolute deviation, whatever the outlier", () => {
    expect.assertions(1);
    // |x − 3|: 2 1 0 1 97, median 1
    expect(robustSd([1, 2, 3, 4, 100])).toBeCloseTo(1.4826, 12);
  });
});

describe("guarded", () => {
  test("holds a case whose two per-round estimates lie over 3% apart, on either side", () => {
    expect.assertions(1);
    expect([guarded(0.0301), guarded(-0.0301)]).toEqual([true, true]);
  });
  test("leaves a case exactly 3% apart", () => {
    expect.assertions(1);
    expect([guarded(0.03), guarded(-0.03)]).toEqual([false, false]);
  });
  test("leaves a case without paired rounds", () => {
    expect.assertions(1);
    const none = minGap(compared(1, 0, 0), compared(1, 0, 0));
    expect(guarded(none)).toBe(false);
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
  test("fills a round a case lacks from the cases that have it (centred)", () => {
    expect.assertions(1);
    // Round 3: the cases' level √1.21 = 1.1, times `two`'s shift from its median, 1
    expect(geomeanOf([one, two]).byRound[2]).toBeCloseTo(1.1, 9);
  });
  test("pairs every round some case has", () => {
    expect.assertions(1);
    expect(geomeanOf([one, two]).rounds).toBe(3);
  });
});

describe("centredMeans", () => {
  test("is the plain mean of a round every case has", () => {
    expect.assertions(1);
    expect(
      centredMeans([
        [1, 4],
        [3, 8],
      ]),
    ).toEqual([2, 6]);
  });
  test("adds a holed round's shift on the cases it has to the cases' level", () => {
    expect.assertions(1);
    // Medians 2 and 20, level 11; round 3 has only case 1, at 3: shift +1
    expect(
      centredMeans([
        [1, 2, 3],
        [20, 20, undefined],
      ])[2],
    ).toBe(12);
  });
  test("skips a round no case has", () => {
    expect.assertions(1);
    expect(
      centredMeans([
        [1, undefined, 3],
        [2, undefined],
      ])[1],
    ).toBeUndefined();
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
const walled = (smoke: boolean, cases: string, seconds: number): Loaded => ({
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
  // Regression: a full-suite wall planned a two-case run 3.6–9× too long
  test("takes a smoke estimate of the same cases before a full-size wall of other cases", () => {
    expect.assertions(2);
    const runs = [walled(false, ".", 2.7), walled(true, "^read4$", 0.3)];
    const wall = wallOf(runs, ["bun"], "bun", "signals", "^read4$");
    expect(wall?.seconds).toBe(0.3);
    expect(wall?.note).toBe("est.");
  });
  test("takes a full-size wall before a smoke estimate of the same cases", () => {
    expect.assertions(1);
    const runs = [walled(true, ".", 3), walled(false, ".", 2.7)];
    expect(wallOf(runs, ["bun"], "bun", "signals", ".")?.seconds).toBe(2.7);
  });
});

/** Whether `estimate` calls the walls of `runs` rough, planning bun `signals` on `cases`. */
const rough = (runs: Loaded[], cases: string): boolean =>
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
const aaRun = (name: string, date: string, cases: string): Loaded => {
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
  test("reads a record of the per-round min on its fastest samples, marked", () => {
    expect.assertions(2);
    const loaded = aaRun("min", "2026-11-26T12:00:00.000Z", ".");
    const run: RunRecord = { ...loaded.run, perRound: "min" };
    // The twin's first sample twice as fast in every other round: its fastest samples spread, its
    // medians not
    const twin = run.results["bun"]["read4"].columns["signals~aa"]?.rounds ?? [];
    for (const [round, samples] of twin.entries()) if (round % 2 === 0) samples[0] /= 2;
    const sigma = sigmaOf([{ ...loaded, run }], "bun", ".");
    expect(sigma?.from).toBe("store/min, per-round min");
    expect(sigma?.geo).toBeGreaterThan(0.3);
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
      "σ (A/A): bun geo 1.4% case robust 3.7/4.9% (store A/A, built in)",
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
    // The built-in bun σ (geo 1.4%, case 3.7/4.9%) by rulePower: geo 2% from 9 rounds (none at
    // the 3% floor); case 4% from 17 (15 at the 1% floor, 6 at the geomean's σ), at the p75 from 28
    expect(
      ["geo:2%", "case:4%", "case:4%@p75"].map(
        (target) => /: bun (?<count>\S+) -> /u.exec(builtInPlan(target))?.groups?.["count"],
      ),
    ).toEqual(["9", "17", "28"]);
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
const cell = (centre: number, count = 10): { ops: number; rounds: number[][] } => ({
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
      Object.entries(cases).map(([kase, [base, aa, next]]) => {
        const count = kase.startsWith("mem") ? 1 : 10;
        return [
          kase,
          {
            suite: "g",
            columns: {
              base: cell(base, count),
              "base~aa": cell(aa, count),
              next: cell(next, count),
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
});

/**
 * `next` 5% slower on two cases under the per-round min; in `split` the base's processes (and its
 * twin's) each have one fast sample at 7 ms (a mode within the process), so there the min-based
 * per-round ratio reads ~1.49 where the median-based one reads 1.05.
 */
const minRun = (): RunRecord => {
  const run: RunRecord = {
    ...record({ split: [10, 10, 10.5], plain: [10, 10, 10.5] }),
    perRound: "min",
  };
  const { columns } = run.results["bun"]["split"];
  for (const column of ["base", "base~aa"])
    for (const samples of columns[column]?.rounds ?? []) samples[0] = 7;
  return run;
};

/**
 * One case `led` under the per-round min: `next` at `first` ms in rounds 1–5 and `last` in 6–10
 * against a base (and its twin) at 10, so its median-based per-round ratios split 5/5 around 1
 * (too few rounds on its side for a `*`), and in rounds 6–10 one sample at `fast` ms in each
 * process of `fastIn` (the base and its twin, or `next`), which puts every min-based ratio on one
 * side.
 */
const led = (first: number, last: number, fastIn: "base" | "next", fast: number): RunRecord => {
  const run: RunRecord = { ...record({ led: [10, 10, 10] }), perRound: "min" };
  const { columns } = run.results["bun"]["led"];
  columns["next"] = {
    ops: 1000,
    rounds: rounds(...[first, last].flatMap((at) => [at, at, at, at, at])),
  };
  for (const column of fastIn === "base" ? ["base", "base~aa"] : ["next"])
    for (const samples of columns[column]?.rounds.slice(5) ?? []) samples[0] = fast;
  return run;
};
/**
 * `led` 1.5% slower by its pooled medians (1.04, 0.99 per round: no geomean `*` on the median), the
 * base's fast samples at `fast`: every min-based ratio above 1, at 7 19% above the median-based
 * estimate, at 9.5 2.3%.
 */
const noiseLed = (fast: number): RunRecord => led(10.4, 9.9, "base", fast);
/** `run`'s verdicts on `led`: on the median (the record without perRound), and on the min. */
const ledVerdicts = (run: RunRecord): Record<string, unknown> => {
  const { perRound: _, ...median } = run;
  const stat = analyse(run).summary["bun"]["led"]["next"];
  return {
    median: analyse(median).summary["bun"]["led"]["next"]?.real,
    real: stat?.real,
    held: stat?.held,
    past: guarded(stat?.minGap),
  };
};

describe("analyse (per-round min)", () => {
  test("holds back a * the median does not give where its two per-round estimates lie over 3% apart", () => {
    expect.assertions(1);
    // Pooled 1.035; per round 1.08 and 0.99 on the median, 1.08 and 1.41 on the min
    expect(ledVerdicts(led(10.8, 9.9, "base", 7))).toEqual({
      median: false,
      real: false,
      held: true,
      past: true,
    });
  });
  test("holds back such a * whose min-based estimate lies over 3% below its median-based one", () => {
    expect.assertions(2);
    // A speed-up: pooled 0.963; per round 0.96 and 1.01 on the median, 0.96 and 0.70 on the min
    const run = led(9.6, 10.1, "next", 7);
    expect(ledVerdicts(run)).toEqual({ median: false, real: false, held: true, past: true });
    expect(analyse(run).summary["bun"]["led"]["next"]?.minGap).toBeLessThan(-0.03);
  });
  // Regression: the guard also took 47 of 539 klass marks both gave (bun read_poly 2.11 in 20 of 20)
  test("keeps the * the median gives, its two per-round estimates over 3% apart", () => {
    expect.assertions(1);
    const stat = analyse(minRun()).summary["bun"]["split"]["next"];
    expect([stat?.real, stat?.held, guarded(stat?.minGap)]).toEqual([true, undefined, true]);
  });
  test("gives no * where only the median marks a case past the guard: the min's own verdict stands", () => {
    expect.assertions(1);
    // next 5% slower on the median every round; in rounds 6–10 one of its samples at 7 ms puts
    // half the min-based ratios at 0.7
    expect(ledVerdicts(led(10.5, 10.5, "next", 7))).toEqual({
      median: true,
      real: false,
      held: undefined,
      past: true,
    });
  });
  test("marks a case whose two per-round estimates agree", () => {
    expect.assertions(1);
    expect(analyse(minRun()).summary["bun"]["plain"]["next"]?.real).toBe(true);
  });
  // Regression: the geomean read the held case's min, which marked it (a Claude Code session's chrome)
  test("reads a case over 3% apart on the median in its column's geomean", () => {
    expect.assertions(1);
    expect(analyse(noiseLed(7)).geomeans["bun"]["next"].real).toBe(false);
  });
  test("reads a case whose two per-round estimates agree on the min in its column's geomean", () => {
    expect.assertions(1);
    expect(analyse(noiseLed(9.5)).geomeans["bun"]["next"].real).toBe(true);
  });
  test("pairs each process's fastest sample, as the record says", () => {
    expect.assertions(1);
    expect(analyse(minRun()).summary["bun"]["split"]["next"]?.ratioRounds).toBeCloseTo(
      (10.5 * 0.995) / 7,
      6,
    );
  });
  test("marks the split case on the median, a record without perRound", () => {
    expect.assertions(1);
    const { perRound: _, ...median } = minRun();
    expect(analyse(median).summary["bun"]["split"]["next"]?.real).toBe(true);
  });
  test("lists the cases the guard held back, both estimates beside the pooled median", () => {
    expect.assertions(1);
    const run = led(10.8, 9.9, "base", 7);
    expect(render(run, analyse(run))).toContain(
      "held back by the min guard (no `*` on the median, and min and median per-round estimates over 3.0% apart) (1): next led 1.03 (10/10): per round 1.23 on the min, 1.03 on the median (+19.2%)",
    );
  });
  test("says so in the header", () => {
    expect.assertions(2);
    const run = minRun();
    const { perRound: _, ...median } = run;
    expect(render(run, analyse(run))).toContain("\nper-round value: each process's fastest");
    expect(render(median, analyse(median))).not.toContain("per-round value");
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
/** `run` with `column`'s samples of `kase` × `factor` in the rounds `at`. */
const scaled = (
  run: RunRecord,
  kase: string,
  column: string,
  at: number[],
  factor: number,
): RunRecord => {
  const target = run.results["bun"][kase].columns[column];
  if (!target) throw new Error(`no ${kase} ${column}`);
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
    const empty = (kase: string, holes: number[]): void => {
      const { base } = run.results["bun"][kase].columns;
      for (const round of holes) if (base) base.rounds[round] = [];
    };
    empty("slower", [0, 1, 2, 3, 4]);
    empty("same", [0, 1, 2, 3]);
    expect(noStarText(analyse(run).noise["bun"])).toBe(
      "the median case has 5 clean rounds: no `*` on half the cases or more (the geomean's is possible)",
    );
  });
  const aa = { geo: 0.01, caseMed: 0.01, caseP75: 0.01, geoRounds: 9, caseRounds: 9 };
  const base = { cases: 4, few: 0, rounds: 9, caseRounds: 9 };
  test("names an engine with fewer than 6 rounds with a clean case", () => {
    expect.assertions(1);
    const { noise } = analyse(loud(record(SLOWER), [0, 1, 2, 3, 4]));
    expect(noStarText(noise["bun"])).toBe("no `*` possible: 5 rounds with a clean case");
  });
  test("reads the A/A twin's rounds with a clean case over the base's", () => {
    expect.assertions(1);
    expect(noStarText({ ...base, aa: { ...aa, geoRounds: 5 } })).toBe(
      "no `*` possible: 5 rounds with a clean case",
    );
  });
  test("says 1 round, not 1 rounds", () => {
    expect.assertions(1);
    expect(noStarText({ ...base, rounds: 1 })).toBe("no `*` possible: 1 round with a clean case");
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
    expect(noStarText({ ...base, rounds: 4 })).toBe("no `*` possible: 4 rounds with a clean case");
    expect(noStarText({ ...base, caseRounds: 5 })).toBe(
      "the median case has 5 clean rounds: no `*` on half the cases or more (the geomean's is possible)",
    );
  });
  test("names an engine that ran no round", () => {
    expect.assertions(1);
    expect(noStarText()).toBe("no `*` possible: 0 rounds with a clean case");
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
      "no `*` possible: 5 rounds with a clean case; 4 of 4 cases have fewer than 6 clean rounds",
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
      "no `*` possible: 1 round with a clean case; 4 of 4 cases have fewer than 6 clean rounds";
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
  const check: Check = {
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
    expect(render(run, analyse(run), { cases: true })).toMatch(/^\| late \|.* 2\.00\*~! ±/mu);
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
