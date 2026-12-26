// What every shape shares: the stopwatch as the page and the tests see it, and the rules of its
// laps. No signals here.

export interface Lap {
  /** Its number, from 1. */
  readonly id: number;
  /** The lap's own time, in milliseconds. */
  readonly ms: number;
}

/**
 * A stopwatch: its reads are functions, so a reader follows it whatever API the module behind it
 * is written in (in an effect or a computed, a read subscribes it: every shape's read ends in
 * stage1's `get`). Lap records only while it runs; reset stops it and clears the time and laps.
 */
export interface Stopwatch {
  readonly running: () => boolean;
  /** In milliseconds. */
  readonly elapsed: () => number;
  readonly laps: () => readonly Lap[];
  /** The shortest lap's time, if there is a lap. */
  readonly best: () => number | undefined;
  readonly toggle: () => void;
  readonly lap: () => void;
  readonly reset: () => void;
}

/** Calls `add` with the time since its last call, again and again, until the returned stop. */
export type Ticker = (add: (ms: number) => void) => () => void;

/** `laps` and one more, ended at `elapsed`. */
export const addLap = (laps: readonly Lap[], elapsed: number): readonly Lap[] => {
  let start = 0;
  for (const { ms } of laps) start += ms;
  return [...laps, { id: laps.length + 1, ms: elapsed - start }];
};

export const shortest = (laps: readonly Lap[]): number | undefined => {
  let best: number | undefined;
  for (const { ms } of laps) if (best === undefined || ms < best) best = ms;
  return best;
};
