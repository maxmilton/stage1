// The runner (the suite-specific parts live in suites/<name>/suite.ts): it runs only under the lock
// (bench.ts re-executes itself there). Steps: a timed run whose records' measured walls fit no 6
// rounds is refused → a killed command's leftovers stopped, --weight set → idle check →
// bundles (one per column and group, the suite's prelude first; Bun, then the second pass) → engine
// checks (checks.ts version gate, cached per engine, version and flags hash; page engines' timed
// browsers and their Smi-safe gate, Firefox and WebKit engines' gate pages) → rounds. A round runs
// every engine and every group, the columns in a seeded shuffle per round, engine and group, each
// (column, group) in a fresh process or page, every process in the fixed environment config.ts
// HOST_ENV. Before each round: whether to go on (`nextStep`: --rounds, then, in timed runs, more
// until every (engine, group) group cell has --rounds clean ones, to stats.ts `capOf`; elapsed + 1.15 ×
// the slowest round so far, with its quiet check and record write, plus the rounds' mean time in
// quiet waits, gates and redos must fit (`roundLength`; a gate the budget capped left out), and a
// timed run goes on only when every round up to the next count worth stopping at fits, so it stops
// where `*` peaks, stats.ts `isGood`; a timed run that cannot fit 6 rounds stops with an error
// naming smaller engine sets) and a quiet check (lock.ts `waitQuiet`: no benchmark-like process,
// then QUIET_WINDOWS 100-ms windows in a row at most the run's cleanMax cores busy outside it, on
// the CPUs it may use: config.ts `cleanMaxFor`, half of `busyMaxFor`; screen/confirm wait, at most
// IDLE_WAIT_S ("busy") and what the budget leaves the later rounds up to that count and the next
// one's margin ("budget", `reserveOf`); smoke records it). During a round, per-second load sampling
// and per-process CPU counter reads (the load from others each process ran under, and the steal in
// it; a Firefox or WebKit page's threads, once it loads). In timed runs, after a pass of a group cell
// whose process saw more than cleanMax (unclean), the gate waits for quiet the same way (no scan),
// capped by IDLE_WAIT_S and by what the budget leaves after the round's planned rest and the
// reserve, before anything else of the round runs (`afterPass`; after its last group cell only before a
// redo); then an unclean timed group cell runs again once (the redo), every column in the same order, if
// it fits that budget, its samples counted once it settles (`settleRedo`), and gated again when
// unclean. A gate the budget capped that runs out leaves the rest of the round to run without
// gates or redos (its planned rest is reserved; a group cell that would start RUSH_GRACE_S past the
// budget cuts the round, `groupCellMode`), its seconds out of the later rounds' mean (`afterRound`); the
// gates since the last clean timed group cell wait IDLE_WAIT_S in all (`gateTally`: each one at most
// what is left of it), and one that runs out there stops the run ("busy"). Only load readings, the
// budget and completion decide; gate and redo time is out of the walls. A timed group cell is clean when
// each counted process saw at most cleanMax, else left out of every statistic (report.ts
// `masked`); more than half of the last BUSY_CELLS timed group cells left out stop the run ("busy",
// `busyWindow`). A round a stop cuts (the gates at IDLE_WAIT_S or the busy stop before its last
// group cell, a round without gates past the budget, a signal) is not counted: its samples leave the
// record (`truncateRounds`). Such a stop, or one before a round, that leaves a timed run under 6
// rounds is an error (`shortStopText`), and so is a judged engine of a run of 6 or more that ends with
// too few clean rounds for `*` (report.ts `noStarText`). After a round: its peak process and burst
// flag, gates and redos, the run's processes' scheduling, the renderers' flag dumps, the machine's
// state (machine.ts), and the record (.json, .txt) rewritten, so a stopped run keeps its finished
// rounds. Each process records covariates (machine.ts hostCovariates: last CPU, run-queue wait,
// huge pages, its CPU count; the first after a gate its wait; with --perf its clock, and each round
// the package energy). A browser that exits or disconnects drops its engine. A SIGTERM or SIGINT stops
// the run at once: nothing starts after it, the round it cut is not counted, and --weight is reset.
// Problems of information engines are reported, but only the run's own and judged engines' set the exit
// code.

// A run script: steps run one at a time so they never compete for the CPU; its maps are filled
// before they are read
// oxlint-disable no-await-in-loop no-console node/no-sync typescript/no-non-null-assertion no-continue
// oxlint-disable oxclippy/similar-names no-multi-assign

import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import type { Page } from "@playwright/test";
import { brotli, bunBundle, minifierVersions, type Minify, secondPass, sha } from "./bundle.ts";
import { playwrightVersion, verify } from "./checks.ts";
import {
  ACCOUNTING,
  BENCH_SLICE,
  BUSY_CELLS,
  busyMaxFor,
  BY_TREE,
  cleanMaxFor,
  HOST_CWD,
  HOST_ENV,
  IDLE_WAIT_S,
  INFRA,
  QUIET_MIN_S,
  RECORDS,
  RUSH_GRACE_S,
  SCRATCH,
  TOOL,
  TREE,
} from "./config.ts";
import {
  type Engine,
  type EngineCheck,
  ENGINES,
  hostArgv,
  launchTimed,
  NO_THREADS,
  pageFamily,
  recheckFlags,
  type TimedBrowser,
} from "./engines.ts";
import { codeHash, columnProvenance, env, envEnd, git } from "./env.ts";
import { closePage, goneWithin, stopPageServer, sweep } from "./hosts/browsers.ts";
import { launchText } from "./hosts/chromium.ts";
import type { BenchGlobals, Row } from "./hosts/globals.ts";
import {
  busiest,
  contentTicks,
  describeIdle,
  type Idle,
  idleCheck,
  killTree,
  loadSince,
  mark,
  MIN_WINDOW_MS,
  peakOf,
  type Quiet,
  QUIET_WINDOWS,
  Sampler,
  SCHED_IDLE,
  schedOf,
  setSliceWeight,
  sliceWeight,
  stopLeftovers,
  waitQuiet,
  watchCpus,
  weightOf,
} from "./lock.ts";
import {
  allowedCpus,
  freqState,
  hostCovariates,
  machineState,
  memAvailPct,
  memPsi10,
  ONLINE,
  onlineCpus,
  perfGhz,
  perfValues,
  preflight,
  presentSlices,
  type ProcText,
  procText,
  readPolicies,
  readTimers,
} from "./machine.ts";
import {
  estimate,
  parseTarget,
  type PlanInput,
  smokeEstimate,
  subsetLines,
  suiteRecords,
} from "./plan.ts";
import type { Mode, ProcRecord, ResultCell, RoundMeta, RunRecord, Stop } from "./record.ts";
import { analyse, cleanMaxOf, isOver, noStarText, pageText, render } from "./report.ts";
import { capOf, isGood, MIN_ROUNDS, nextGood, shuffled, uniform } from "./stats.ts";
import {
  type ColumnSources,
  entryOf,
  type LoadedVariant,
  rowProblem,
  type Suite,
  variantOf,
} from "./suite.ts";
import { treeStats } from "./tree.ts";

export interface RunOptions {
  suite: Suite;
  columns: string[];
  engines: string[];
  cases: string;
  rounds: number;
  budgetS: number;
  mode: Mode;
  minify: Minify;
  timeoutS: number;
  name: string;
  keep: boolean;
  root: string;
  /** The orchestrator's scheduling reset at start (lock.ts resetSched), "before -> after". */
  schedStart: string;
  sources: ColumnSources;
  target?: RunRecord["target"];
  selected: Record<string, string[]>;
  /** The column shuffle's seed. */
  seed: number;
  /** Whether bundles start with the suite's prelude (false: --no-prelude). */
  prelude: boolean;
  /** --weight: CPUWeight of the bench's slice while the run holds the lock. */
  weight?: string;
  /** --pin: the scope's AllowedCPUs (lock.ts underLock), for the preflight. */
  pin?: string;
  /** --perf: each bun/node host's clock and the package energy per round. */
  perf: boolean;
  /** --capped: the run declares a frequency cap or boost off. */
  capped: boolean;
}

const TIMED_OUT = "timed out";

/**
 * The runner's column orders: each call a seeded shuffle, drawn from one generator in run
 * order (round, engine, group), so a record's `seed` repeats its run's orders. A rotation kept
 * every column behind the same neighbour.
 */
export const columnOrder = (seed: number, columns: readonly string[]): (() => string[]) => {
  const random = uniform(seed);
  return () => shuffled(columns, random);
};

interface HostResult {
  rows: Row[];
  error?: string;
  diag: Partial<ProcRecord>;
}

/** Kills the host process now running (when the run is interrupted). */
let killCurrent: (() => void) | undefined;

/**
 * One bundle in a fresh bun or node host (fixed environment and cwd); its rows, error and
 * diagnostics (with the covariates the host reports at exit, and with `perfOut`, where `perf stat`
 * wrote the host's cycles and task-clock, its clock). A timeout SIGKILLs the host; under `perf
 * stat` perf and the host it forked (a SIGKILL to perf alone would leave the host running).
 */
export const runProcess = async (
  argv: string[],
  timeoutS: number,
  perfOut?: string,
): Promise<HostResult> => {
  const child = Bun.spawn(argv, {
    stdout: "pipe",
    stderr: "pipe",
    env: HOST_ENV,
    cwd: HOST_CWD,
    ...(perfOut === undefined && { timeout: timeoutS * 1000, killSignal: "SIGKILL" as const }),
  });
  const kill = (): void => {
    if (perfOut === undefined) child.kill("SIGKILL");
    else killTree(child.pid);
  };
  const timer = perfOut === undefined ? undefined : setTimeout(kill, timeoutS * 1000);
  killCurrent = kill;
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  clearTimeout(timer);
  killCurrent = undefined;
  const usage = child.resourceUsage();
  let ghz: number | undefined;
  if (perfOut !== undefined) {
    try {
      ghz = perfGhz(readFileSync(perfOut, "utf8"));
    } catch {
      ghz = undefined;
    }
    rmSync(perfOut, { force: true });
  }
  const diag: Partial<ProcRecord> = {
    ...(usage && {
      cpuMs: Math.round(Number(usage.cpuTime.total) / 1000),
      ctxInvol: usage.contextSwitches.involuntary,
      maxRssMB: Math.round(usage.maxRSS / 1_048_576),
    }),
    ...(ghz !== undefined && { ghz }),
  };
  if (child.signalCode !== null)
    return { rows: [], error: `${TIMED_OUT} or killed (${child.signalCode})`, diag };
  const error = stderr.trim() || (code === 0 ? undefined : `exit ${code}`);
  if (code !== 0) return { rows: [], ...(error !== undefined && { error }), diag };
  let parsed: {
    rows: Row[];
    self?: { nice: number; policy: number };
    proc?: ProcText;
    cpus?: number;
  };
  try {
    parsed = JSON.parse(stdout) as typeof parsed;
  } catch {
    // A host that printed anything but its report: an error of this process, not a crash of the run
    return { rows: [], error: `unreadable host output: ${(error ?? stdout).slice(0, 200)}`, diag };
  }
  return {
    rows: parsed.rows,
    ...(error !== undefined && { error }),
    diag: {
      ...diag,
      ...parsed.self,
      ...(parsed.proc !== undefined && hostCovariates(parsed.proc)),
      ...(parsed.cpus !== undefined && { cpus: parsed.cpus }),
    },
  };
};

