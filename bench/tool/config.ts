// The bench tool's one config: paths, the external minifiers and their options, limits. Every
// command reads these from here (bench/METHODOLOGY.md "Config and code").

// The BENCH_* overrides are the config's documented inputs; package.json reads once, at startup
// oxlint-disable node/no-process-env node/no-sync

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";

/** The nearest directory at or above `dir` whose package.json names stage1. */
const stage1Above = (dir: string): string => {
  for (let at = dir; at !== dirname(at); at = dirname(at)) {
    try {
      if (
        (JSON.parse(readFileSync(`${at}/package.json`, "utf8")) as { name?: string }).name
        === "stage1"
      )
        return at;
    } catch {
      // no package.json here
    }
  }
  throw new Error(`No stage1 tree above ${dir}`);
};

/**
 * tool/, its home (tool/'s parent: suites/, records/, .scratch/; bench/ here), and the stage1 tree
 * the tool lives in (found, so another layout works too; the minifiers resolve from bench/'s own
 * install, so a layout without it needs the BENCH_TERSER / BENCH_SWC overrides).
 */
export const TOOL = import.meta.dir;
export const INFRA = resolve(TOOL, "..");
export const TREE = stage1Above(INFRA);
/** Run records: records/<suite>/<name>.{json,txt,log,flags.txt}; never .js or .ts (see SCRATCH). */
export const RECORDS = `${INFRA}/records`;
/**
 * Entries and bundles of a run (deleted after it unless --keep) and diag's raw outputs (--keep). A
 * dot-directory: bench/tsconfig.json includes all of bench/ with checkJs, and its wildcards skip
 * only dot-directories, so bundles here would fail bench's `tsc --noEmit` while a run lasts.
 */
export const SCRATCH = `${INFRA}/.scratch`;

/** The one benchmark lock for every stage1 session and agent (flock). */
export const LOCK = `${homedir()}/.cache/stage1-bench.lock`;
/** Set to LOCK in everything the locked command starts (lock.ts `held`). */
export const LOCK_VAR = "STAGE1_BENCH_LOCK";
/**
 * BENCH_ACCOUNTING=systemd|tree: how a locked command tells its own CPU from others'
 * (bench/METHODOLOGY.md "Tree accounting"). "systemd" (the default): its own scope (lock.ts
 * `underLock`), whose cgroup counts it. "tree": no scope (where `systemd-run --user --scope` fails:
 * a container without a user manager; cloud/run.sh sets it then), its process tree (tree.ts),
 * without a memory cap, --mem, --pin, --weight or container engines. bench.ts refuses any other
 * value.
 */
export const ACCOUNTING = process.env["BENCH_ACCOUNTING"] ?? "systemd";
export const BY_TREE = ACCOUNTING === "tree";

/**
 * The whole environment of every host process, browser and check launch: an allowlist, so no
 * session's variables reach an engine (NODE_OPTIONS, BUN_*, tokens and ids that differ per session
 * and change the environment's size) and every run's hosts see the same variables. PATH and HOME
 * pass through; the rest is fixed: the tool's own LOCK_VAR, and DBUS_SESSION_BUS_ADDRESS=disabled:
 * (Chromium's browser process otherwise moves itself into its own systemd scope over the session
 * bus, out of the run's cgroup). Recorded as `hostEnv`.
 */
export const HOST_ENV: Readonly<Record<string, string>> = {
  PATH: process.env["PATH"] ?? "/usr/bin:/bin",
  HOME: homedir(),
  LANG: "C.UTF-8",
  TZ: "UTC",
  [LOCK_VAR]: LOCK,
  DBUS_SESSION_BUS_ADDRESS: "disabled:",
};
/**
 * The bun and node hosts' working directory: one with no project files. Bun reads bunfig.toml and
 * .env files from its cwd: started in the stage1 tree, every bun host ran with the tree's
 * `[run] noOrphans` (it set BUN_FEATURE_FLAG_NO_ORPHANS in itself).
 */
