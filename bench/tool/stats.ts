// Statistics (README "Reading a report"; A/A-checked on recorded runs). The unit of replication is
// one process or page: a round's value per column (its samples' median, or their min where the
// record says so: `PerRound`), never a sample. Point estimate = the ratio of pooled medians (as
// every record so far). Around it: per-round paired ratios (column ÷ base, same round), their 95% t
// half-width, Mann-Whitney on per-round values, and the decision rule: a ratio is real when it is
// past its floor (3% per case, 1% on geomeans), outside the same run's A/A band, and at least K of
// R ≥ 6 paired rounds lie on its side of 1, K by the 5% sign test (14 of 18). A geomean's per-round
// value over cases with holes is centred (`centredMeans`). Bimodality is flagged, not corrected.
// Also the rule's power (what `*` catches at a σ and R, the round counts where it peaks), the A/A
// noise it reads (a robust σ per case), and the seeded generator and shuffle that give the runner a
// new column order every round.

// Statistical notation (n, u, z) and exact small-sample loops read best with short names and bit math
// oxlint-disable id-length no-bitwise max-depth oxclippy/similar-names

export const median = (xs: readonly number[]): number => {
  const s = xs.toSorted((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
export const mean = (xs: readonly number[]): number => xs.reduce((a, x) => a + x, 0) / xs.length;
export const sd = (xs: readonly number[]): number => {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1));
};
/**
 * 1.4826 × the median absolute deviation: a normal sample's SD, which one or two outlying values
 * barely move.
 */
export const robustSd = (xs: readonly number[]): number => {
  const m = median(xs);
  return 1.4826 * median(xs.map((x) => Math.abs(x - m)));
};
export const quantile = (xs: readonly number[], q: number): number => {
  const s = xs.toSorted((a, b) => a - b);
  const i = (s.length - 1) * q;
  const lo = Math.floor(i);
  return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo);
};
export const geomean = (xs: readonly number[]): number =>
  Math.exp(mean(xs.map((x) => Math.log(x))));

/** Standard normal CDF (Abramowitz–Stegun 7.1.26 erf). */
const phi = (z: number): number => {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erf =
    1
    - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592)
      * t
      * Math.exp(-x * x);
  return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
};

/** Two-sided Mann-Whitney p: exact for n1, n2 ≤ 20, else normal with tie correction. */
export const mannWhitney = (a: readonly number[], b: readonly number[]): number => {
  const all = [...a.map((x) => [x, 0] as const), ...b.map((x) => [x, 1] as const)].toSorted(
    (l, r) => l[0] - r[0],
  );
  const N = all.length;
  let ra = 0;
  let tie = 0;
  for (let i = 0; i < N;) {
    let j = i;
    while (j + 1 < N && all[j + 1][0] === all[i][0]) j++;
    const t = j - i + 1;
    tie += t ** 3 - t;
    for (let k = i; k <= j; k++) if (all[k][1] === 0) ra += (i + j) / 2 + 1;
    i = j + 1;
  }
  const n1 = a.length;
  const n2 = b.length;
  const u = ra - (n1 * (n1 + 1)) / 2;
  if (n1 <= 20 && n2 <= 20) {
    // f[i][j][u]: arrangements of i a's and j b's with statistic u
    const f: number[][][] = [];
    for (let i = 0; i <= n1; i++) {
      f[i] = [];
      for (let j = 0; j <= n2; j++) {
        if (i === 0 || j === 0) {
          f[i][j] = [1];
        } else {
          const counts = Array.from({ length: i * j + 1 }, () => 0);
          const x = f[i - 1][j];
          const y = f[i][j - 1];
          for (let s = 0; s < x.length; s++) counts[s + j] += x[s];
          for (let s = 0; s < y.length; s++) counts[s] += y[s];
          f[i][j] = counts;
        }
      }
    }
    const dist = f[n1][n2];
    const total = dist.reduce((acc, x) => acc + x, 0);
    const ui = Math.round(u);
    const low = dist.slice(0, ui + 1).reduce((acc, x) => acc + x, 0) / total;
    const high = dist.slice(ui).reduce((acc, x) => acc + x, 0) / total;
    return Math.min(1, 2 * Math.min(low, high));
  }
  const mu = (n1 * n2) / 2;
  const sigma = Math.sqrt(((n1 * n2) / 12) * (N + 1 - tie / (N * (N - 1))));
  return Math.min(1, 2 * (1 - phi((Math.abs(u - mu) - 0.5) / sigma)));
};

