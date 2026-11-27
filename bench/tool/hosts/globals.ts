// What a bench bundle and its host share: rows carry an op count and every sample.

/**
 * One case's result: the operations each sample times and every measured sample (ms), or null when
 * the subject cannot run the case. `mem_*` rows hold bytes per object instead (ops 1).
 */
export type Row = [name: string, ops: number, samples: number[] | null];

export interface BenchGlobals {
  /** Set by the host before it loads the bundle: which per-engine sizes apply (common.ts `n`). */
  benchEngine: "bun" | "node" | "chromium";
  /** A full, synchronous collection. */
  gc: () => void;
  /** Used heap bytes. */
  benchHeap: () => number;
  /** Set by the host; a bundle calls it once with its rows, or the error that stopped it. */
  benchReport: (rows: Row[], error?: string) => void;
  /** Pages: where the page's `benchReport` leaves its arguments. */
  benchResult?: Row[];
  benchError?: string;
  /** Firefox pages: gc() calls that collected nothing (hosts/browsers.ts pageHead). */
  benchGcMissed?: number;
  /** Set by the entry before its suite runs: the host's load time ends there. */
  benchLoaded?: number;
  /** Keeps results observable, so no engine drops the work. */
  benchSink?: unknown;
}

export const bench = globalThis as unknown as BenchGlobals;