/**
 * One bundle in a fresh page of the engine's timed browser. Firefox and WebKit: the engine's
 * threads are read once the page has loaded (its content process exists only while it runs), and
 * Firefox's gc() misses are counted. Before the page closes, the covariates of the content process
 * that used the most CPU while it ran, and the CPU count the page saw.
 */
const runPage = async (timed: TimedBrowser, js: string, timeoutS: number): Promise<HostResult> => {
  const diag: Partial<ProcRecord> = {};
  let page: Page | undefined;
  const ticks = contentTicks(timed.roots);
  try {
    page = await timed.open(js);
    const sched = timed.sched?.();
    if (sched !== undefined) {
      diag.sched = sched.summary;
      const bad = sched.summary === "" ? [NO_THREADS] : sched.bad;
      if (bad.length > 0) diag.schedBad = bad;
    }
    await page.waitForFunction(() => (globalThis as unknown as BenchGlobals).benchResult, null, {
      timeout: timeoutS * 1000,
      polling: 100,
    });
    const [rows, error, missed, cpus] = await page.evaluate(
      (): [Row[], string | undefined, number, number] => {
        const host = globalThis as unknown as BenchGlobals;
        return [
          host.benchResult ?? [],
          host.benchError,
          host.benchGcMissed ?? 0,
          navigator.hardwareConcurrency,
        ];
      },
    );
    if (missed > 0) diag.gcMissed = missed;
    diag.cpus = cpus;
    const pid = busiest(ticks, contentTicks(timed.roots));
    const text = pid === undefined ? undefined : procText(pid);
    if (text !== undefined) Object.assign(diag, hostCovariates(text));
    return { rows, ...(error !== undefined && { error }), diag };
  } catch (error) {
    return {
      rows: [],
      error: String(error).includes("Timeout") ? TIMED_OUT : String(error),
      diag,
    };
  } finally {
    if (page !== undefined) await closePage(page);
  }
};

/** Whether `engine` runs none of `group`'s cases: a heap group on an engine with no heap reading. */
export const engineNa = (
  engine: Engine,
  heapGroups: readonly string[] | undefined,
  group: string,
): boolean => !(engine.heap ?? true) && (heapGroups ?? []).includes(group);

/** Whether a timed run's verdicts on `engine` count (a judged engine, engines.ts). */
const isJudged = (engine: string): boolean => ENGINES[engine]?.role === "judged";

/**
 * run's exit code from the engine each problem belongs to (undefined: the run's own): 1 when any is
 * the run's or a judged engine's, 0 when every one is an information engine's (reported only).
 */
export const exitCode = (owners: readonly (string | undefined)[]): number =>
  owners.some((engine) => engine === undefined || ENGINES[engine]?.role !== "information") ? 1 : 0;

/**
 * Whether a process of a pass saw more than `cleanMax` cores busy outside the run (config.ts
 * `cleanMaxFor`): an unclean pass, the gate's cue.
 */
export const passUnclean = (ran: readonly ProcRecord[], cleanMax: number): boolean =>
  ran.some(({ busy }) => busy !== undefined && busy > cleanMax);

/**
 * Whether a (round, engine, group) group cell runs again after its pass (and the gate): a timed
 * group (a heap group cell is never left out: masking skips mem cases), a process of it saw more
 * than `cleanMax` cores busy outside the run, none failed, and it was no redo itself (once per
 * group cell).
 */
export const redoDue = (ran: readonly ProcRecord[], cleanMax: number, heap: boolean): boolean =>
  !heap
  && passUnclean(ran, cleanMax)
  && ran.every(({ error, redo }) => error === undefined && redo === undefined);

/**
 * How a group cell ended its round's flow: a stop (`cut`: the round is not counted), or the rest of
 * the round runs without gates or redos (`rush`: a gate the budget capped ran out).
 */
export type GroupCellEnd = { stop: Stop; cut: boolean } | { rush: true };

/** What `afterPass` runs: run's own steps, fakes in tests. */
export interface GroupCellSteps {
  /**
   * The gate after an unclean pass (or redo) `ran`: its log text, and when it ran out the cap that
   * ended it ("budget" when the budget's time was the shorter, else "busy": `gateTally`).
   */
  gate: (ran: readonly ProcRecord[]) => Promise<{ text: string; stop?: Stop }>;
  /** Whether a redo of the cell fits the budget now (`redoFits`). */
  fits: () => boolean;
  /** The redo, settled (`settleRedo`): its processes; undefined when a signal or a drop cut it. */
  redo: () => Promise<ProcRecord[] | undefined>;
  log: (text: string) => void;
}

/**
 * A gate that ran out (`stop`, its cap): the budget's cap leaves the rest of the round to run
 * without gates or redos (the round's planned rest is reserved; unclean group cells are left out),
 * after the `last` group cell nothing (its redo skipped); `gateTally`'s stops the run "busy",
 * cutting the round unless `last` (the unclean pass stands, left out).
 */
const ranOut = (
  text: string,
  stop: Stop,
  { last, where }: { last: boolean; where: string },
  log: (text: string) => void,
): GroupCellEnd | undefined => {
  if (stop === "budget") {
    log(
      `${where}: ${text}: ${last ? "its redo skipped" : "the rest of the round runs without gates or redos"}`,
    );
    return last ? undefined : { rush: true };
  }
  log(`${where}: ${text}${last ? ": the round counts, its redo skipped" : ""}`);
  return { stop, cut: !last };
};

/**
 * A timed group cell after its pass `ran` (`due`: `redoDue`): after an unclean pass (a process over
 * `cleanMax`) the gate, then the redo when due and it fits, and after an unclean redo the gate
 * again. After the round's `last` group cell nothing of the round follows, so only a due redo is
 * gated (the next round's quiet check guards what follows). When a gate ran out: `ranOut`.
 */
export const afterPass = async (
  ran: readonly ProcRecord[],
  { due, last, cleanMax, where }: { due: boolean; last: boolean; cleanMax: number; where: string },
  steps: GroupCellSteps,
): Promise<GroupCellEnd | undefined> => {
  if (!passUnclean(ran, cleanMax) || (last && !due)) return undefined;
  const gate = await steps.gate(ran);
  if (gate.stop !== undefined) return ranOut(gate.text, gate.stop, { last, where }, steps.log);
  const redo = due && steps.fits();
  steps.log(`${where}: ${gate.text}${redo ? ": every column again (redo)" : ""}`);
  if (!redo) return undefined;
  const redone = await steps.redo();
  if (redone === undefined || last || !passUnclean(redone, cleanMax)) return undefined;
  const again = await steps.gate(redone);
  if (again.stop !== undefined)
    return ranOut(again.text, again.stop, { last, where: `${where} (redo)` }, steps.log);
  steps.log(`${where} (redo): ${again.text}`);
  return undefined;
};

/** What `nextStep` weighs after `done` rounds. */
export interface StepInput {
  done: number;
  /** --rounds: the clean rounds every (engine, group) cell should get. */
  target: number;
  /** The most rounds to run: `target`, or more in timed runs (stats.ts `capOf`). */
  cap: number;
  /** The most clean rounds a cell that ran in the last round still lacks (0: none short). */
  short: number;
  /** Stop only where the rule's power peaks (timed runs). */
  gated: boolean;
  elapsedS: number;
  /** The next round's planned length with its margin (the budget check's), and later rounds'. */
  needS: number;
  roundS: number;
  budgetS: number;
}

/**
 * Whether a run goes on after `done` rounds (no `stop`), else why it stops; `until` is the round
 * count it went for. It wants `target` rounds, then (up to `cap`) more until no group cell is short
 * of clean rounds. The next round must fit the budget. A `gated` run stops only at its target, the
 * cap or a good count (stats.ts `isGood`; the budget aside), and goes on only when every round up
 * to the next of them fits: before the target, the target or the next good count, whichever comes
 * first; past it, the first good count by which every group cell could have its clean rounds. So it
 * stops at 6 rather than at 7 or 8, which `*` judges worse, never starts when 6 do not fit, and
 * past 9 goes to 12, not to 10.
 */
export const nextStep = ({
  done,
  target,
  cap,
  short,
  gated,
  elapsedS,
  needS,
  roundS,
  budgetS,
}: StepInput): { stop?: Stop; until: number } => {
  const stops = !gated || done === target || isGood(done);
  if (done >= cap || (done >= target && short === 0 && stops))
    return { stop: short > 0 && cap > target ? "cap" : "rounds", until: done };
  let until = done + 1;
  if (gated)
    until = Math.min(
      done < target ? Math.min(target, nextGood(done)) : nextGood(done + short - 1),
      cap,
    );
  return elapsedS + needS + (until - done - 1) * roundS <= budgetS
    ? { until }
    : { stop: "budget", until };
};

/**
 * The budget check's rounds after `done`: the slowest round so far (`slowestS`: with its quiet
 * check and record write, less its time outside the plan; before any, `firstS`, the records'
 * estimate), the next one with a 15% margin (`needS`; `marginS`, which before round 1 the check
 * leaves out), each plus the mean time outside the plan per round so far (`extraS`, of
 * `extraSumS`: waits for quiet, gates, redos, but no gate the budget capped); `roundS` for each
 * later round. The next round's own waits, gates and redos may take its `extraS`, not the later
 * rounds' (`reserveOf`).
 */
export const roundLength = (
  done: number,
  { slowestS, extraSumS, firstS }: Record<"slowestS" | "extraSumS" | "firstS", number>,
): { roundS: number; needS: number; extraS: number; marginS: number } => {
  if (done === 0) return { roundS: firstS, needS: firstS, extraS: 0, marginS: firstS * 0.15 };
  const extraS = extraSumS / done;
  return {
    roundS: slowestS + extraS,
    needS: slowestS * 1.15 + extraS,
    extraS,
    marginS: slowestS * 0.15,
  };
};

/**
 * What round `round + 1`'s waits for quiet, gates and redos must leave of the budget (`until`: the
 * rounds up to the run's next stopping count, `nextStep`): its own planned length (`needS` less the
 * `extraS` it may take), each later round's `roundS`, and the next round's margin, which the check
 * before it charges (`roundLength`). A gate the budget capped stops at that, so that check finds
 * the rounds it reserved, its seconds left out of `extraS`.
 */
export const reserveOf = (
  round: number,
  until: number,
  { roundS, needS, extraS, marginS }: ReturnType<typeof roundLength>,
): number => {
  const later = until - round - 1;
  return needS - extraS + later * roundS + (later > 0 ? marginS : 0);
};

/**
 * A timed run's error when a wait for quiet, a gate or the busy stop stopped it (`stop`) after
 * `rounds`, fewer than 6 (no `*`): the budget's with `advice` (`refusalText`); undefined from 6.
 */
export const shortStopText = (
  stop: Stop,
  rounds: number,
  advice: () => string,
): string | undefined => {
  if (rounds >= MIN_ROUNDS) return undefined;
  const text = `${stop}: stopped after ${rounds} round${rounds === 1 ? "" : "s"}`;
  return stop === "budget"
    ? `${text}${advice()}`
    : `${text}; a timed run needs ${MIN_ROUNDS} rounds for any \`*\`: try again on a quieter machine`;
};

