// The run record (records/<suite>/<name>.json, schema 1): a superset of the older harnesses'
// record, so their scripts read new runs, and report.ts and plan.ts read old ones (every field
// marked "new" is optional when reading).

import type { EngineCheck } from "./engines.ts";
import type { Idle, RoundLoad } from "./lock.ts";
import type { MachineState, Preflight } from "./machine.ts";
import type { TreeStats } from "./tree.ts";

export type Mode = "smoke" | "screen" | "confirm";
/** Older versions' records only: a yield treatment (dropped controls). */
export type RecordedTreatment = "off" | "idle" | "reserve";
/**
 * "cap": the rounds reached the cap with an engine/group pair still short of clean rounds (run.ts
 * `nextStep`). "weight": --weight did not take effect. "yield": older versions' records only (a
 * yield control did not take effect).
 */
export type Stop = "rounds" | "budget" | "busy" | "interrupted" | "cap" | "weight" | "yield";
/**
 * Burst redos: "gate" (after the gate's wait for quiet; every timed run), "now" (at once: older
 * records, where `true` means it), "off" (smoke; older records' `false`, and older timed runs'
 * --no-redo, an option since removed).
 */
export type RedoMode = "off" | "now" | "gate";

/** One (engine, case, column): the ops each sample times and the samples per round. */
export interface ResultCell {
  ops: number;
  rounds: number[][];
  /** Round -> the original samples replaced by a successful redo of the cell. */
  replaced?: Record<string, number[]>;
}

/** One case's result cells; the serialized `suite` key names its group. */
interface CaseResult {
  suite: string;
  /** Null for an unsupported case in a column. */
  columns: Record<string, ResultCell | null>;
}

/** One host process or page. */
export interface ProcRecord {
  round: number;
  engine: string;
  column: string;
  group: string;
  ms: number;
  /** Process engines: Bun's resourceUsage() and the host's own nice/policy at exit. */
  cpuMs?: number;
  ctxInvol?: number;
  maxRssMB?: number;
  nice?: number;
  policy?: number;
  /** Cores busy outside the run over the process's life (CPU counters read at its start and end). */
  busy?: number;
  /** The steal in `busy` (a VM's host ran others on the run's CPUs), cores. */
  steal?: number;
  /**
   * Firefox and WebKit pages: the engine's threads ("nice/policy×n") once the page loaded, and
   * those on SCHED_IDLE or at nice > 0 (lock.ts taskSched).
   */
  sched?: string;
  schedBad?: string[];
  /** Firefox pages: gc() calls whose majorGCCount did not rise. */
  gcMissed?: number;
  /**
   * At its exit (a page: its content process before it closed; machine.ts hostCovariates): the CPU
   * it last ran on, its main thread's run time and run-queue wait (ms), its anonymous memory and
   * the huge pages in it (kB).
   */
  cpu?: number;
  runMs?: number;
  waitMs?: number;
  anonKB?: number;
  hugeKB?: number;
  /** The CPU count its engine saw (availableParallelism, navigator.hardwareConcurrency). */
  cpus?: number;
  /** --perf, bun and node hosts: the effective clock, GHz (perf stat cycles / task-clock). */
  ghz?: number;
  /** The first process after a gate: that wait's seconds (2 decimals). */
  afterGateS?: number;
  /**
   * This process belongs to its cell's redo after an unclean pass (older records: a loud one);
   * its samples are the round's unless it is `replaced` too (a redo with a failed process: the
   * first pass counts).
   */
  redo?: true;
  /**
   * Out of every statistic: a redo replaced it (its samples are in the result cells' `replaced`),
   * or it is a redo's that did not count.
   */
  replaced?: true;
  error?: string;
}