export const HOST_CWD = "/";
/**
 * bench-bun, bench-node, bench-podman and bench-firefox symlinks (lock.ts `link`): ananicy-cpp's
 * bun/node rule (SCHED_IDLE), podman rule (nice 10) and firefox rule (nice −4) match none.
 */
export const BIN = `${homedir()}/.cache/stage1-bench/bin`;
/** The version gate's cache: checks/<engine>-<version>-<hash>.json (+ .flags.txt), checks.ts. */
export const CHECKS = `${homedir()}/.cache/stage1-bench/checks`;

/** Second-pass minifiers: bench's own devDependencies, pinned in package.json. */
export const TERSER = process.env["BENCH_TERSER"] ?? Bun.resolveSync("terser", TOOL);
export const SWC = process.env["BENCH_SWC"] ?? Bun.resolveSync("@swc/core", TOOL);
/** The second pass apps run after Bun's build: judge sizes after it, not after Bun alone. */
export const TERSER_OPTIONS = {
  ecma: 2020,
  module: true,
  compress: { reduce_funcs: false, passes: 2 },
};
export const SWC_OPTIONS = {
  ecma: 2020,
  module: true,
  compress: {
    comparisons: false,
    keep_infinity: true,
    negate_iife: false,
    reduce_funcs: false,
    passes: 2,
  },
  format: { wrap_iife: true },
};
export const BROTLI_QUALITY = 11;

/** Runs of at most 20 min, serialized by the lock, so no run holds the shared lock for long. */
export const MAX_BUDGET_S = 20 * 60;
/** Default budgets per mode, s. */
export const BUDGET_S = { smoke: 10 * 60, screen: 10 * 60, confirm: 20 * 60 } as const;
/** BENCH_BUSY_MAX: sets BUSY_MAX, and the loud threshold outright (`busyMaxFor`). */
const BUSY_SET = process.env["BENCH_BUSY_MAX"];
/**
 * Cores busy outside the bench's scope above which the machine is not idle: `engines` and `diag`,
 * and the cap of `busyMaxFor`.
 */
export const BUSY_MAX = Number(BUSY_SET ?? "1");
/**
 * The loud threshold of a run that may use `cpus` CPUs (its start check, the burst flag,
 * `contended`, and `cleanMaxFor`, which the quiet checks, the gate, the redo and masking use):
 * min(BUSY_MAX, cpus / 8), so 16 CPUs give 1 core, 4 give 0.5 and 2 give
 * 0.25 (one competing thread on 2 CPUs reads at most 1 core, and slowed processes by 47–70% there);
 * BENCH_BUSY_MAX (`set`) gives BUSY_MAX unscaled.
 */
export const busyMaxFor = (cpus: number, set = BUSY_SET !== undefined): number =>
  set ? BUSY_MAX : Math.min(BUSY_MAX, cpus / 8);
/**
 * The clean threshold of a run whose loud threshold is `busyMax`: half of it. A timed cell is clean
 * when each of its counted processes saw at most this many cores busy outside the run, else it is
 * left out of every statistic, and an unclean pass is gated and redone (the quiet checks before
 * rounds and the gate wait for windows at most this; run.ts `afterPass`). Processes
 * reading between the two ran slower and their A/A ratios spread wider: +8–20% time and a per-round
 * A/A spread of 8–14% against 5.8% under a pinned run's background load, +5–9% and 10–11% under a
 * steady load of random phase, whose cells the loud threshold alone kept in half; on quiet holds at
 * most 0.8% of cells read there (one pinned hold with background load on its CPUs: 10.6%), and
 * 0–3% under 3-s bursts (2026-11-28).
 */
export const cleanMaxFor = (busyMax: number): number => busyMax / 2;
/**
 * The top-level user slice every locked command's scope runs in, so every run competes for the CPU
 * from the same place (--weight sets its CPUWeight). No dash: systemd reads dashes in a slice name
 * as nesting (`a-b.slice` is `a.slice/a-b.slice`).
 */