/**
 * Whether a group cell's processes in a round leave it clean: a heap group always (masking skips
 * mem cases), else none over `cleanMax` (config.ts `cleanMaxFor`; report.ts `isOver`: a process a
 * redo replaced never is); undefined when none ran (an all-n/a, hung or dropped group cell).
 */
export const groupCellClean = (
  ran: readonly ProcRecord[],
  heap: boolean,
  cleanMax: number,
): boolean | undefined => {
  if (ran.length === 0) return undefined;
  return heap || !ran.some((proc) => isOver(proc, cleanMax));
};

/**
 * Clean-round stopping's tally: `add` takes a finished round's group cells, "engine group" -> clean
 * (`groupCellClean`); `short` is the most clean rounds a group cell of the last round still lacks
 * of `target`.
 */
export const cleanTally = (
  target: number,
): { add: (ran: ReadonlyMap<string, boolean>) => void; short: () => number } => {
  const clean = new Map<string, number>();
  let last: string[] = [];
  return {
    add: (ran: ReadonlyMap<string, boolean>): void => {
      last = [...ran.keys()];
      for (const [groupCell, quiet] of ran)
        clean.set(groupCell, (clean.get(groupCell) ?? 0) + Number(quiet));
    },
    short: (): number =>
      Math.max(0, ...last.map((groupCell) => target - (clean.get(groupCell) ?? 0))),
  };
};

/**
 * Whether a timed group cell `ran` counts as left out in the busy stops (`busyWindow`,
 * `gateTally`): true when a counted process read over `cleanMax` (as `groupCellClean`), false when
 * none did; undefined for a heap group cell (never left out: masking skips mem cases) or one whose
 * counted processes have no reading (n/a, too short to read).
 */
export const leftOut = (
  ran: readonly ProcRecord[],
  { cleanMax, heap }: { cleanMax: number; heap: boolean },
): boolean | undefined => {
  const counted = ran.filter((proc) => !(proc.replaced ?? false) && proc.busy !== undefined);
  return heap || counted.length === 0 ? undefined : counted.some((proc) => isOver(proc, cleanMax));
};

/**
 * The busy stop's window after a timed group cell `ran` (config.ts BUSY_CELLS): the run's last
 * timed group cells with a reading, each true when left out (`leftOut`); a group cell without an
 * entry leaves it as it was.
 */
export const busyWindow = (
  recent: readonly boolean[],
  ran: readonly ProcRecord[],
  at: { cleanMax: number; heap: boolean },
): boolean[] => {
  const out = leftOut(ran, at);
  return out === undefined ? [...recent] : [...recent, out].slice(-BUSY_CELLS);
};

/** Whether a `busyWindow` stops the run ("busy"): more than half of BUSY_CELLS left out. */
export const busyStop = (recent: readonly boolean[]): boolean =>
  recent.filter(Boolean).length > BUSY_CELLS / 2;

/**
 * The busy stops' bookkeeping after a gated timed group cell `ran`: the gates' tally
 * (`gateTally.after`: a clean group cell starts it again) and the busy window, with whether that
 * window stops the run.
 */
export const afterGroupCell = (
  gates: { after: (ran: readonly ProcRecord[], at: { cleanMax: number; heap: boolean }) => void },
  recent: readonly boolean[],
  ran: readonly ProcRecord[],
  at: { cleanMax: number; heap: boolean },
): { recent: boolean[]; stop: boolean } => {
  gates.after(ran, at);
  const next = busyWindow(recent, ran, at);
  return { recent: next, stop: busyStop(next) };
};

/**
 * Settles a group cell's redo once it ran: every redo process is marked `redo`; the redo counts
 * when it ran as many processes as the pass and none failed (the pass's are then `replaced`), else
 * the pass counts and the redo's processes are `replaced` (a failed or cut redo never mixes the two
 * passes in one group cell). Whether the redo counts.
 */
export const settleRedo = (pass: readonly ProcRecord[], redo: readonly ProcRecord[]): boolean => {
  const counts = redo.length === pass.length && redo.every(({ error }) => error === undefined);
  for (const proc of redo) proc.redo = true;
  for (const proc of counts ? pass : redo) proc.replaced = true;
  return counts;
};

/**
 * A process's samples into a result cell's round: appended, or for a redo that counts, in place of
 * the round's (the originals kept in `replaced`).
 */
export const addSamples = (
  resultCell: ResultCell,
  round: number,
  samples: readonly number[],
  redo: boolean,
): void => {
  if (redo) {
    (resultCell.replaced ??= {})[round] = resultCell.rounds[round] ?? [];
    resultCell.rounds[round] = [...samples];
  } else (resultCell.rounds[round] ??= []).push(...samples);
};

/**
 * What the budget leaves now beyond the round's planned rest: `budgetS` less the time used and what
 * the round's planned length (`needS`, the budget check's, with the later rounds reserved) leaves
 * after its `roundS` so far less its gate waits and redos (`extraS`, outside the plan); the most a
 * gate may wait or a redo take.
 */
export const spareS = ({
  elapsedS,
  roundS,
  extraS,
  needS,
  budgetS,
}: Record<"elapsedS" | "roundS" | "extraS" | "needS" | "budgetS", number>): number =>
  budgetS - elapsedS - Math.max(0, needS - (roundS - extraS));

/** Whether a redo of a cell that took `passS` fits the budget (`spareS`). */
export const redoFits = (
  input: Record<"elapsedS" | "passS" | "roundS" | "extraS" | "needS" | "budgetS", number>,
): boolean => input.passS <= spareS(input);

/**
 * A wait for quiet that `leftS` of the budget allows: at most `busyS` (IDLE_WAIT_S; a gate: what is
 * left of it, `gateTally`) and `leftS`, at least config.ts QUIET_MIN_S when the budget is the
 * shorter (a few windows' retries past it), and the stop when it runs out: "budget" when the budget
 * is the shorter, else "busy".
 */
export const waitLimit = (leftS: number, busyS = IDLE_WAIT_S): { maxS: number; stop: Stop } =>
  leftS < busyS
    ? { maxS: Math.max(QUIET_MIN_S, leftS), stop: "budget" }
    : { maxS: busyS, stop: "busy" };

/**
 * The busy stop on gates (config.ts IDLE_WAIT_S): the seconds a timed run's gates waited since its
 * last clean timed group cell (`after`: `leftOut` false resets them; a group cell left out or
 * without an entry keeps them). `limit` caps a gate at what is left of IDLE_WAIT_S (`waitLimit`),
 * so the one that runs out there stops the run "busy" once they waited IDLE_WAIT_S in all; `add`
 * counts a gate's seconds and gives the sum. A steady load just over `cleanMax` lets 3 quiet
 * windows through now and then, so every gate passes in the end while nearly every group cell stays
 * unclean and the busy window fills slowly (2 CPUs, 0.3 cores: about once per 22 s, two long gates
 * per group cell).
 */
export const gateTally = (): {
  limit: (leftS: number) => { maxS: number; stop: Stop };
  add: (tookS: number) => number;
  after: (ran: readonly ProcRecord[], at: { cleanMax: number; heap: boolean }) => void;
} => {
  let sinceS = 0;
  return {
    limit: (leftS) => waitLimit(leftS, IDLE_WAIT_S - sinceS),
    add: (tookS) => (sinceS += tookS),
    after: (ran, at) => {
      const out = leftOut(ran, at);
      if (out !== undefined && !out) sinceS = 0;
    },
  };
};

/**
 * How a round's next group cell runs: "gated" (a timed run: the gate and the redo after its pass,
 * then the busy stop), "ungated" (a smoke run, or the rest of a `rushed` round: a gate out of the
 * budget's time), or "over": a rushed round's rest reached config.ts RUSH_GRACE_S past the budget,
 * and the round is cut ("budget") before the group cell, so the hard timeout never cuts it.
 */
export const groupCellMode = ({
  gated,
  rushed,
  elapsedS,
  budgetS,
}: {
  gated: boolean;
  rushed: boolean;
  elapsedS: number;
  budgetS: number;
}): "gated" | "ungated" | "over" => {
  if (!gated) return "ungated";
  if (!rushed) return "gated";
  return elapsedS < budgetS + RUSH_GRACE_S ? "ungated" : "over";
};

/**
 * Leaves `rounds` rounds in every result cell of `results`: a round a stop cut (rounds are counted
 * only once finished) is left out, its replaced samples too.
 */
export const truncateRounds = (results: RunRecord["results"], rounds: number): void => {
  const resultCells = Object.values(results).flatMap((byCase) =>
    Object.values(byCase).flatMap(({ columns }) => Object.values(columns)),
  );
  for (const resultCell of resultCells) {
    if (resultCell === null) continue;
    if (resultCell.rounds.length > rounds) resultCell.rounds.length = rounds;
    if (resultCell.replaced !== undefined)
      resultCell.replaced = Object.fromEntries(
        Object.entries(resultCell.replaced).filter(([round]) => Number(round) < rounds),
      );
  }
};

/**
 * A timed run's judged engines (but `dropped` ones) that end with too few clean rounds for `*`,
 * each with why, as its report shows them (report.ts `noStarText`; a round a stop cut left out
 * first, as `finish` does): an error of that engine each. None in a run of fewer than 6 rounds: its
 * stop's own error says so for every engine (`shortStopText`, `stopLine`'s refusal; --rounds is at
 * least 6).
 */
export const starless = (
  record: RunRecord,
  dropped: ReadonlySet<string>,
): { engine: string; text: string }[] => {
  if (record.rounds < MIN_ROUNDS) return [];
  truncateRounds(record.results, record.rounds);
  const { noise, geomeans } = analyse(record);
  return record.engines
    .filter((engine) => !dropped.has(engine) && isJudged(engine))
    .flatMap((engine) => {
      const thin = Object.entries(geomeans[engine] ?? {}).find(
        ([, stat]) => stat.rounds < MIN_ROUNDS,
      );
      let why: string | undefined;
      if (record.target?.kind === "case") {
        if (!Object.hasOwn(noise, engine) || noise[engine].caseRounds < MIN_ROUNDS)
          why = "too few paired rounds for the case target";
      } else {
        why = noStarText(noise[engine]);
        if (why === undefined && thin !== undefined)
          why = `${thin[0]}: only ${thin[1].rounds} complete aggregate rounds`;
      }
      return why === undefined ? [] : [{ engine, text: `${engine}: ${why}` }];
    });
};

/**
 * A run's problems at its end, each with its engine: an engine whose checks failed (but `dropped`
 * ones, reported when dropped), and in timed runs (`gated`) the engines with too few clean rounds
 * for `*` (`starless`).
 */
export const endProblems = (
  record: RunRecord,
  { dropped, gated }: { dropped: ReadonlySet<string>; gated: boolean },
): { engine: string; text: string }[] => [
  ...record.engines
    .filter((engine) => !dropped.has(engine) && !(record.checks?.[engine]?.pass ?? true))
    .map((engine) => ({
      engine,
      text: `${engine}: ${record.checks?.[engine]?.problems.join("; ")}`,
    })),
  ...(gated ? starless(record, dropped) : []),
];