export interface RoundMeta extends RoundLoad {
  round: number;
  start: string;
  ms: number;
  /** Seconds spent waiting for an idle machine before the round. */
  waitedS: number;
  /** Before the round: cores busy outside this run, benchmark-like processes. */
  before: Pick<Idle, "busyOthers" | "foreign">;
  /** The run's processes at the round's end: "comm nice/policy×n". */
  sched: string;
  schedIdle: number;
  /** The run's processes outside its cgroup scope (0 expected). */
  outsideScope: number;
  /** The process (or page) the most load from others hit: "engine column group", cores. */
  peak?: { proc: string; busy: number };
  /** A load burst: the peak process ran with more than the run's `busyMax` cores busy outside it. */
  burst?: boolean;
  /** Cells run again after an unclean pass (older records: loud). */
  redos?: number;
  /**
   * Gate waits for quiet after unclean passes (older records: loud ones): how many, their seconds
   * in all, the longest (s).
   */
  gates?: number;
  gateS?: number;
  gateMaxS?: number;
  /** A gate ran out of the budget's time: the rest of the round ran without gates or redos. */
  rushed?: true;
  /** The machine at the round's end: frequency policies, the user slices, memory. */
  machine?: MachineState;
  /** Older versions' records: the yield treatment; in a block run its block, and the warm-up. */
  treatment?: RecordedTreatment;
  block?: number;
  warmup?: boolean;
  /** --perf: package energy over the round, J (perf power/energy-pkg/). */
  energyJ?: number;
}

export interface Git {
  dir: string;
  sha?: string;
  /** Changed or untracked paths, and a hash of `git diff HEAD` (tracked changes). */
  dirty?: number;
  diff?: string;
}