/** Two-sided 95% t critical values, df 1–30 (then 1.98). */
const T95 = [
  12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145,
  2.131, 2.12, 2.11, 2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048,
  2.045, 2.042,
];
/** The 95% t half-width of the mean of `logs`, as a fraction of the ratio (NaN below 2). */
export const halfWidth = (logs: readonly number[]): number =>
  logs.length > 1
    ? Math.expm1(((T95[logs.length - 2] ?? 1.98) * sd(logs)) / Math.sqrt(logs.length))
    : Number.NaN;

/** Floors: ~1% is judged only on geomeans; a single case from 3%. */
export const FLOOR_CASE = 0.03;
export const FLOOR_GEOMEAN = 0.01;
/**
 * One tail of the two-sided 5% sign test: the side counted is the estimate's own, chosen by the
 * data.
 */
const SIGN_TAIL = 0.025;
/**
 * K of R (replacing an older harness's R − ⌊R/10⌋): the smallest k with P(X ≥ k) ≤ 2.5% for X ~
 * Binomial(R, ½), the 5% sign test: 6 of 6, 9 of 10, 14 of 18, 15 of 20; R + 1 (never) below 6
 * rounds. On A/A twins with injected shifts at R = 18: 1 false positive in 288 cases, 3% caught
 * 39%, 5% 84%, geomean 1% 10 of 16.
 */
export const kOf = (rounds: number): number => {
  let tail = 0;
  // P(X = k) from k = R down: p(R) = 2^−R, p(k − 1) = p(k) · k / (R − k + 1)
  let p = 0.5 ** rounds;
  for (let k = rounds; k > 0; k--) {
    if (tail + p > SIGN_TAIL) return k + 1;
    tail += p;
    p = (p * k) / (rounds - k + 1);
  }
  return 1;
};
/** Rounds a judged ratio needs: the sign test reaches 5% from 6 (MWU from 5). */
export const MIN_ROUNDS = 6;
/**
 * The round counts where the rule's power peaks: MIN_ROUNDS and every R with K(R) = K(R − 1) (6, 9,
 * 12, 15, 17, 20, …). Its power is a sawtooth in R: one round more raises K by one but for these,
 * so at σ 1.5% a 2% change is caught 54% of the time in 6 rounds, 50% in 7, 46% in 8 and 79% in 9
 * (`rulePower`).
 */
export const isGood = (rounds: number): boolean =>
  rounds === MIN_ROUNDS || (rounds > MIN_ROUNDS && kOf(rounds) === kOf(rounds - 1));
/** The smallest good count above `rounds`. */
export const nextGood = (rounds: number): number => {
  let next = Math.max(rounds + 1, MIN_ROUNDS);
  while (!isGood(next)) next++;
  return next;
};
/** The largest good count up to `rounds`; undefined below MIN_ROUNDS. */
export const largestGood = (rounds: number): number | undefined => {
  let at = rounds;
  while (at >= MIN_ROUNDS && !isGood(at)) at--;
  return at >= MIN_ROUNDS ? at : undefined;
};
/**
 * The most rounds a run goes to with `target` (--rounds): a timed run's (`gated`: clean-round
 * stopping) largest good count up to twice it, at least `target`; else `target`.
 */
export const capOf = (target: number, gated: boolean): number =>
  gated ? Math.max(target, largestGood(2 * target) ?? target) : target;

/** One column against the base over rounds (per-round sample lists). */
export interface Paired {
  /** Pooled-median ratio (the point estimate). */
  ratio: number;
  /** Paired per-round ratios (round index -> ratio; missing when either side lacks the round). */
  byRound: (number | undefined)[];
  /** 95% t half-width of the per-round log ratios. */
  half: number;
  /** Mann-Whitney p on the two columns' per-round values. */
  mwu: number;
  /** Paired rounds, and how many lie on the ratio's side of 1. */
  rounds: number;
  side: number;
}

/** Per-round samples as records hold them: a missing round is a hole, or null once in JSON. */
export type Rounds = readonly (readonly number[] | null | undefined)[];

/**
 * A process's per-round value from its timed samples: their median, or their min (`run
 * --per-round=min`, in the record; a record without it: median). Only the paired ratios (`paired`)
 * read it, and so what they feed (±, side counts, geomeans' per-round values but a case's past
 * MIN_GUARD, σ); the pooled-median point estimate, the A/A band, bimodal flags and the first sample
 * never do.
 */
export type PerRound = "median" | "min";

const roundValues = (rounds: Rounds, perRound: PerRound): (number | undefined)[] => {
  const of = perRound === "min" ? (samples: readonly number[]) => Math.min(...samples) : median;
  return rounds.map((samples) => (samples?.length ? of(samples) : undefined));
};