/** `perf stat` over `true` with `args`: "" when it counts every event, else why not. */
const perfCheck = (perf: string, args: string[]): string => {
  const done = Bun.spawnSync([perf, "stat", "-x,", ...args, "--", "true"], {
    stdout: "ignore",
    stderr: "pipe",
    env: HOST_ENV,
  });
  const text = done.stderr.toString();
  const values = perfValues(text);
  const events = args[args.indexOf("-e") + 1].split(",");
  return done.exitCode === 0 && events.every((event) => values[event] !== undefined)
    ? ""
    : `unavailable: ${text.trim().split("\n").at(-1)?.slice(0, 160) ?? `exit ${done.exitCode}`}`;
};

interface BundleInput {
  options: RunOptions;
  loadedByColumn: Map<string, LoadedVariant>;
  groups: string[];
  groupCases: (group: string) => string[];
  naCases: (column: string, group: string) => string[];
  record: RunRecord;
  log: (text: string) => void;
}

/** One bundle per (column, group) that runs anything: Bun, then the second pass; sizes and shas. */
const buildBundles = async (
  input: BundleInput,
): Promise<Map<string, { file: string; js: string }>> => {
  const { options, loadedByColumn, groups, groupCases, naCases, record, log } = input;
  const { columns } = options;
  mkdirSync(SCRATCH, { recursive: true });
  const scratch = mkdtempSync(`${SCRATCH}/run-`);
  if (options.keep) log(`bundles kept in ${scratch}`);
  else {
    process.on("exit", () => {
      rmSync(scratch, { recursive: true, force: true });
    });
  }
  const files = new Map<string, { file: string; js: string }>();
  const define = { BENCH_SMOKE: String(options.mode === "smoke") };
  for (const column of columns) {
    for (const group of groups) {
      const na = naCases(column, group);
      if (na.length === groupCases(group).length) continue;
      const stem = `${scratch}/${column}-${group}`;
      await Bun.write(
        `${stem}.entry.js`,
        entryOf(
          options.suite,
          options.prelude,
          options.sources[column].variant,
          loadedByColumn.get(column)!,
          group,
          options.cases,
          na,
        ),
      );
      const bun = await bunBundle({
        entry: `${stem}.entry.js`,
        root: options.sources[column].root,
        define,
      });
      const js = await secondPass(bun, options.minify);
      await Bun.write(`${stem}.mjs`, js);
      files.set(`${column}/${group}`, { file: `${stem}.mjs`, js });
      record.bundles[`${column}/${group}`] = { bytes: js.length, brotli: brotli(js), sha: sha(js) };
    }
  }
  for (const column of columns.slice(1).filter((each) => variantOf(each) === columns[0])) {
    const differs = groups.filter(
      (group) =>
        record.bundles[`${column}/${group}`]?.sha !== record.bundles[`${columns[0]}/${group}`]?.sha,
    );
    log(
      `${column} bundles ${differs.length === 0 ? "identical to" : `differ (${differs.join(", ")}) from`} ${columns[0]}'s`,
    );
  }
  return files;
};

/**
 * Each engine's checks (record.checks); passing ones join record.engines, page engines get their
 * timed browser.
 */
const checkEngines = async (
  names: string[],
  record: RunRecord,
  browsers: Map<string, TimedBrowser>,
  {
    problem,
    log,
  }: { problem: (text: string, engine?: string) => void; log: (text: string) => void },
): Promise<string[]> => {
  const dumps: string[] = [];
  for (const engine of names) {
    try {
      const check = await verify(engine, {
        dump: (text) => {
          dumps.push(`## ${engine} (version gate)\n${text}`);
        },
      });
      record.checks![engine] = check;
      record.versions[engine] = check.version;
      const { suite } = check;
      log(
        `${engine}: version gate ${suite?.cached ? "cached" : "ran"} (${suite?.file}): ${suite?.pass ? "pass" : "FAILED"}`,
      );
      const timed =
        check.pass && pageFamily(ENGINES[engine].family)
          ? await launchTimed(engine, check)
          : undefined;
      if (timed !== undefined) browsers.set(engine, timed);
      if (check.pass) record.engines.push(engine);
      else problem(`${engine}: dropped: ${check.problems.join("; ")}`, engine);
    } catch (error) {
      problem(`${engine}: check failed: ${launchText(error)}`, engine);
    }
  }
  return dumps;
};

/** Smoke runs: each (engine, column)'s full-size estimate per round, s (an upper bound). */
const smokeEstimates = (record: RunRecord): Record<string, Record<string, number>> => {
  const estimates: Record<string, Record<string, number>> = {};
  for (const [engine, byColumn] of Object.entries(record.wall)) {
    for (const column of Object.keys(byColumn)) {
      const value = smokeEstimate({ ...record, estimates: {} }, engine, column);
      if (value !== undefined) (estimates[engine] ??= {})[column] = Math.round(value * 10) / 10;
    }
  }
  return estimates;
};

/** Rewrites <out>.json and <out>.txt (analysis included); `final` also prints the report. */
const writeRecord = async (record: RunRecord, out: string, final: boolean): Promise<void> => {
  record.hostsIdle = (record.procs ?? []).filter(
    (proc) => proc.policy === SCHED_IDLE && proc.round < record.rounds,
  ).length;
  if (record.smoke) record.estimates = smokeEstimates(record);
  const analysis = analyse(record);
  record.summary = analysis.summary;
  record.geomeans = analysis.geomeans;
  await Bun.write(`${out}.json`, JSON.stringify(record));
  await Bun.write(`${out}.txt`, `${render(record, analysis, { cases: true })}\n`);
  if (final) console.log(render(record, analysis));
};

/**
 * After a round, one line each with the engine it belongs to (none: the run's own): its hosts that
 * ran SCHED_IDLE; the run's own processes that are SCHED_IDLE; per page engine, its processes that
 * are SCHED_IDLE or outside the run's scope; and per Firefox or WebKit engine, its pages whose
 * threads ran SCHED_IDLE or at nice > 0.
 */
export const schedProblems = (
  round: number,
  procs: readonly ProcRecord[],
  sched: ReturnType<typeof schedOf>,
): { text: string; engine?: string }[] => {
  const ran = procs.filter((proc) => proc.round === round);
  const hosts = ran.filter((proc) => proc.policy !== undefined);
  const idleHosts = hosts.filter((proc) => proc.policy === SCHED_IDLE).length;
  const pages = Map.groupBy(
    ran.filter((proc) => proc.sched !== undefined),
    ({ engine }) => engine,
  );
  const at = `round ${round + 1}`;
  const lines: { text: string; engine?: string }[] = [];
  if (idleHosts > 0)
    lines.push({ text: `${at}: ${idleHosts} of ${hosts.length} hosts ran SCHED_IDLE` });
  const engines = Object.entries(sched.byEngine);
  const ownIdle = engines.reduce((left, [, engineSched]) => left - engineSched.idle, sched.idle);
  if (ownIdle > 0)
    lines.push({ text: `${at}: ${ownIdle} run processes SCHED_IDLE: ${sched.summary}` });
  for (const [engine, engineSched] of engines) {
    if (engineSched.idle > 0)
      lines.push({
        text: `${at}: ${engine}: ${engineSched.idle} processes SCHED_IDLE: ${engineSched.summary}`,
        engine,
      });
    if (engineSched.outsideScope > 0)
      lines.push({
        text: `${at}: ${engine}: ${engineSched.outsideScope} processes outside the run's scope: ${engineSched.summary}`,
        engine,
      });
  }
  for (const [engine, list] of pages) {
    const bad = list.filter((proc) => proc.schedBad !== undefined);
    if (bad.length > 0)
      lines.push({
        text: `${at}: ${engine}: ${bad.length} of ${list.length} pages ran threads SCHED_IDLE or at nice > 0 (${bad[0].schedBad!.join(", ")})`,
        engine,
      });
  }
  return lines;
};

/** A check's gate facts for the record's `gate` text. */
const gateLine = (engine: string, { suite: versionCheck, gate, timed }: EngineCheck): string =>
  `${engine}: gate ${versionCheck?.tier?.loopMs}/${versionCheck?.tier?.callsMs} ms, cap ${versionCheck?.caps?.active ?? "-"}${gate === undefined ? "" : `, timed gate ${gate.loopMs}/${gate.callsMs} ms`}${timed === undefined ? "" : `, ${pageText(timed)}`}`;

/**
 * A round's log line: its time, its gates and redos, the load from others, and the process the most
 * load hit.
 */
export const roundText = (
  { round, ms, busyMean, busyMax, contended, peak, burst, redos, gates, gateS, rushed }: RoundMeta,
  rounds: number,
): string => {
  const extra = [
    ...(gates === undefined ? [] : [`${gates} gate waits, ${gateS} s`]),
    ...(redos === undefined ? [] : [`${redos} redone`]),
    ...(rushed === undefined ? [] : ["finished without gates: the budget"]),
  ];
  return `round ${round + 1}${round < rounds ? `/${rounds}` : ` (past ${rounds}: a cell short of clean rounds)`}${extra.length === 0 ? "" : ` (${extra.join(", ")})`}: ${(ms / 1000).toFixed(0)} s (busy outside ${busyMean} mean, ${busyMax} peak${contended ? ": CONTENDED" : ""}${peak === undefined ? "" : `; most in ${peak.proc}: ${peak.busy}${(burst ?? false) ? ": BURST" : ""}`})`;
};

/** A failed wait for quiet: the last window, or the benchmark-like processes that stayed. */
const notQuietText = (
  { busy, foreign }: Pick<Quiet, "busy" | "foreign">,
  busyMax: number,
): string =>
  foreign.length > 0
    ? `benchmark-like processes:\n  ${foreign.join("\n  ")}`
    : `the last window read ${busy.toFixed(2)} cores busy outside the run (max ${busyMax})`;

/** At the start: whether the run may begin (timed runs wait up to IDLE_WAIT_S for quiet). */
const idleAtStart = async (
  first: Idle,
  { smoke, budgetS, busyMax }: { smoke: boolean; budgetS: number; busyMax: number },
  log: (text: string) => void,
): Promise<boolean> => {
  log(`idle check: ${describeIdle(first, busyMax)}`);
  if (first.idle || smoke) return true;
  const maxS = Math.min(IDLE_WAIT_S, budgetS / 2);
  log(`waiting up to ${maxS.toFixed(0)} s for a quiet machine …`);
  const quiet = await waitQuiet(busyMax, maxS, true);
  if (!quiet.quiet)
    log(`still not quiet (${notQuietText(quiet, busyMax)}): not starting; wait and try again`);
  return quiet.quiet;
};

/** The groups and cases `cases` selects, and what each column cannot run. */
const selection = (
  { suite, cases, selected }: RunOptions,
  loadedByColumn: Map<string, LoadedVariant>,
) => {
  const filter = new RegExp(cases, "u");
  const groups = Object.keys(selected);
  const groupCases = (group: string) => selected[group];
  return {
    filter,
    groups,
    groupOf: new Map(
      groups.flatMap((group) => suite.groups[group].map((caseName) => [caseName, group] as const)),
    ),
    groupCases,
    naCases: (column: string, group: string): string[] =>
      groupCases(group).filter((caseName) => loadedByColumn.get(column)!.na.has(caseName)),
  };
};

/** The run's commits, code hashes, tools, machine and accounting (`newRecord`'s `host`). */
const hostFacts = (
  options: RunOptions,
): Pick<RunRecord, "columnSources" | "git" | "code" | "tools" | "env" | "accounting"> => ({
  columnSources: columnProvenance(options.sources),
  git: { root: git(options.root), tool: git(TREE) },
  code: {
    tool: codeHash([TOOL]),
    suite: codeHash([options.suite.directory ?? `${INFRA}/suites/${options.suite.name}`]),
  },
  tools: {
    bun: Bun.version,
    node: Bun.spawnSync(["node", "--version"]).stdout.toString().trim(),
    playwright: playwrightVersion(),
    ...minifierVersions(),
  },
  env: env(),
  accounting: ACCOUNTING as "systemd" | "tree",
});