export const BENCH_SLICE = "stage1bench.slice";
/** Preflight: the lowest scaling_max_freq / cpuinfo_max_freq before a cap warns (--capped). */
export const CAP_RATIO_MIN = 0.995;
/** Preflight: steal (a VM's host running others on its CPUs) above this % at the start warns. */
export const STEAL_MAX_PCT = 2;
/** Preflight: memory pressure "some avg10" above this % warns. */
export const MEM_PSI_MAX = 0.1;
/** Preflight: MemAvailable below this % of MemTotal warns. */
export const MEM_AVAIL_MIN_PCT = 10;
/**
 * How long one wait for a quiet machine may last (a run's start, a round's start; `engines`,
 * `diag`), and a timed run's gates after unclean passes since its last clean timed cell in all
 * (run.ts `gateTally`), before the command stops ("busy"). The gates' sum: modelled on recorded
 * window traces and bursts (2 and 3 columns, 2 CPUs and 16 threads, 12- and 20-min runs, 200
 * each, 2026-11-28, likely), it changed nothing on a quiet desktop, under 3-s bursts at 25% and
 * 50% duty or 30–60-s builds at 25–75%, nor under steady 0.15 and 0.2 cores on 2 CPUs (the
 * busy window stops those first); 0.3 cores on 2 CPUs stopped at 360 s median (370 s with klass),
 * where the busy window alone stopped at 665–671 s in 20-min runs and 12-min ones ended on the
 * budget after a capped gate. Live (2 pinned CPUs, signals and klass): 0.29 cores stopped "busy" at
 * 329 s, where a run before it held the lock 864 s; 3-s bursts at 50% ran as before (6 rounds).
 */
export const IDLE_WAIT_S = 300;
/**
 * A timed run stops "busy" when more than half of its last BUSY_CELLS timed cells were left out
 * (`cleanMaxFor`; each cell as it counts after its redo; heap groups, cells without readings and
 * the ungated rest of a round a gate out of the budget's time finished not counted): a steady
 * load passes the quiet checks now and then (lock.ts QUIET_WINDOWS) but leaves nearly every cell
 * unclean. With the gate and redo at the clean threshold (recorded window traces and bursts, 2
 * CPUs and 16 threads, 12- and 20-min runs of every case and engine with signals and its twin, 200
 * each, 2026-11-28, likely) it never fired on a quiet desktop, under 3-s bursts at 25% and 50% duty
 * or 30–60-s builds at 25–75%; with klass too (rounds ~1.6× as long) 3-s bursts at 50% on 2 CPUs
 * fired in 6 of 200 20-min runs (live: 1 of 2, in round 2); steady loads of 0.15 and 0.2 cores on 2
 * CPUs it stopped in round 1 (92 and 119 s median), 0.3 cores only at 665 s in 20-min runs (each
 * unclean cell waits through two long gates; 12-min runs ended on the budget instead), which the
 * gates' IDLE_WAIT_S in all now stop first (360 s). With the gate at the loud threshold it fired
 * at 60% duty in 3% of 2-CPU runs (signals and its twin) and at 75% in 98% of 2-CPU and 56% of
 * 16-thread runs; a window of 10 fired in 3.5% of runs at 50% duty, 30 later and less often at
 * 75%. Recorded runs' cells replayed: quiet holds and gated
 * holds under 3-s bursts at 50% left out at most 7 of any 20 (without the redo, 5–11).
 */
export const BUSY_CELLS = 20;
/**
 * The least a timed run's wait for quiet (a round's start, a gate) may last when the budget leaves
 * less, s: on 2 CPUs a 100-ms window at most `cleanMaxFor`'s 0.125 cores holds at most one 10-ms
 * tick of others' work, and 1.3% of this desktop's windows at rest held more (2026-11-28), so a
 * single run of 3 windows fails about 1 check in 25 (a live check that left 0.3 s stopped `budget`
 * at round 5 of 6 on one window of 0.15). One second retries about ten. A gate past its round's
 * reserve so takes up to this per unclean cell beyond the plan (no redo fits there), where one
 * failed run of windows would have left the rest of the round ungated.
 */