const onSide = (ratio: number, values: readonly number[]): number =>
  values.filter((value) => (ratio >= 1 ? value > 1 : value < 1)).length;

export const paired = (
  base: Rounds,
  column: Rounds,
  perRound: PerRound = "median",
): Paired | undefined => {
  const mb = roundValues(base, perRound);
  const mc = roundValues(column, perRound);
  const byRound = mc.map((value, round) =>
    value === undefined || mb[round] === undefined ? undefined : value / mb[round],
  );
  const ratios = byRound.filter((value) => value !== undefined);
  const pooledBase = base.flatMap((samples) => samples ?? []);
  const pooledColumn = column.flatMap((samples) => samples ?? []);
  if (ratios.length === 0 || pooledBase.length === 0 || pooledColumn.length === 0) return undefined;
  const ratio = median(pooledColumn) / median(pooledBase);
  return {
    ratio,
    byRound,
    half: halfWidth(ratios.map((x) => Math.log(x))),
    mwu: mannWhitney(
      mc.filter((value) => value !== undefined),
      mb.filter((value) => value !== undefined),
    ),
    rounds: ratios.length,
    side: onSide(ratio, ratios),
  };
};

const defined = (value: number | undefined): value is number => value !== undefined;

/** The per-round paired estimate: the geometric mean of the per-round ratios; undefined with none. */
export const roundsRatio = ({ byRound }: Pick<Paired, "byRound">): number | undefined => {
  const logs = byRound.filter((value) => defined(value)).map((value) => Math.log(value));
  return logs.length === 0 ? undefined : Math.exp(mean(logs));
};

/**
 * Under the per-round min, a case's `*` that the median does not give also needs its per-round
 * estimates (`roundsRatio`) from the min and from the median within this of each other (`guarded`:
 * report.ts holds the rest back, and its geomeans read every case past it on the median): where a
 * process's samples are bimodal within it, the min reads its fast mode only, and noise-led pooled
 * medians got `*` from it. In the cloud records of 2026-11-28 chrome create16's estimates lay
 * 21–25% apart in all 5 Claude Code sessions (at most 5% locally), and across cases at least 4%
 * apart the min added 5 marks and removed 7. In those 7 records and 7 local ones (2026-11-27/28)
 * the min alone gave 22 klass marks: this holds back the 6 over 3% apart (those 5 and one at 3.6%)
 * and keeps 16 (at most 2.8% apart). A mark the median gives stays: holding back every case past
 * 3% also took 47 of the 539 both gave (40 in the cloud), bun read_poly's 2.11 in 20 of 20 rounds
 * among them (3.8% apart), where this leaves the min 555 klass marks to the median's 564. On
 * geomeans it took back the one `*` the min alone gave (chrome in a Claude Code session, from
 * create16).
 */
export const MIN_GUARD = 0.03;

/** Whether a case's `minGap` lies past MIN_GUARD, on either side. */
export const guarded = (gap: number | undefined): boolean =>
  gap !== undefined && Math.abs(gap) > MIN_GUARD;

/**
 * The min-based per-round estimate over the median-based one, − 1 (`MIN_GUARD`); undefined
 * without paired rounds.
 */
export const minGap = (byMin: Paired, byMedian: Paired): number | undefined => {
  const low = roundsRatio(byMin);
  const mid = roundsRatio(byMedian);
  return low === undefined || mid === undefined ? undefined : low / mid - 1;
};

/**
 * Whether two estimates of one ratio disagree by more than the 95% half-width `half` of the
 * per-round ratios: the pooled median (`ratio`) outside the interval around their geometric mean
 * (`rounds`). Display only (no rule reads it): it marks a pooled median that per-round changes,
 * a late tier-up or two process modes, have pulled away from the rounds.
 */
export const disagree = (ratio: number, rounds: number, half: number): boolean =>
  Number.isFinite(half) && Math.abs(Math.log(ratio / rounds)) > Math.log1p(half);

/**
 * Per round, the mean over cases of values (logs) with holes (a loud or failed round): with every
 * case present, their plain mean; else the centred estimate g_r = mean_C(m_c) + mean_{P_r}(x_{c,r}
 * − m_c), m_c a case's median over its present rounds, C the cases with any, P_r those with round r
 * (the round's shift on the cases it has, over the cases' common level: unbiased when holes do not
 * depend on the values, where dropping the round loses it and filling with m_c pulls it toward 0);
 * undefined for a round no case has.
 */