/** The run record before any timing (`host`: `hostFacts`). */
export const newRecord = (
  options: RunOptions,
  {
    started,
    busyMax,
    host,
  }: {
    started: number;
    busyMax: number;
    host: Pick<RunRecord, "columnSources" | "git" | "code" | "tools" | "env" | "accounting">;
  },
): RunRecord => ({
  schema: 1,
  selectedCases: Object.values(options.selected).flat(),
  ...(options.target !== undefined && { target: options.target }),
  heapCases: (options.suite.heapGroups ?? []).flatMap((group) => options.suite.groups[group]),
  excludeFromAggregate: options.suite.excludeFromAggregate ?? [],
  suite: options.suite.name,
  name: options.name,
  mode: options.mode,
  stop: "interrupted",
  budgetS: options.budgetS,
  root: options.root,
  ...host,
  checks: {},
  picks: options.suite.picks,
  procs: [],
  roundsMeta: [],
  hostsIdle: 0,
  schedStart: options.schedStart,
  redo: options.mode === "smoke" ? "off" : "gate",
  busyMax,
  cleanMax: cleanMaxFor(busyMax),
  gateWindowMs: MIN_WINDOW_MS,
  ...(options.weight !== undefined && { weight: options.weight }),
  seed: options.seed,
  hostEnv: { ...HOST_ENV },
  hostCwd: HOST_CWD,
  prelude:
    options.prelude && options.suite.prelude !== undefined
      ? options.suite.prelude.replace(`${INFRA}/`, "")
      : null,
  date: new Date(started).toISOString(),
  seconds: 0,
  smoke: options.mode === "smoke",
  rounds: 0,
  roundsPlanned: options.rounds,
  cases: options.cases,
  minify: options.minify,
  columns: options.columns,
  metas: {},
  engines: [],
  versions: {},
  gate: "",
  bundles: {},
  wall: {},
  results: {},
  errors: [],
});

/** A file's text, trimmed; undefined when it cannot be read. */
const read = (path: string): string | undefined => {
  try {
    return readFileSync(path, "utf8").trim();
  } catch {
    return undefined;
  }
};
const readText = (path: string): string => read(path) ?? "";

/**
 * The CPUs this run may use (its scope's cpuset, a parent slice's, its affinity: what its hosts
 * inherit), when not every online one.
 */
const runCpusOf = (online: readonly number[]): number[] | undefined => {
  const cpus = allowedCpus(readText("/proc/self/status"));
  return cpus === undefined || online.every((cpu) => cpus.includes(cpu)) ? undefined : cpus;
};

/** The bench slice's CPU weight, read and set in its cgroup (lock.ts). */
const SLICE_WEIGHT = { read: (): string | undefined => sliceWeight(), write: setSliceWeight };

/**
 * The bench slice's CPU weight while the run holds the lock (`slice`: its cgroup's):
 * --weight's, read back (false when it cannot be: the run stops "weight"), else the default (a
 * killed --weight run's left weight is reset); `reset` puts --weight's back (idempotent).
 */
export const weightRun = (
  weight: string | undefined,
  { log, problem }: { log: (text: string) => void; problem: (text: string) => void },
  slice: typeof SLICE_WEIGHT = SLICE_WEIGHT,
): { set: () => boolean; reset: () => void } => {
  let applied = false;
  return {
    set: () => {
      const now = slice.read();
      if (now === undefined) {
        if (weight === undefined) return true;
        problem(`--weight: ${BENCH_SLICE}'s CPU weight cannot be read (no cpu.weight): not set`);
        return false;
      }
      // The run resets a --weight even when a killed run's left it in effect
      applied = weight !== undefined;
      if (now === weightOf(weight ?? "")) {
        if (weight !== undefined)
          log(`--weight: ${BENCH_SLICE} CPUWeight ${weight} already in effect`);
        return true;
      }
      const failed = slice.write(weight ?? "");
      if (failed !== undefined) {
        problem(`--weight: ${failed}`);
        return false;
      }
      log(
        weight === undefined
          ? `${BENCH_SLICE} CPUWeight ${now}, a killed run's --weight, reset`
          : `--weight: ${BENCH_SLICE} CPUWeight ${weight} in effect`,
      );
      return true;
    },
    reset: () => {
      if (!applied) return;
      applied = false;
      const failed = slice.write("");
      log(failed ?? `--weight: ${BENCH_SLICE} CPUWeight reset`);
    },
  };
};

/** --perf: the package energy over one round (system-wide perf stat until its stdin closes), J. */
const energyMeter = (
  perf: string,
  dir: string,
  round: number,
): (() => Promise<number | undefined>) => {
  const file = `${dir}/energy-${round}.txt`;
  const child = Bun.spawn(
    [perf, "stat", "-a", "-x,", "-e", "power/energy-pkg/", "-o", file, "--", "cat"],
    { stdin: "pipe", stdout: "ignore", stderr: "ignore", env: HOST_ENV },
  );
  return async () => {
    await child.stdin.end();
    await child.exited;
    const joules = perfValues(readText(file))["power/energy-pkg/"];
    rmSync(file, { force: true });
    return joules;
  };
};

/** The preflight lines at the start (machine.ts preflight): warnings logged, all recorded. */
const startPreflight = (
  options: RunOptions,
  record: RunRecord,
  started: number,
  log: (text: string) => void,
): void => {
  const psi = memPsi10(read("/proc/pressure/memory") ?? "");
  const avail = memAvailPct(read("/proc/meminfo") ?? "");
  const profile = read("/sys/firmware/acpi/platform_profile");
  const online = onlineCpus().cpus;
  const { timers, unread } = readTimers();
  const lines = preflight({
    freq: freqState(readPolicies(), read("/sys/devices/system/cpu/cpufreq/boost")),
    ...(profile !== undefined && { platformProfile: profile }),
    capped: options.capped,
    ...(psi !== undefined && { memPsi10: psi }),
    ...(avail !== undefined && { memAvailPct: avail }),
    idle: {
      busy: record.idleStart?.busyOthers ?? 0,
      cpus: record.idleStart?.cpus ?? "all",
      cleanMax: cleanMaxOf(record),
      ...(record.idleStart?.steal !== undefined && { steal: record.idleStart.steal }),
    },
    timers,
    timersUnread: unread,
    window: { fromMs: Date.now(), toMs: started + options.budgetS * 1000 },
    scopeCpus: (runCpusOf(online) ?? online).length,
    online: online.length,
    ...(options.pin !== undefined && { pin: options.pin }),
    ...(BY_TREE && { tree: true }),
    stopped: record.stopped ?? [],
  });
  record.preflight = lines;
  for (const { level, text } of lines) if (level === "warn") log(`preflight WARNING: ${text}`);
  log(
    `preflight: ${lines.filter(({ level }) => level !== "warn").length} ok/info lines (in the record)`,
  );
};

/** --perf: what can be measured (record.perf), and where perf writes. */
const perfRun = (
  options: RunOptions,
  record: RunRecord,
  log: (text: string) => void,
): { perf: string; dir: string; hosts: boolean; energy: boolean } | undefined => {
  if (!options.perf) return undefined;
  const perf = Bun.which("perf");
  if (perf === null) {
    record.perf = { hosts: "unavailable: no perf on PATH", energy: "unavailable: no perf on PATH" };
    log("perf: not on PATH");
    return undefined;
  }
  const hosts = perfCheck(perf, ["-e", "cycles,task-clock"]);
  const energy = perfCheck(perf, ["-a", "-e", "power/energy-pkg/"]);
  record.perf = {
    hosts: hosts || "cycles,task-clock per bun/node host",
    energy: energy || "power/energy-pkg/ per round",
  };
  log(`perf: hosts ${record.perf.hosts}; energy ${record.perf.energy}`);
  const dir = mkdtempSync(`${SCRATCH}/perf-`);
  process.on("exit", () => {
    rmSync(dir, { recursive: true, force: true });
  });
  return { perf, dir, hosts: hosts === "", energy: energy === "" };
};

/** A host's command: its engine's argv, under `perf stat` writing to `perfOut` when given. */
const hostCommand = (engine: string, file: string, perf?: string, perfOut?: string): string[] => [
  ...(perf === undefined || perfOut === undefined
    ? []
    : [perf, "stat", "-x,", "-e", "cycles,task-clock", "-o", perfOut, "--"]),
  ...hostArgv(engine, file),
];

const tenths = (seconds: number): number => Math.round(seconds * 10) / 10;

/** A round's noise fields: gate waits, redos, the machine's state, its energy. */
const roundNoise = ({
  tally,
  energyJ,
}: {
  tally: RoundTally;
  energyJ: number | undefined;
}): Partial<RoundMeta> => ({
  ...(tally.redos > 0 && { redos: tally.redos }),
  ...(tally.gates > 0 && {
    gates: tally.gates,
    gateS: tenths(tally.gateS),
    gateMaxS: tenths(tally.gateMaxS),
  }),
  machine: machineState(presentSlices()),
  ...(energyJ !== undefined && { energyJ: tenths(energyJ) }),
});

/**
 * A round's time outside its plan so far: its gate waits and redos, and the seconds of a gate the
 * budget capped that ran out (in `gateS` too).
 */
export interface RoundTally {
  gates: number;
  gateS: number;
  gateMaxS: number;
  redos: number;
  redoS: number;
  cappedS: number;
}

/** A gate that took `tookS` into a round's `tally`; `stop`: the cap it ran out at. */
export const countGate = (tally: RoundTally, tookS: number, stop?: Stop): void => {
  tally.gates++;
  tally.gateS += tookS;
  tally.gateMaxS = Math.max(tally.gateMaxS, tookS);
  if (stop === "budget") tally.cappedS += tookS;
};

/**
 * The budget check's state (`roundLength`) after a finished round that took `tookS`, `outsideS`
 * of it outside its plan (its wait for quiet, gates, redos), `cappedS` of those in a gate the
 * budget capped that ran out: the slowest round's planned part, and the time outside the plan the
 * later rounds are charged. That gate took only what the reserve left (`reserveOf`), which kept
 * this round its planned length and the next its margin, so the check before the next round finds
 * them when the round kept to its plan: the gate's seconds stay out of the mean, and the round it
 * left ungated (`rushed`) does not raise the slowest round once there is one (its rest may run
 * under the load the gate waited on; when it ran over its plan, the elapsed time stops the run).
 */
export const afterRound = (
  { slowestS, extraSumS }: Record<"slowestS" | "extraSumS", number>,
  {
    tookS,
    outsideS,
    cappedS,
    rushed,
  }: Record<"tookS" | "outsideS" | "cappedS", number> & { rushed: boolean },
): Record<"slowestS" | "extraSumS", number> => ({
  slowestS: rushed && slowestS > 0 ? slowestS : Math.max(slowestS, tookS - outsideS),
  extraSumS: extraSumS + outsideS - cappedS,
});