export interface RunRecord {
  // new
  schema?: 1;
  selectedCases?: string[];
  target?: { kind: "case" | "geo"; effect: number; p75: boolean };
  heapCases?: readonly string[];
  excludeFromAggregate?: readonly string[];
  columnSources?: Record<string, { variant: string; root: string; git: Git }>;
  suite?: string;
  name?: string;
  mode?: Mode;
  /**
   * Why the rounds ended. "interrupted" until the run finishes, so a crashed or killed run's last
   * per-round write says so.
   */
  stop?: Stop;
  budgetS?: number;
  /** The stage1 tree every src/ import resolved to. */
  root?: string;
  git?: { root: Git; tool: Git };
  /** env.ts codeHash of tool/ and of suites/<suite>/ (git provenance misses untracked files). */
  code?: { tool: string; suite: string };
  /** Tool versions: bun, node, playwright, terser, swc. */
  tools?: Record<string, string>;
  checks?: Record<string, EngineCheck>;
  env?: Record<string, unknown>;
  envEnd?: Record<string, unknown>;
  idleStart?: Idle;
  /** label -> case: create/get/set beside every geomean. */
  picks?: [label: string, caseName: string][];
  /** Smoke runs: the estimated full-size s per round, engine -> column (upper bound). */
  estimates?: Record<string, Record<string, number>>;
  procs?: ProcRecord[];
  roundsMeta?: RoundMeta[];
  /** Host processes that reported SCHED_IDLE at exit (0 expected). */
  hostsIdle?: number;
  /** Old records only: bun/node ran under their own names, with no scheduling reset. */
  plainNames?: boolean;
  /** The seed of the per-round column shuffle: `--seed=<seed>` repeats the order. */
  seed?: number;
  /** The hosts' whole environment and their cwd (config.ts HOST_ENV, HOST_CWD). */
  hostEnv?: Record<string, string>;
  hostCwd?: string;
  /** The prelude every bundle imported first (relative to the tool's home, bench/), null when none. */
  prelude?: string | null;
  /** The orchestrator's nice/policy before -> after its reset at start (lock.ts resetSched). */
  schedStart?: string;
  /** Preflight lines (machine.ts preflight), warnings first. */
  preflight?: Preflight[];
  /** Older versions' records: yield settings a killed run left, cleared at the start. */
  cleared?: string[];
  /**
   * A killed command's leftovers, stopped at this run's start: the scopes it left in the bench
   * slice (tree accounting: its processes, by the lock's marker; lock.ts `stopLeftovers`).
   */
  stopped?: string[];
  /** Burst redos (`RedoMode`; older records: true or false). */
  redo?: RedoMode | boolean;
  /**
   * The loud threshold, cores busy outside the run (config.ts `busyMaxFor`): a process over it
   * flags its round's burst, a round's mean over it marks the round `contended`, and the idle check
   * at the start waits for at most this. Records from before the clean threshold's gate also gated
   * and redid cells only over it, and their quiet checks before rounds waited for windows at most
   * this. Records without it: BUSY_MAX.
   */
  busyMax?: number;
  /**
   * The clean threshold (config.ts `cleanMaxFor`): a counted process over it leaves its cell out of
   * every statistic (report.ts `masked`), and in timed runs gates and redoes its cell; the quiet
   * checks before rounds and the gate wait for windows at most this. Records without it: `busyMax`.
   */
  cleanMax?: number;
  /**
   * Where the online CPUs were read when /sys/devices/system/cpu/online was unreadable or empty
   * (machine.ts `onlineOf`: "/proc/stat", "Cpus_allowed_list" or "availableParallelism()");
   * absent: there.
   */
  cpusFrom?: string;
  /** The quiet checks' and the gate's window, ms (lock.ts MIN_WINDOW_MS; lock.ts QUIET_WINDOWS). */
  gateWindowMs?: number;
  /**
   * A timed run that a gate stopped ("busy"): the seconds its gates had waited since its last clean
   * timed cell, that gate's included (run.ts `gateTally`: config.ts IDLE_WAIT_S in all stops a
   * run). A round the stop cut is not in `roundsMeta`, its gates neither. Older records: none (one
   * gate alone waited at most IDLE_WAIT_S).
   */
  gatesSinceCleanS?: number;
  /** --weight: the bench slice's CPUWeight while the run held the lock. */
  weight?: string;
  /**
   * How the run told its own CPU from others' (config.ts BENCH_ACCOUNTING; older records: none,
   * "systemd"): its systemd scope's cgroup, or its process tree (tree.ts).
   */
  accounting?: "systemd" | "tree";
  /** Tree accounting: its tree reads (tree.ts `treeStats`), written at the end. */
  treeReads?: TreeStats;
  /**
   * Older versions' records: the yield controls (--yield's kind or --blocks' arms), the plan, the
   * settings each treatment made, and the problems applying them.
   */
  yield?: {
    arms: RecordedTreatment[];
    blockRounds?: number;
    blockSeed?: number;
    plan?: { manager: string; slices: Record<string, string[]> };
    settings: Partial<
      Record<RecordedTreatment, { slice: string; property: string; value: string }[]>
    >;
    problems: string[];
  };
  /** --perf: what it measured, or why not ("unavailable: …"). */
  perf?: { hosts: string; energy: string };
  geomeans?: Record<string, Record<string, { rounds: number }>>;
  // as the older harnesses' records
  date: string;
  seconds: number;
  smoke: boolean;
  rounds: number;
  roundsPlanned: number;
  cases: string;
  minify: string;
  columns: string[];
  metas?: Record<string, unknown>;
  engines: string[];
  versions: Record<string, string>;
  gate: string;
  bundles: Record<string, { bytes: number; brotli?: number; sha: string }>;
  /** engine -> column -> group -> ms of process or page time, summed over rounds. */
  wall: Record<string, Record<string, Record<string, number>>>;
  /** Engine -> case -> result; the historical `suite` field names the group. */
  results: Record<string, Record<string, CaseResult>>;
  summary?: Record<string, Record<string, Record<string, unknown>>>;
  errors: string[];
}

/** Older records identify heap samples by convention. New records declare all heap cases. */
export const isHeap = (run: RunRecord, name: string): boolean =>
  run.heapCases?.includes(name) ?? name.startsWith("mem");

export const inAggregate = (run: RunRecord, name: string): boolean =>
  !isHeap(run, name) && !run.excludeFromAggregate?.includes(name);

/** Cases selected for this comparison, including missing rows but excluding declared n/a rows. */
export const aggregateCases = (
  run: RunRecord,
  engine: string,
  base: string,
  column: string,
): string[] => {
  const rows = run.results[engine] ?? {};
  return (run.selectedCases ?? Object.keys(rows)).filter(
    (name) =>
      inAggregate(run, name)
      && rows[name]?.columns[base] !== null
      && rows[name]?.columns[column] !== null,
  );
};
