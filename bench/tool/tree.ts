// Tree accounting (config.ts BENCH_ACCOUNTING=tree; bench/METHODOLOGY.md "Tree accounting"): where no systemd user
// scope can be made, a locked command's own CPU is its process tree's, read from /proc and libc:
// - `subreaper`: the command adopts its descendants' orphans (Chromium's zygotes at a browser's
//   close, which carry its renderers' CPU, and its crash handler), so they stay in its tree; Bun
//   never reaps them, so an exited one stays a zombie whose CPU still reads.
// - `treeRead`: the command's own and its reaped children's CPU (getrusage), plus each descendant's
//   CPU clock (exact, its exited threads included, readable without permission) and its reaped
//   children's time (/proc/<pid>/stat cutime + cstime, 10-ms ticks). The stats first, then the
//   caller's machine counters (/proc/stat), then the clocks and getrusage, so the counters sit
//   between the two halves: read before a whole scan, they put own CPU 0.06–0.08 cores high on
//   Chromium's ~115-ms pages (2026-11-28). A process reaped mid-read moves its time into its
//   parent's, which the read can then miss (the parent read before it): it reads again, up to
//   TREE_TRIES in all, while any process it listed vanished (one born since the previous read too:
//   reading again only for those seen before missed 0.6–1.2 cores on 5 of 1441 pages).

// procfs reads; libc through bun:ffi
// oxlint-disable node/no-sync

import { dlopen, FFIType, ptr } from "bun:ffi";
import { readdirSync, readFileSync } from "node:fs";

const open = () =>
  dlopen("libc.so.6", {
    prctl: {
      args: [FFIType.i32, FFIType.u64, FFIType.u64, FFIType.u64, FFIType.u64],
      returns: FFIType.i32,
    },
    getrusage: { args: [FFIType.i32, FFIType.ptr], returns: FFIType.i32 },
    clock_gettime: { args: [FFIType.i32, FFIType.ptr], returns: FFIType.i32 },
  }).symbols;
let opened: ReturnType<typeof open> | undefined;
/** glibc (the cloud's Ubuntu, the Playwright image), opened at the first call. */
const libc = (): ReturnType<typeof open> => (opened ??= open());

const PR_SET_CHILD_SUBREAPER = 36;
/**
 * Makes this process its descendants' subreaper: their orphans become its children, not init's.
 * Throws when the kernel refuses: without it a browser's close took its renderers' CPU out of the
 * tree (own CPU fell by 69% of a Chromium workload, 2026-11-28).
 */
export const subreaper = (): void => {
  if (libc().prctl(PR_SET_CHILD_SUBREAPER, 1, 0, 0, 0) !== 0)
    throw new Error("prctl(PR_SET_CHILD_SUBREAPER) failed: tree accounting needs it");
};

const RUSAGE_SELF = 0;
const RUSAGE_CHILDREN = -1;
/** struct rusage: ru_utime and ru_stime (timeval: s, µs), then 14 longs. */
const usage = new BigInt64Array(18);
/** User + system CPU of this process (RUSAGE_SELF) or of its reaped descendants, µs. */
const rusageUs = (who: number): number => {
  libc().getrusage(who, ptr(usage));
  return (Number(usage[0]) + Number(usage[2])) * 1e6 + Number(usage[1]) + Number(usage[3]);
};

const timespec = new BigInt64Array(2);
/**
 * A process's own CPU so far, µs: its CPU clock, all its threads, exited ones too; undefined once
 * it is reaped. The clock id is MAKE_PROCESS_CPUCLOCK(pid, CPUCLOCK_SCHED), `(~pid << 3) | 2`.
 */
export const clockUs = (pid: number): number | undefined =>
  libc().clock_gettime(-8 * pid - 6, ptr(timespec)) === 0
    ? Number(timespec[0]) * 1e6 + Number(timespec[1]) / 1000
    : undefined;

/** What `treeRead` reads: the machine (`PROC`), or a test's processes. */
export interface TreeSource {
  /** The processes listed now. */
  pids: () => number[];
  /** A process's parent and its reaped children's CPU, µs; undefined once it is gone. */
  stat: (pid: number) => { ppid: number; kidsUs: number } | undefined;
  /** A process's own CPU, µs; undefined once it is gone. */
  clock: (pid: number) => number | undefined;
  /** The reading process's own CPU and its reaped children's, µs. */
  own: () => number;
}