/**
 * The log's line when a run stops before round `round + 1` (`nextStep`'s `step`; "" when it reached
 * its target without more rounds), and whether it refuses: a timed run (`gated`) that the budget
 * stops before 6 rounds can give no `*`, an error. `extraS`: the time per round outside the plan in
 * `needS` (`roundLength`); `setupS`: a refusal before the setup.
 */
export const stopLine = ({
  round,
  step,
  short,
  rounds,
  needS,
  extraS = 0,
  budgetS,
  elapsedS,
  gated,
  setupS = 0,
}: {
  round: number;
  step: { stop?: Stop; until: number };
  short: number;
  rounds: number;
  needS: number;
  extraS?: number;
  budgetS: number;
  elapsedS: number;
  gated: boolean;
  setupS?: number;
}): { text: string; refused: boolean } => {
  let text = round > rounds ? `rounds: every cell has ${rounds} clean rounds` : "";
  if (step.stop === "cap")
    text = `rounds: the cap, with a cell still ${short} short of ${rounds} clean rounds`;
  if (step.stop === "budget") {
    text = `budget: ${elapsedS.toFixed(0)} s used, ${step.until === round + 1 ? "the next round needs" : `rounds ${round + 1}–${step.until} (to the next count worth stopping at) need`} ≈ ${needS.toFixed(0)} s${extraS >= 1 ? ` (with ${extraS.toFixed(0)} s per round of waits for quiet, gates and redos)` : ""}${setupS > 0 ? ` (+ ${setupS.toFixed(0)} s setup)` : ""} of ${budgetS} s`;
    if (gated && round < MIN_ROUNDS)
      return {
        text: `${text}: ${round === 0 ? "not starting" : `stopping after ${round}`}`,
        refused: true,
      };
  }
  return { text: text === "" ? "" : `${text}; stopping after ${round} rounds`, refused: false };
};

/** The log's full-size estimate (smoke runs too): s per round, minutes for the rounds and the cap. */
const estimateText = (
  planned: { roundS: number; setupS: number; missing: string[] },
  rounds: number,
  cap: number,
  budgetS: number,
): string => {
  const missing = planned.missing.length > 0 ? ` (no record: ${planned.missing.join(", ")})` : "";
  const minutes = (count: number): string =>
    ((planned.setupS + count * planned.roundS) / 60).toFixed(1);
  const capText = cap > rounds ? ` (up to ${cap} ≈ ${minutes(cap)} min while cells are loud)` : "";
  return `full-size estimate from records: ${planned.roundS.toFixed(0)} s per round${missing}; ${rounds} round${rounds === 1 ? "" : "s"} ≈ ${minutes(rounds)} min${capText} against the ${(budgetS / 60).toFixed(1)}-min budget`;
};

/** The log's line on unclean and loud cells and, in timed runs, clean-round stopping. */
export const loudText = ({
  busyMax,
  cleanMax,
  cpus,
  from,
  gated,
  rounds,
  cap,
}: Record<"busyMax" | "cleanMax" | "cpus" | "rounds" | "cap", number> & {
  /** Where the online CPUs were read, when not machine.ts ONLINE. */
  from?: string | undefined;
  gated: boolean;
}): string => {
  const good = [MIN_ROUNDS, nextGood(MIN_ROUNDS), nextGood(nextGood(MIN_ROUNDS))].join(", ");
  const stopping = gated
    ? `; rounds go on until every (engine, group) cell has ${rounds} clean ones (at most ${cap}), and stop only at ${rounds}, the cap or where \`*\` peaks (${good}, …)`
    : "";
  return `unclean: a process that sees more than ${cleanMax} cores busy outside the run (of the ${cpus} CPUs it may use${from === undefined ? "" : `; online CPUs from ${from}`})${gated ? " is the gate's and the redo's cue, and a counted one" : ""} leaves its cell out of every statistic; over ${busyMax} (loud) it flags its round's burst${stopping}`;
};

/**
 * A refused timed run's advice, on the error's one line (the report shows each error's first): the
 * smaller engine sets that fit (plan.ts `subsetLines`).
 */
export const refusalText = (input: PlanInput, budgetS: number): string => {
  const lines = subsetLines(input, parseTarget("geo:2%"), budgetS);
  const advice =
    lines.length === 0
      ? "no smaller engine set fits either: a longer --budget, fewer columns or fewer --cases"
      : `smaller engine sets that fit (s per round, the rounds that fit, and \`*\`'s chance on a 2% geomean change there): ${lines.map((line) => line.trim()).join("; ")}`;
  return `; a timed run needs ${MIN_ROUNDS} rounds for any \`*\`; ${advice}`;
};

/** The log's line on the quiet checks, the gate and burst redos. */
const gateText = (smoke: boolean, cleanMax: number): string =>
  smoke
    ? "quiet checks recorded only; no gate or redos (smoke)"
    : `quiet: no benchmark-like process and ${QUIET_WINDOWS} windows of ${MIN_WINDOW_MS} ms in a row at most ${cleanMax} cores busy outside the run, before every round and, after an unclean pass, before anything else runs (the gate), then that cell once more (the redo); more than half of the last ${BUSY_CELLS} timed cells left out, or ${IDLE_WAIT_S} s of gates since the last clean one, stop the run`;