export const QUIET_MIN_S = 1;
/** A run's hard `timeout` comes this long after its budget (lock.ts underLock's limit). */
export const KILL_AFTER_S = 60;
/**
 * How far past the budget the rest of a round a gate out of the budget's time left may start cells
 * (run.ts `groupCellMode`): half the hard timeout's margin, the rest for one cell and the record.
 * The rest's reserve is its quiet length, which a lasting load outruns: a live check (2 CPUs, one
 * busy thread) reached the budget with 2 of 18 cells left, which a cut at the budget would have
 * lost the round for.
 */
export const RUSH_GRACE_S = KILL_AFTER_S / 2;
/** The scope's memory cap for timed runs (none in tree accounting). */
export const MEMORY_MAX = "6G";
/** Smi-safe gate: the TF tier ~4.3 ms, Maglev ~7, baseline ~40+. */
export const GATE_MS = 10;
/**
 * A Chromium timed browser's Smi-safe gate passes within this many times its own version gate's
 * reading (same host, build and flags, the tier proven there by natives) where that is above the
 * engine's limit. The limits leave this desktop ×2.3–2.4 (TF tier) and ×2.8–2.9 (Maglev), a slower
 * host less: a Codex task (2026-11-29) ran the TF tier in 6.7–6.8 ms, Maglev in 12.2–12.6, and its
 * timed browser read 11.5/10.4 ms, every loop of the gate ×1.5–1.8 (host contention: the round
 * that followed measured 0.79 cores of steal), a drop at 10 ms. Sparkplug runs ×5.7 Maglev's time
 * and ×9 the TF tier's, and TIMED_GATE_MAX_MS keeps it out whatever the version gate read.
 */
export const TIMED_GATE_RATIO = 2.5;
/**
 * The most that TIMED_GATE_RATIO may raise a timed gate's bound to, ms, whatever the version gate
 * read: a reference may itself be slowed and still pass (chrome-maglev's up to 20 ms). Chrome 159's
 * Sparkplug runs the gate's loop in 38.9–41 ms (the whole gate 40.9–41.2) on this desktop, the
 * fastest host known (10 launches, full Chrome and the headless shell), so it stays ×1.30 out;
 * Codex's Maglev keeps ×2.4.
 */
export const TIMED_GATE_MAX_MS = 30;
/**
 * Re-runs of a check suite that fails on the gate's time alone (engines.ts `judgeRuns`): the limits
 * stay absolute and contention only adds time, so a passing re-run is a real reading (on every
 * engine but Firefox's, the other checks also prove the tier), and host contention passes in
 * seconds: a Codex task's slowed two consecutive suites, node's and chrome's, by ×1.6–1.9, and not
 * the next, chrome-maglev's.
 */
export const GATE_RERUNS = 2;
/** Process or page timeout, s (--timeout). */
export const PROCESS_TIMEOUT_S = 300;

/**
 * Firefox and WebKit engines (hosts/browsers.ts): the Playwright image repository, and the tag
 * flavor preferred among its local images whose version label is the client's Playwright version.
 */
export const PLAYWRIGHT_IMAGE = "mcr.microsoft.com/playwright";
export const IMAGE_FLAVOR = "resolute";
/**
 * BENCH_BROWSER_PATH=auto|host|container: where Firefox and WebKit engines may run (auto:
 * Playwright's host build when it starts, else a local Playwright image).
 */
export const BROWSER_PATH = process.env["BENCH_BROWSER_PATH"] ?? "auto";
/** A browser engine's start (a container's first line, a launch, a connect) timeout, s. */
export const BROWSER_START_S = 30;