export const centredMeans = (
  cases: readonly (readonly (number | undefined)[])[],
): (number | undefined)[] => {
  const rows = cases.flatMap((xs) => {
    const have = xs.filter((x) => defined(x));
    return have.length === 0 ? [] : [{ xs, centre: median(have) }];
  });
  const level = rows.length === 0 ? 0 : mean(rows.map(({ centre }) => centre));
  const length = Math.max(0, ...rows.map(({ xs }) => xs.length));
  return Array.from({ length }, (_, round) => {
    const have = rows.flatMap(({ xs, centre }) => {
      const x = xs[round];
      return x === undefined ? [] : [{ x, centre }];
    });
    if (have.length === rows.length) return mean(have.map(({ x }) => x));
    return have.length === 0 ? undefined : level + mean(have.map(({ x, centre }) => x - centre));
  });
};

/**
 * The geomean of several cases' comparisons; per round centred over the cases that have it
 * (`centredMeans`).
 */
export const geomeanOf = (cases: readonly Paired[]): Paired => {
  const ratio = geomean(cases.map((each) => each.ratio));
  const byRound = centredMeans(
    cases.map((each) =>
      each.byRound.map((value) => (value === undefined ? value : Math.log(value))),
    ),
  ).map((value) => (value === undefined ? value : Math.exp(value)));
  const ratios = byRound.filter((value) => value !== undefined);
  return {
    ratio,
    byRound,
    half: halfWidth(ratios.map((x) => Math.log(x))),
    mwu: Number.NaN,
    rounds: ratios.length,
    side: onSide(ratio, ratios),
  };
};

/** The decision rule: past `floor`, outside `band`, K of R ≥ 6 paired rounds on its side. */
export const isReal = (compared: Paired, band: number, floor: number): boolean =>
  compared.rounds >= MIN_ROUNDS
  && Math.abs(compared.ratio - 1) >= floor
  && Math.abs(compared.ratio - 1) > band
  && compared.side >= kOf(compared.rounds);

/**
 * mulberry32 (hosts/common.ts `random`) as floats in (0, 1): the same sequence for a seed,
 * everywhere.
 */
export const uniform = (seed: number): (() => number) => {
  // oxlint-disable-next-line unicorn/prefer-math-trunc -- int32 wrap
  let state = seed | 0;
  return (): number => {
    // oxlint-disable-next-line unicorn/prefer-math-trunc unicorn/number-literal-case -- int32 wrap
    state = (state + 0x6d_2b_79_f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) + 0.5) / 4_294_967_296;
  };
};

/** `items` in a Fisher–Yates order drawn from `random` (the runner's per-round column order). */
export const shuffled = <T>(items: readonly T[], random: () => number): T[] => {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
};

/**
 * The chance that `isReal` marks a true change `effect` (a fraction) in `rounds` paired rounds
 * whose log ratios are normal with SD `sigma` (the A/A per-round σ), its band from an independent
 * A/A twin of the same σ. Monte Carlo, seeded (the same answer every call). The point estimate is
 * modelled as the mean log ratio, not the pooled median. On the 288 case σs (SDs) of two 18-round
 * A/A runs (K = 14) it gives 34 / 79 / 96% for 3 / 5 / 10% shifts, against the 39 / 84 / 98% those
 * shifts injected into their twins gave, and 6.0 / 15.2 of 16 geomeans at 1 / 2% (injected: 10 /
 * 15): a slight underestimate. plan.ts sizes its rounds with it (`roundsFor`): a normal-model
 * t/MWU count planned a cloud record's case 5% at 12 rounds, where this reaches 80% from 20.
 */
export const rulePower = (
  sigma: number,
  effect: number,
  rounds: number,
  floor: number,
  sims = 1000,
): number => {
  const random = uniform(24_301);
  const normal = (): number =>
    Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random());
  const mu = Math.log1p(effect);
  const k = kOf(rounds);
  let hits = 0;
  for (let sim = 0; sim < sims; sim++) {
    let sum = 0;
    let above = 0;
    let aa = 0;
    for (let round = 0; round < rounds; round++) {
      const x = mu + sigma * normal();
      sum += x;
      if (x > 0) above++;
      aa += sigma * normal();
    }
    // On the estimate's side, as `paired` counts
    const side = sum >= 0 ? above : rounds - above;
    const change = Math.abs(Math.expm1(sum / rounds));
    if (
      rounds >= MIN_ROUNDS
      && change >= floor
      && change > Math.abs(Math.expm1(aa / rounds))
      && side >= k
    )
      hits++;
  }
  return hits / sims;
};