/** Runs the suite; resolves to the exit code (0 = finished without errors). */
export const run = async (options: RunOptions): Promise<number> => {
  const { suite, columns, cases, rounds, budgetS, root } = options;
  const started = Date.now();
  const elapsedS = (): number => (Date.now() - started) / 1000;
  const smoke = options.mode === "smoke";
  mkdirSync(`${RECORDS}/${suite.name}`, { recursive: true });
  const out = `${RECORDS}/${suite.name}/${options.name}`;
  writeFileSync(`${out}.log`, "");
  const log = (text: string): void => {
    console.error(text);
    appendFileSync(`${out}.log`, `${text}\n`);
  };
  const { cpus: online, from: cpusFrom } = onlineCpus();
  const runCpus = runCpusOf(online);
  const busyMax = busyMaxFor((runCpus ?? online).length);
  const cleanMax = cleanMaxFor(busyMax);
  const record = newRecord(options, { started, busyMax, host: hostFacts(options) });
  if (cpusFrom !== ONLINE) record.cpusFrom = cpusFrom;
  const { errors } = record;
  const procs = record.procs!;
  const checks = record.checks!;
  /** The engine each of `errors` belongs to (undefined: the run's own), for the exit code. */
  const owners: (string | undefined)[] = [];
  const problem = (text: string, engine?: string): void => {
    errors.push(text);
    owners.push(engine);
    log(text);
  };
  log(
    `${suite.name} ${options.mode} -> ${out}.{json,txt,log,flags.txt}; budget ${Math.round(budgetS)} s; root ${root}; nice/policy ${options.schedStart}; prelude ${record.prelude ?? "none"}; hosts' environment ${Object.keys(HOST_ENV).join(" ")}, cwd ${HOST_CWD}`,
  );

  watchCpus(runCpus);
  // --weight (reset in `finish`, on signals, and when anything throws)
  const weight = weightRun(options.weight, { log, problem });
  // Clean-round stopping and the good counts, the gate and redos: timed runs
  const gated = !smoke;
  const cap = capOf(rounds, gated);
  /** What plan.ts estimates this run from: the records (this run's own once it has rounds). */
  const planFor = (engines: string[], groups: number): PlanInput => ({
    runs: suiteRecords(suite.name, suite.history),
    sources: options.sources,
    columns,
    engines,
    cases,
    groups,
    pageEngines: engines.filter((engine) => pageFamily(ENGINES[engine].family)).length,
  });
  /** Logs a stop before round `round + 1`; a refusal is an error with the engine sets that fit. */
  const stopAt = (line: { text: string; refused: boolean }, input: () => PlanInput): void => {
    if (line.refused) problem(`${line.text}${refusalText(input(), budgetS)}`);
    else if (line.text !== "") log(line.text);
  };

  const browsers = new Map<string, TimedBrowser>();
  const sampler = new Sampler(busyMax);
  const write = (final: boolean): Promise<void> => {
    record.seconds = elapsedS();
    return writeRecord(record, out, final);
  };
  /** The one finish: the first caller's stop holds (a signal during the final write keeps it). */
  let finished: Promise<void> | undefined;
  const finish = (stop: Stop): Promise<void> =>
    (finished ??= (async () => {
      // First: other sessions get their CPUs back before anything slow
      weight.reset();
      record.stop = stop;
      // A round a stop cut is no round: its samples go (its processes stay, past `rounds`)
      truncateRounds(record.results, record.rounds);
      record.envEnd = envEnd();
      if (BY_TREE) record.treeReads = treeStats();
      sampler.stop();
      // The record first: closing a hung browser can outlast `timeout`'s grace before its SIGKILL
      await write(true);
      for (const timed of browsers.values()) await timed.close().catch(() => null);
      await stopPageServer();
    })());
  /**
   * Aborted by the first SIGTERM or SIGINT (`timeout` can send several): nothing more runs or
   * counts.
   */
  const interrupt = new AbortController();
  /** A call: a check of the signal's flag would stay narrowed to false across awaits. */
  const interrupted = (): boolean => interrupt.signal.aborted;
  const onSignal = async (): Promise<void> => {
    if (interrupted()) return;
    interrupt.abort();
    killCurrent?.();
    log(`interrupted after ${record.rounds} rounds`);
    await finish("interrupted");
    // oxlint-disable-next-line unicorn/no-process-exit -- the run ends here; `timeout` kills it otherwise
    process.exit(143);
  };
  process.on("SIGTERM", () => void onSignal());
  process.on("SIGINT", () => void onSignal());
  /**
   * Idle at the start: a killed run's containers and scopes first (its browsers read as a
   * benchmark), then --weight, the idle check on the CPUs it watches, and the preflight; an exit
   * code when the run must not go on.
   */
  const startUp = async (): Promise<number | undefined> => {
    sweep(log);
    for (const line of stopLeftovers()) {
      (record.stopped ??= []).push(line);
      log(line);
    }
    if (!weight.set()) {
      await finish("weight");
      return 1;
    }
    record.idleStart = await idleCheck(3, busyMax);
    startPreflight(options, record, started, log);
    if (await idleAtStart(record.idleStart, { smoke, budgetS, busyMax }, log)) return undefined;
    await finish("busy");
    return 3;
  };
  try {
    // Measured walls that fit no 6 rounds with setup: refused before the idle wait and the setup
    if (gated) {
      const input = planFor(options.engines, Object.keys(options.selected).length);
      const { roundS, setupS, rough } = estimate(input);
      const step = nextStep({
        done: 0,
        target: rounds,
        cap,
        short: 0,
        gated,
        elapsedS: elapsedS() + setupS,
        needS: roundS,
        roundS,
        budgetS,
      });
      if (!rough && step.stop === "budget") {
        const needS = step.until * roundS;
        const at = { round: 0, step, short: 0, rounds, needS, budgetS, elapsedS: elapsedS() };
        stopAt(stopLine({ ...at, gated, setupS }), () => input);
        await finish("budget");
        return 1;
      }
    }
    const early = await startUp();
    if (early !== undefined) return early;

    // ── Columns, groups, bundles ──
    const loadedByColumn = new Map<string, LoadedVariant>();
    for (const column of columns)
      loadedByColumn.set(column, await suite.load(options.sources[column].variant));
    record.metas = Object.fromEntries(
      columns.map((column) => [column, loadedByColumn.get(column)!.meta]),
    );
    const { filter, groups, groupOf, groupCases, naCases } = selection(options, loadedByColumn);

    const files = await buildBundles({
      options,
      loadedByColumn,
      groups,
      groupCases,
      naCases,
      record,
      log,
    });

    // ── --perf ──
    const perfed = perfRun(options, record, log);

    // ── Engines ──
    const dumps = await checkEngines(options.engines, record, browsers, { problem, log });
    writeFileSync(`${out}.flags.txt`, `${dumps.join("\n\n")}\n`);
    record.gate = Object.entries(checks)
      .map(([engine, check]) => gateLine(engine, check))
      .join("\n");
    const { engines } = record;
    if (engines.length === 0) {
      problem("no engine passed its checks");
      await finish("rounds");
      return 1;
    }
    const planned = estimate(planFor(engines, groups.length));
    // Smoke runs print it too: the full-size plan for these columns
    log(estimateText(planned, rounds, cap, budgetS));

    // ── Rounds ──
    const addRows = (
      engine: string,
      column: string,
      round: number,
      rows: readonly Row[],
      redo: boolean,
    ): void => {
      const byCase = (record.results[engine] ??= {});
      for (const [caseName, ops, samples] of rows) {
        const group = groupOf.get(caseName);
        if (group === undefined) {
          problem(`${engine} ${column}: unknown case ${caseName}`, engine);
          continue;
        }
        if (!filter.test(caseName)) continue;
        const entry = (byCase[caseName] ??= { suite: group, columns: {} });
        if (samples === null) {
          entry.columns[column] = null;
          continue;
        }
        if (entry.columns[column] === null) continue;
        const resultCell = (entry.columns[column] ??= { ops, rounds: [] });
        if (resultCell.ops !== ops)
          problem(`${engine} ${column} ${caseName}: ops ${ops}, earlier ${resultCell.ops}`, engine);
        addSamples(resultCell, round, samples, redo);
      }
    };
    /** "engine column group" that timed out once: not run again. */
    const hung = new Set<string>();
    /** Page engines whose browser disconnected: no more pages, one problem line. */
    const dropped = new Set<string>();
    const drop = async (engine: string, where: string): Promise<void> => {
      dropped.add(engine);
      const text = `${engine}: the browser disconnected (${where}): dropped from the run`;
      checks[engine].problems.push(text);
      checks[engine].pass = false;
      problem(text, engine);
      await browsers
        .get(engine)
        ?.close()
        .catch(() => null);
      browsers.delete(engine);
    };
    /** The first process after a gate gets that wait's seconds (`afterGateS`). */
    let afterGate: number | undefined;
    let perfRuns = 0;
    /** Where the next bun/node host's perf stat writes (--perf), if it is measured. */
    const perfOutNext = (): string | undefined =>
      (perfed?.hosts ?? false) ? `${perfed?.dir}/${perfRuns++}.txt` : undefined;
    /** One (column, group) process or page; its rows go to `add` (a redo's wait for its end). */
    const countsByEngine = new Map<string, Record<string, number>>();
    const validateRows = (
      engine: string,
      group: string,
      na: Row[],
      rows: Row[],
    ): string | undefined => {
      const counts = countsByEngine.get(engine) ?? (Object.create(null) as Record<string, number>);
      const expected = groupCases(group).filter(
        (name) => !na.some(([excluded]) => excluded === name),
      );
      const heap = suite.heapGroups?.includes(group) ?? false;
      const error = rowProblem(rows, expected, heap, counts);
      if (error === undefined && !heap) {
        countsByEngine.set(engine, counts);
        for (const [name, ops] of rows) counts[name] = ops;
      }
      return error;
    };
    const runOne = async (
      round: number,
      engine: string,
      column: string,
      group: string,
      add: (rows: readonly Row[]) => void,
    ): Promise<void> => {
      if (dropped.has(engine) || interrupted()) return;
      const key = `${engine} ${column} ${group}`;
      const na = (
        engineNa(ENGINES[engine], suite.heapGroups, group)
          ? groupCases(group)
          : naCases(column, group)
      ).map((caseName): Row => [caseName, 0, null]);
      if (hung.has(key) || na.length === groupCases(group).length) {
        add(na);
        return;
      }
      const bundle = files.get(`${column}/${group}`)!;
      const timed = browsers.get(engine);
      const perfOut = timed === undefined ? perfOutNext() : undefined;
      const counters = mark();
      const start = performance.now();
      const {
        rows,
        error: hostError,
        diag,
      } = timed === undefined
        ? await runProcess(
            hostCommand(engine, bundle.file, perfed?.perf, perfOut),
            options.timeoutS,
            perfOut,
          )
        : await runPage(timed, bundle.js, options.timeoutS);
      const error = hostError ?? validateRows(engine, group, na, rows);
      // A signal's finish closes the browsers: what failed since is no result
      if (interrupted()) return;
      // A failed page whose browser is gone, or goes within 2 s (its exit can trail the page's error)
      if (timed !== undefined && error !== undefined && (await goneWithin(timed.closed, 2000))) {
        await drop(engine, `${column} ${group}, round ${round + 1}`);
        return;
      }
      const ms = performance.now() - start;
      const load = loadSince(counters);
      procs.push({
        round,
        engine,
        column,
        group,
        ms,
        ...diag,
        ...load,
        ...(afterGate !== undefined && { afterGateS: afterGate }),
        ...(error !== undefined && { error: error.slice(0, 200) }),
      });
      afterGate = undefined;
      if (error !== undefined) {
        if (error.startsWith(TIMED_OUT)) hung.add(key);
        problem(`${key} (round ${round + 1}): ${error.slice(0, 2000)}`, engine);
      }
      if (diag.gcMissed !== undefined)
        problem(
          `${key} (round ${round + 1}): ${diag.gcMissed} gc() call(s) missed (majorGCCount did not rise)`,
          engine,
        );
      if (error === undefined) add([...rows, ...na]);
    };

    const order = columnOrder(options.seed, columns);
    /** Groups whose cases are all mem: never loud, never redone (masking skips mem cases). */
    const heapGroups = new Set(suite.heapGroups);
    /** The round's first passes' process times, into the walls once the round is finished. */
    let roundWall: { engine: string; column: string; group: string; ms: number }[] = [];
    /** The run's last timed cells, left out or not (`busyWindow`). */
    let recent: boolean[] = [];
    /** The gates' seconds since the run's last clean timed cell (`gateTally`). */
    const gates = gateTally();
    /**
     * After an unclean pass `ran` (its processes' readings): waits for windows at most `cleanMax`
     * before anything else runs, at most what is left of the gates' IDLE_WAIT_S (`gates`) and what
     * the budget leaves after the round's planned rest (`need`: this round's and the later ones' up
     * to the run's next stopping count, `reserveOf`); the log's text, and the cap that ended the
     * wait when it ran out (`GroupCellSteps`; "busy" records the gates' sum, `gatesSinceCleanS`). A
     * wait the budget capped that ran out is `capped`: out of the per-round mean (`roundLength`).
     */
    const gateAfter = async (
      ran: readonly ProcRecord[],
      { need, roundStart, tally }: { need: number; roundStart: number; tally: RoundTally },
    ): Promise<{ text: string; stop?: Stop }> => {
      const limit = gates.limit(
        spareS({
          elapsedS: elapsedS(),
          roundS: (Date.now() - roundStart) / 1000,
          extraS: tally.gateS + tally.redoS,
          needS: need,
          budgetS,
        }),
      );
      const start = performance.now();
      const quiet = await waitQuiet(cleanMax, limit.maxS, false);
      const took = (performance.now() - start) / 1000;
      countGate(tally, took, quiet.quiet ? undefined : limit.stop);
      const sinceS = gates.add(took);
      afterGate = Math.round(took * 100) / 100;
      const peak = Math.max(...ran.map((proc) => proc.busy ?? 0));
      const text = `a process ran with ${peak} cores busy outside the run`;
      if (quiet.quiet) return { text: `${text}; quiet after ${took.toFixed(1)} s` };
      const notQuiet = `${text}; not quiet after ${took.toFixed(0)} s (${notQuietText(quiet, cleanMax)})`;
      if (limit.stop === "budget")
        return { text: `${notQuiet}, all the budget leaves`, stop: "budget" };
      record.gatesSinceCleanS = tenths(sinceS);
      return {
        text: `${notQuiet}: the gates since the last clean timed cell waited ${sinceS.toFixed(0)} s in all: stopping (busy)`,
        stop: "busy",
      };
    };
    /**
     * A group cell's redo: every column again in the pass's order, its rows counted once it settles
     * (settleRedo); its processes.
     */
    const redoGroupCell = async ({
      round,
      engine,
      group,
      inOrder,
      ran,
      tally,
    }: {
      round: number;
      engine: string;
      group: string;
      inOrder: readonly string[];
      ran: readonly ProcRecord[];
      tally: RoundTally;
    }): Promise<ProcRecord[]> => {
      const redoStart = elapsedS();
      const redoFrom = procs.length;
      const pending: { column: string; rows: readonly Row[] }[] = [];
      // The same order: the seeded stream of orders stays the run's
      for (const column of inOrder)
        await runOne(round, engine, column, group, (rows) => {
          pending.push({ column, rows });
        });
      const redone = procs.slice(redoFrom);
      for (const proc of redone) proc.ms = Math.round(proc.ms);
      tally.redos++;
      tally.redoS += elapsedS() - redoStart;
      if (settleRedo(ran, redone))
        for (const { column, rows } of pending) addRows(engine, column, round, rows, true);
      else if (!interrupted())
        log(
          `round ${round + 1}: ${engine} ${group}: the redo did not finish every column: the first pass counts`,
        );
      return redone;
    };
    /**
     * One (round, engine, group) group cell (`groupCellMode`): every column in the round's order;
     * in timed runs, unless the round is `rushed` (a gate the budget capped ran out), the gate and
     * the redo (`afterPass`; `last`: the round's last group cell), then the busy stop
     * (`busyWindow`). The stop when the gates ran out at IDLE_WAIT_S (`gates`), the busy stop fired
     * or a rushed round reached the budget, and whether it cuts the round; or that the rest of the
     * round runs without gates or redos.
     */
    const runGroupCell = async ({
      round,
      engine,
      group,
      last,
      rushed,
      need,
      roundStart,
      tally,
    }: {
      round: number;
      engine: string;
      group: string;
      last: boolean;
      rushed: boolean;
      need: number;
      roundStart: number;
      tally: RoundTally;
    }): Promise<GroupCellEnd | undefined> => {
      const where = `round ${round + 1}: ${engine} ${group}`;
      const mode = groupCellMode({ gated, rushed, elapsedS: elapsedS(), budgetS });
      if (mode === "over") {
        log(
          `${where}: a round finished without gates ran ${RUSH_GRACE_S} s past the budget's ${budgetS} s: stopping (budget)`,
        );
        return { stop: "budget", cut: true };
      }
      const inOrder = order();
      const passStart = elapsedS();
      const from = procs.length;
      for (const column of inOrder)
        await runOne(round, engine, column, group, (rows) => {
          addRows(engine, column, round, rows, false);
        });
      const ran = procs.slice(from);
      // One pass per round in the walls: a redo's or a gate's time is not a round's (plan.ts)
      for (const proc of ran) {
        roundWall.push({ engine, column: proc.column, group, ms: proc.ms });
        proc.ms = Math.round(proc.ms);
      }
      const passS = elapsedS() - passStart;
      if (interrupted() || dropped.has(engine)) return undefined;
      if (mode === "ungated") return undefined;
      const heap = heapGroups.has(group);
      const ended = await afterPass(
        ran,
        { due: redoDue(ran, cleanMax, heap), last, cleanMax, where },
        {
          gate: (loud) => gateAfter(loud, { need, roundStart, tally }),
          fits: () =>
            redoFits({
              elapsedS: elapsedS(),
              passS,
              roundS: (Date.now() - roundStart) / 1000,
              extraS: tally.gateS + tally.redoS,
              needS: need,
              budgetS,
            }),
          redo: async () => {
            const redone = await redoGroupCell({ round, engine, group, inOrder, ran, tally });
            return interrupted() || dropped.has(engine) ? undefined : redone;
          },
          log,
        },
      );
      if (interrupted() || dropped.has(engine)) return undefined;
      if (ended !== undefined && "stop" in ended) return ended;
      const done = afterGroupCell(gates, recent, procs.slice(from), { cleanMax, heap });
      ({ recent } = done);
      if (!done.stop) return ended;
      log(
        `${where}: ${recent.filter(Boolean).length} of the last ${recent.length} timed cells left out (a process over ${cleanMax} cores busy outside the run): stopping (busy)`,
      );
      return { stop: "busy", cut: !last };
    };

    /**
     * The longest round so far with its quiet check and record write, less its gate waits, redos
     * and quiet wait (each of those checks the budget itself, leaving the reserved rounds theirs),
     * and those over all rounds (`roundLength`).
     */
    let slowestS = 0;
    let extraSumS = 0;
    let stop: Stop = "rounds";
    const tally = cleanTally(rounds);
    /**
     * Before a round: the quiet check (timed runs wait, at most IDLE_WAIT_S and what the budget
     * leaves `need`: this round's and the later ones' up to the run's next stopping count); the
     * stop when the run ends here.
     */
    const beginRound = async (
      round: number,
      need: number,
    ): Promise<{ stop: Stop } | { before: RoundMeta["before"]; waitedS: number }> => {
      const limit = waitLimit(budgetS - elapsedS() - need);
      const quiet = await waitQuiet(cleanMax, smoke ? 0 : limit.maxS, true);
      const before = { busyOthers: Math.round(quiet.busy * 100) / 100, foreign: quiet.foreign };
      const text = notQuietText(quiet, cleanMax);
      if (smoke) {
        if (!quiet.quiet) log(`round ${round + 1}: not quiet (recorded only): ${text}`);
        return { before, waitedS: 0 };
      }
      if (!quiet.quiet) {
        log(
          `round ${round + 1}: not quiet after ${quiet.waitedS.toFixed(0)} s (${text}): stopping (${limit.stop})`,
        );
        return { stop: limit.stop };
      }
      if (quiet.waitedS >= 1)
        log(`round ${round + 1}: waited ${quiet.waitedS.toFixed(1)} s for a quiet machine`);
      return { before, waitedS: quiet.waitedS };
    };
    /**
     * Whether nothing of a round follows a group cell: the last group of the last engine still in
     * the run.
     */
    const lastGroupCell = (at: number, group: string): boolean =>
      group === groups.at(-1) && engines.slice(at + 1).every((later) => dropped.has(later));
    /**
     * A round's group cells in order (`runGroupCell`): each one's "engine group" -> clean
     * (`groupCellClean`), whether a gate ran out of the budget's time (the rest ran without gates
     * or redos), and the stop its last group cell gave; the stop alone (`cut`) when a group cell
     * cut the round.
     */
    const runGroupCells = async (
      round: number,
      { need, roundStart, spent }: { need: number; roundStart: number; spent: RoundTally },
    ): Promise<{ ran: Map<string, boolean>; rushed: boolean; ended?: Stop } | { cut: Stop }> => {
      const ran = new Map<string, boolean>();
      let ended: Stop | undefined;
      let rushed = false;
      for (const [at, engine] of engines.entries())
        for (const group of groups) {
          const from = procs.length;
          const last = lastGroupCell(at, group);
          const stopped = await runGroupCell({
            round,
            engine,
            group,
            last,
            rushed,
            need,
            roundStart,
            tally: spent,
          });
          if (stopped !== undefined && "rush" in stopped) rushed = true;
          else if (stopped?.cut) return { cut: stopped.stop };
          else ended = stopped?.stop;
          const clean = groupCellClean(procs.slice(from), heapGroups.has(group), cleanMax);
          if (clean !== undefined) ran.set(`${engine} ${group}`, clean);
        }
      return { ran, rushed, ...(ended !== undefined && { ended }) };
    };
    /**
     * One round after `beginRound`: every engine, group and column (`runGroupCells`: group cells
     * gated and redone after unclean passes, until a gate runs out of the budget's time), then its
     * walls, load, energy, scheduling and machine state into the record; its time outside the plan
     * (gates and redos) and the stop when its last group cell stopped the run; the stop alone when
     * a group cell cut it (the round not counted); undefined when a signal cut it.
     */
    const runRound = async (
      round: number,
      need: number,
      { before, waitedS }: { before: RoundMeta["before"]; waitedS: number },
    ): Promise<
      { extraS: number; cappedS: number; rushed: boolean; stop?: Stop } | { stop: Stop } | undefined
    > => {
      sampler.take();
      const energy = perfed?.energy ? energyMeter(perfed.perf, perfed.dir, round) : undefined;
      const roundStart = Date.now();
      const spent: RoundTally = {
        gates: 0,
        gateS: 0,
        gateMaxS: 0,
        redos: 0,
        redoS: 0,
        cappedS: 0,
      };
      roundWall = [];
      const roundResult = await runGroupCells(round, { need, roundStart, spent });
      if ("cut" in roundResult) {
        await energy?.();
        log(`round ${round + 1} cut: its samples are left out`);
        return { stop: roundResult.cut };
      }
      const { ran, rushed, ended } = roundResult;
      // An interrupted round is not one: the signal's finish writes the record
      if (interrupted()) return undefined;
      const roundS = (Date.now() - roundStart) / 1000;
      const load = sampler.take();
      const energyJ = await energy?.();
      // A signal during that read: its finish has written the record without this round
      if (interrupted()) return undefined;
      tally.add(ran);
      for (const { engine, column, group, ms } of roundWall) {
        const byGroup = ((record.wall[engine] ??= {})[column] ??= {});
        byGroup[group] = (byGroup[group] ?? 0) + ms;
      }
      const sched = schedOf(
        Object.fromEntries([...browsers].map(([engine, { roots }]) => [engine, roots])),
      );
      const meta: RoundMeta = {
        round,
        start: new Date(roundStart).toISOString(),
        ms: Math.round(roundS * 1000),
        waitedS: Math.round(waitedS),
        before,
        sched: sched.summary,
        schedIdle: sched.idle,
        outsideScope: sched.outsideScope,
        ...load,
        ...peakOf(procs, round, busyMax),
        ...roundNoise({ tally: spent, energyJ }),
        ...(rushed && { rushed: true as const }),
      };
      record.roundsMeta!.push(meta);
      for (const { text, engine } of schedProblems(round, procs, sched)) problem(text, engine);
      for (const [engine, timed] of browsers) recheckFlags(engine, timed, checks[engine]);
      record.rounds = round + 1;
      await write(false);
      log(`${roundText(meta, rounds)}; ${elapsedS().toFixed(0)} of ${budgetS} s used`);
      return {
        extraS: spent.gateS + spent.redoS,
        cappedS: spent.cappedS,
        rushed,
        ...(ended !== undefined && { stop: ended }),
      };
    };
    log(
      `column order: shuffled per round, engine and group, seed ${options.seed} (--seed repeats it)`,
    );
    log(gateText(smoke, cleanMax));
    log(
      loudText({
        busyMax,
        cleanMax,
        cpus: (runCpus ?? online).length,
        from: record.cpusFrom,
        gated,
        rounds,
        cap,
      }),
    );
    /** Round `round + 1`'s length and the later rounds' (`roundLength`). */
    const lengthOf = (round: number): ReturnType<typeof roundLength> =>
      roundLength(round, { slowestS, extraSumS, firstS: smoke ? 0 : planned.roundS });
    /**
     * `nextStep` before round `round + 1`, its stop logged. Before round 1 a timed run trusts only
     * measured walls of these --cases for the rounds after it (a smoke estimate is an upper bound:
     * 1.3–1.9× the timed walls in three comparisons): with others it checks round 1 alone, and its
     * own rounds decide from round 2.
     */
    const stepBefore = (round: number): { stop?: Stop; until: number } => {
      const { roundS, needS, extraS } = lengthOf(round);
      const complete = Object.entries(record.geomeans ?? {}).flatMap(([engine, stats]) =>
        dropped.has(engine) ? [] : Object.values(stats).map((stat) => stat.rounds),
      );
      const short =
        record.target?.kind === "case"
          ? tally.short()
          : Math.max(tally.short(), ...complete.map((count) => rounds - count));
      const step = nextStep({
        done: round,
        target: rounds,
        cap,
        short,
        gated: gated && (round > 0 || !planned.rough),
        elapsedS: elapsedS(),
        needS,
        roundS,
        budgetS,
      });
      if (step.stop === undefined) return step;
      const at = {
        round,
        step,
        short,
        rounds,
        needS: needS + (step.until - round - 1) * roundS,
        extraS,
        budgetS,
        elapsedS: elapsedS(),
        gated,
      };
      stopAt(stopLine(at), () => planFor(engines, groups.length));
      return step;
    };
    /** A stop from a wait for quiet, a gate or the busy stop: before 6 rounds a timed run's error. */
    const stopInside = (at: Stop): void => {
      stop = at;
      const text = gated
        ? shortStopText(at, record.rounds, () =>
            refusalText(planFor(engines, groups.length), budgetS),
          )
        : undefined;
      if (text !== undefined) problem(text);
    };
    for (let round = 0; ; round++) {
      const step = stepBefore(round);
      if (step.stop !== undefined) {
        ({ stop } = step);
        break;
      }
      const from = Date.now();
      // This round's plan, the rounds after it up to `until` and the next one's margin: a quiet
      // wait, a gate or a redo may not take their time
      const reserved = reserveOf(round, step.until, lengthOf(round));
      const begun = await beginRound(round, reserved);
      if ("stop" in begun) {
        stopInside(begun.stop);
        break;
      }
      const done = await runRound(round, reserved, begun);
      if (done === undefined) break;
      if ("extraS" in done)
        ({ slowestS, extraSumS } = afterRound(
          { slowestS, extraSumS },
          {
            tookS: (Date.now() - from) / 1000,
            outsideS: done.extraS + begun.waitedS,
            cappedS: done.cappedS,
            rushed: done.rushed,
          },
        ));
      if (done.stop !== undefined) {
        stopInside(done.stop);
        break;
      }
    }
    if (interrupted()) {
      // The signal's finish ends the process
      await finished;
      return 143;
    }
    for (const { engine, text } of endProblems(record, { dropped, gated })) problem(text, engine);
    await finish(stop);
    return exitCode(owners);
  } finally {
    // Anything thrown: --weight is reset all the same (idempotent after `finish`)
    weight.reset();
  }
};
