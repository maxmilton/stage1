// Sampling helpers bundled into suites.

// Rules off rather than edits (bundled into every suite: a change moves every bundle)
// oxlint-disable id-length unicorn/prefer-math-trunc unicorn/number-literal-case
// oxlint-disable unicorn/consistent-existence-index-check oxclippy/similar-names

import { bench } from "./globals.ts";

/** Defined by run.ts: SMOKE=1 shrinks repeat counts and populations 20x and takes 1+2 samples. */
declare const BENCH_SMOKE: boolean;
export const SMOKE = BENCH_SMOKE;

export const WARMUP = SMOKE ? 1 : 3;
export const SAMPLES = SMOKE ? 2 : 7;

const ENGINES = ["bun", "node", "chromium"] as const;
/** Which of a per-engine size applies: the host names its engine before it imports the bundle. */
const ENGINE = ENGINES.indexOf(bench.benchEngine);
if (ENGINE < 0) throw new Error(`benchEngine ${bench.benchEngine}: the host must set it`);

type PerEngine = readonly [bun: number, node: number, chromium: number];

/** This engine's value of `values`. */
export const pick = (values: PerEngine): number => values[ENGINE];

/**
 * A repeat count or population: `count`, or per engine `[bun, node, chromium]` (one count cannot
 * give 5–50 ms samples on all three); a 20th of it in smoke runs.
 */
export const n = (count: number | PerEngine): number => {
  const value = typeof count === "number" ? count : pick(count);
  return SMOKE ? Math.max(1, Math.round(value / 20)) : value;
};

export const collect = (): void => {
  bench.gc();
  bench.gc();
};

// oxlint-disable-next-line no-empty-function
export const noop = (): void => {};

/**
 * Runs `run(sample)` WARMUP + SAMPLES times, each after `setup` and a full collection, `teardown`
 * after each; returns the measured samples' ms: what `run` returned, the ms it timed itself.
 */
export const measureParts = (
  run: (sample: number) => number,
  setup: () => void = noop,
  teardown: () => void = noop,
): number[] => {
  const samples: number[] = [];
  for (let sample = 0; sample < WARMUP + SAMPLES; sample++) {
    setup();
    collect();
    const ms = run(sample);
    teardown();
    if (sample >= WARMUP) samples.push(ms);
  }
  return samples;
};

/**
 * measureParts timing all of `run(sample)`. `sample` counts from 0, so values written can keep
 * growing across samples (no write is a no-op unless meant to be).
 */
export const measure = (
  run: (sample: number) => void,
  setup?: () => void,
  teardown?: () => void,
): number[] =>
  measureParts(
    (sample) => {
      const start = performance.now();
      run(sample);
      return performance.now() - start;
    },
    setup,
    teardown,
  );

/** mulberry32: uint32s, the same sequence for every subject and engine. */
export const random = (seed: number): (() => number) => {
  let state = seed;
  return (): number => {
    // oxlint-disable no-bitwise
    state = (state + 0x6d_2b_79_f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
    // oxlint-enable no-bitwise
  };
};