/**
 * The smallest change (a fraction, to 0.05 points) `isReal` catches with `power` in `rounds` paired
 * rounds of A/A per-round σ `sigma` (`rulePower`); undefined below MIN_ROUNDS or past `max`. Above
 * `floor` always: at the floor `*` marks a change about half the time at most.
 */
export const detectable = (
  sigma: number,
  rounds: number,
  floor: number,
  power = 0.8,
  max = 2,
): number | undefined => {
  if (rounds < MIN_ROUNDS || rulePower(sigma, max, rounds, floor) < power) return undefined;
  let low = floor;
  let high = max;
  while (high - low > 0.0005) {
    const mid = (low + high) / 2;
    if (rulePower(sigma, mid, rounds, floor) >= power) high = mid;
    else low = mid;
  }
  return high;
};

/** A run's A/A noise, from its twin's comparisons to the base over timed cases (`noiseOf`). */
export interface Noise {
  /** SD over rounds of the per-round geomean's log (`geomeanOf`), and its rounds. */
  geo: number;
  geoRounds: number;
  /**
   * Median and p75 over cases (of 2 paired rounds or more) of the robust σ of their per-round log
   * ratios (`robustSd`); the median case's rounds (rounded down, so a round count). A case's SD
   * reads its one or two slowed processes, which the sign test and the pooled median resist: with
   * shifts injected into recorded A/A twins (2026-11-27/28), the change `*` caught 80% of the time
   * per case was 9.0% in Claude Code cloud sessions, 7.5% in chat sessions, 6.0% in Codex tasks
   * and 4.0% on this desktop, where `rulePower` over the cases, each at its own SD, put it at 14.5,
   * 12.0, 9.5 and 4.5%, and each at its robust σ at 8.5, 6.5, 5.5 and 4.0% (about 0.5 points
   * optimistic in the cloud, 1 under the per-round min). A cloud record's line (`detectable` at
   * the median case's robust σ) lay −2.1 to +1.0 points from what injection into that record
   * measured (0.6 on average). On geomeans an SD was as accurate (within about 0.25–0.75 points),
   * so `geo` stays one.
   */
  caseMed: number;
  caseP75: number;
  caseRounds: number;
}

export const noiseOf = (pairs: readonly Paired[]): Noise | undefined => {
  const logs = (compared: Paired): number[] =>
    compared.byRound.filter((value) => defined(value)).map((value) => Math.log(value));
  const sigmas = pairs
    .map((compared) => logs(compared))
    .filter((values) => values.length > 1)
    .map((values) => robustSd(values));
  if (sigmas.length === 0) return undefined;
  const geo = logs(geomeanOf(pairs));
  return {
    geo: sd(geo),
    geoRounds: geo.length,
    caseMed: median(sigmas),
    caseP75: quantile(sigmas, 0.75),
    caseRounds: Math.floor(median(pairs.map((compared) => compared.rounds))),
  };
};

/**
 * The smallest gap between process modes `bimodal` flags (was 15%): an 18-round A/A run's one
 * false positive was chrome batch4's 7.7% per-process split.
 */
export const BIMODAL_GAP = 0.05;

/**
 * Two process modes (JSC's per-process bimodality; V8's too): the per-round medians, sorted, split
 * at their largest gap into two groups of ≥ 2 rounds each, the gap ≥ BIMODAL_GAP and ≥ 4× the
 * median within-process SD of log samples 2… (V8's first sample runs in a lower tier, up to ~1.7×
 * slower: it would hide real splits). Returns "×<gap> (<low>/<high> rounds)".
 */
export const bimodal = (rounds: Rounds): string | undefined => {
  const present = rounds.filter(
    (samples) => samples !== null && samples !== undefined && samples.length > 2,
  ) as (readonly number[])[];
  if (present.length < 4) return undefined;
  const logs = present.map((samples) => Math.log(median(samples))).toSorted((a, b) => a - b);
  // Splits after index 1 … n − 3 leave ≥ 2 rounds on each side
  let at = 1;
  for (let i = 2; i <= logs.length - 3; i++)
    if (logs[i + 1] - logs[i] > logs[at + 1] - logs[at]) at = i;
  const gap = logs[at + 1] - logs[at];
  const within = median(present.map((samples) => sd(samples.slice(1).map((x) => Math.log(x)))));
  const low = at + 1;
  if (gap < Math.log1p(BIMODAL_GAP) || gap < 4 * within) return undefined;
  return `×${Math.exp(gap).toFixed(2)} (${low}/${logs.length - low} rounds)`;
};