/** Reads per `treeRead` at most: no read of the runs measured was still inconsistent at 3. */
const TREE_TRIES = 3;

export interface TreeRead {
  /** CPU so far, µs. */
  us: number;
  tries: number;
  /** false: a process still vanished during the last try (its time can be missing). */
  consistent: boolean;
}

/**
 * The CPU so far of `root` (`source.own`) and its descendants, µs: the stats of every listed
 * process, then `between`, then each descendant's clock; again while a listed process vanished
 * (unreadable, or its clock gone), up to TREE_TRIES.
 */
export const treeRead = (root: number, source: TreeSource, between: () => void): TreeRead => {
  for (let tries = 1; ; tries++) {
    /** parent -> [child, its reaped children's µs] */
    const children = new Map<number, [number, number][]>();
    let gone = false;
    for (const pid of source.pids()) {
      const stat = source.stat(pid);
      if (stat === undefined) gone = true;
      else {
        const entry: [number, number] = [pid, stat.kidsUs];
        const siblings = children.get(stat.ppid);
        if (siblings === undefined) children.set(stat.ppid, [entry]);
        else siblings.push(entry);
      }
    }
    between();
    let us = source.own();
    const stack = [root];
    for (let pid = stack.pop(); pid !== undefined; pid = stack.pop())
      for (const [child, kidsUs] of children.get(pid) ?? []) {
        const own = source.clock(child);
        if (own === undefined) gone = true;
        else us += own + kidsUs;
        stack.push(child);
      }
    if (!gone || tries === TREE_TRIES) return { us, tries, consistent: !gone };
  }
};

/** /proc's clock tick (USER_HZ: 100 on every Linux ABI), µs. */
const TICK_US = 10_000;
const PROC: TreeSource = {
  pids: () => {
    const pids: number[] = [];
    for (const entry of readdirSync("/proc")) if (/^\d/u.test(entry)) pids.push(Number(entry));
    return pids;
  },
  stat: (pid): ReturnType<TreeSource["stat"]> => {
    try {
      const text = readFileSync(`/proc/${pid}/stat`, "utf8");
      // After the command's ")": state, ppid, …; cutime and cstime are fields 16 and 17
      const fields = text.slice(text.lastIndexOf(")") + 2).split(" ");
      return {
        ppid: Number(fields[1]),
        kidsUs: (Number(fields[13]) + Number(fields[14])) * TICK_US,
      };
    } catch {
      return undefined;
    }
  },
  clock: clockUs,
  own: () => rusageUs(RUSAGE_SELF) + rusageUs(RUSAGE_CHILDREN),
};

/**
 * A fall in own CPU from its highest read beyond this, µs, counts as `backwards`: CPU left the
 * tree (a process in it that ignores SIGCHLD loses its exited children's), where a tick's floor
 * or a process born and reaped within one read moves it by a few ms.
 */
const BACKWARDS_US = 50_000;

/** The reads so far (the record's `treeReads`). */
export interface TreeStats {
  /** TREE_TRIES when the run read. */
  tries: number;
  reads: number;
  /** Reads that took more than one try. */
  retried: number;
  /** Reads still inconsistent at `tries`. */
  inconsistent: number;
  backwards: number;
}

/** Counts `read` into `stats`, `highest` own CPU's highest read before it, µs; the new highest. */
export const tally = (
  stats: TreeStats,
  { us, tries, consistent }: TreeRead,
  highest: number,
): number => {
  stats.reads++;
  if (tries > 1) stats.retried++;
  if (!consistent) stats.inconsistent++;
  if (us < highest - BACKWARDS_US) stats.backwards++;
  return Math.max(highest, us);
};

const stats: TreeStats = { tries: TREE_TRIES, reads: 0, retried: 0, inconsistent: 0, backwards: 0 };
let highest = 0;

/** This process's tree's CPU so far, µs (`treeRead`, `between` the machine's counters). */
export const treeUs = (between: () => void): number => {
  const read = treeRead(process.pid, PROC, between);
  highest = tally(stats, read, highest);
  return read.us;
};
export const treeStats = (): TreeStats => ({ ...stats });
