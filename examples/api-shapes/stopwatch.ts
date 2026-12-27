// Every adapter implements the same Stopwatch interface. Both the page and the tests can
// therefore start a watch or read its elapsed time without knowing how it stores that time.

export interface Lap {
  /** Its number, from 1. */
  readonly id: number;
  /** The lap's own time, in milliseconds. */
  readonly ms: number;
}

/**
 * Read-only functions let page effects follow each stopwatch regardless of its adapter. Each
 * adapter ultimately reads Stage1 state, so a changed value reruns the effect that displays it. A
 * lap is recorded only while the stopwatch runs. Reset stops it and clears its time and laps.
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
