// The one benchmark lock and what the machine is doing:
// - `underLock` re-executes the CLI as `flock -F LOCK systemd-run --user --scope
//   --slice=BENCH_SLICE (memory cap, optional AllowedCPUs) timeout <hard limit> bench-bun bench.ts
//   …`: the lock is held for the whole command, every process of the run shares one cgroup scope
//   (so its CPU use can be told from everyone else's) in the bench's own top-level slice, and the
//   orchestrator is named bench-bun (no ananicy-cpp rule matches it). A SIGINT or SIGTERM to the
//   CLI reaches the run as a SIGTERM. Every locked command first stops the other scopes in that
//   slice, a killed command's leftovers (`stopLeftovers`); a run can set the slice's CPU weight
//   (`setSliceWeight`, --weight). Tree accounting (config.ts BENCH_ACCOUNTING=tree: no scope can be
//   made) drops systemd-run: the run's CPU is its process tree's (tree.ts), its processes are its
//   descendants, and a killed command's leftovers are the processes carrying the lock's marker and
//   their descendants.
// - `bins`: the bench-bun, bench-node and bench-podman symlinks (and bench-firefox, `link`) every
//   host, check launch and container client starts through.
// - `idleCheck`: two rules (no benchmark-like process outside this run; at most a threshold of
//   cores busy outside this scope over a sample, on the CPUs the run may use: `watchCpus`), covering
//   bench-bun/bench-node, any process started from Playwright's browsers (ms-playwright: on the
//   host or in a Playwright image's container), and a containerized browser's server (bench-pw);
//   peers queued on the lock do not count (`benchLikeIn`). `waitQuiet` waits for the same rules
//   over 100-ms windows: QUIET_WINDOWS in a row at most the threshold.
// - `Sampler`: once a second, the cores busy outside this scope on the CPUs the run may use (steal,
//   a VM's host running others on them, among them and also apart), the scope's CPU pressure, Tctl
//   and the highest core clock; summarised per round.
// - `mark` / `loadSince`: the same counters read at each host process's (or page's) start and end,
//   so a burst too short to move a round's mean is pinned to the process it hit (`peakOf`).
// - `schedOf`: the nice and scheduling policy of every process of this run (5 = SCHED_IDLE), in all
//   and per engine: its descendants and each browser engine's tree (`engineTree`: a container's processes
//   are conmon's, not the run's); `taskSched` judges a browser engine's threads, `resetEngineSched` sets every
//   task of a container engine back to SCHED_OTHER at nice 0.

// procfs/sysfs reads; the lock marker is an env var; proc/procs read best
// oxlint-disable node/no-sync node/no-process-env oxclippy/similar-names

import {
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  symlinkSync,
} from "node:fs";
import { cpus } from "node:os";
import { dirname } from "node:path";
import { sha } from "./bundle.ts";
import { BENCH_SLICE, BIN, BUSY_MAX, BY_TREE, LOCK, LOCK_VAR, MEMORY_MAX, TOOL } from "./config.ts";
import { cpuListText, managerDir, sliceState, statField } from "./machine.ts";
import { treeUs } from "./tree.ts";

/**
 * BIN/<hash of the executable's path>/bench-<name> -> the real executable `found`, made when
 * missing; returns the link. One directory per executable: a session waiting for the lock never
 * re-points the link a running session's hosts start through (another `node` on its PATH would
 * otherwise swap the engine mid-run).
 */
export const link = (name: string, found: string): string => {
  const real = realpathSync(found);
  const path = `${BIN}/${sha(real)}/bench-${name}`;
  let current: string | undefined;
  try {
    current = readlinkSync(path);
  } catch {
    current = undefined;
  }
  if (current !== real) {
    mkdirSync(dirname(path), { recursive: true });
    // Atomic: other sessions may use the same link
    const temp = `${path}.${process.pid}`;
    symlinkSync(real, temp);
    renameSync(temp, path);
  }
  return path;
};
export interface Bins {
  bun: string;
  node: string;
  /** podman's link, when podman is on PATH (the container engines need it). */
  podman?: string;
}
let made: Bins | undefined;
/**
 * bench-bun, bench-node and bench-podman symlinks: no ananicy-cpp rule names them, so none sets
 * SCHED_IDLE (bun, node) or nice 10 (podman).
 */
export const bins = (): Bins => {
  if (made !== undefined) return made;
  const node = Bun.which("node");
  if (node === null) throw new Error("node not found on PATH");
  const podman = Bun.which("podman");
  made = {
    bun: link("bun", process.execPath),
    node: link("node", node),
    ...(podman !== null && { podman: link("podman", podman) }),
  };
  return made;
};

/** Whether this process runs under the lock (set by `underLock` for its child). */
export const held = (): boolean => process.env[LOCK_VAR] === LOCK;

export interface Scope {
  mem?: string;
  /** systemd AllowedCPUs of the scope, e.g. 6-7,10-11. */
  pin?: string;
  /** Hard limit, s: `timeout` sends SIGTERM, then SIGKILL 10 s later. */
  limitS: number;
}

/**
 * The locked command line: `flock -F LOCK`, then (systemd accounting) `systemd-run --user --scope`
 * in BENCH_SLICE with the memory cap and --pin's AllowedCPUs, then `timeout` and `bun bench.ts
 * <args>`. Tree accounting has no scope, so no cap or pin (bench.ts refuses --mem and --pin).
 */
export const lockArgv = (tree: boolean, scope: Scope, bun: string, args: string[]): string[] => [
  "flock",
  "-F",
  LOCK,
  ...(tree
    ? []
    : [
        "systemd-run",
        "--user",
        "--scope",
        "-q",
        `--slice=${BENCH_SLICE}`,
        ...[
          `MemoryMax=${scope.mem ?? MEMORY_MAX}`,
          "MemorySwapMax=0",
          ...(scope.pin === undefined ? [] : [`AllowedCPUs=${scope.pin}`]),
        ].flatMap((property) => ["-p", property]),
        "--",
      ]),
  "timeout",
  "-k",
  "10",
  String(Math.ceil(scope.limitS)),
  bun,
  `${TOOL}/bench.ts`,
  ...args,
];

/**
 * Runs `bench.ts <args>` again under the lock (`lockArgv`); resolves to its exit code. `flock -F`
 * execs systemd-run (none in tree accounting), which execs `timeout`: the child is the run's
 * `timeout`, which puts itself in a process group of its own, so a terminal's Ctrl-C reaches only
 * this CLI (and a waiting flock). The first SIGINT or SIGTERM is passed on as a SIGTERM, which
 * `timeout` hands to the run: it stops and resets itself while this CLI waits; a second one leaves
 * at once.
 */
export const underLock = async (args: string[], scope: Scope): Promise<number> => {
  // First: its links make LOCK's directory, without which the probe fails as if the lock were held
  const { bun } = bins();
  const busy = Bun.spawnSync(["flock", "-n", LOCK, "true"]).exitCode !== 0;
  // oxlint-disable-next-line no-console -- the one message while it waits
  if (busy) console.error(`waiting for ${LOCK} (another benchmark holds it) …`);
  const argv = lockArgv(BY_TREE, scope, bun, args);
  const child = Bun.spawn(argv, {
    stdio: ["inherit", "inherit", "inherit"],
    env: { ...process.env, [LOCK_VAR]: LOCK },
  });
  let interrupted = false;
  const onInterrupt = (): void => {
    // oxlint-disable-next-line unicorn/no-process-exit -- the second signal: leave now
    if (interrupted) process.exit(130);
    interrupted = true;
    child.kill("SIGTERM");
  };
  process.on("SIGINT", onInterrupt);
  process.on("SIGTERM", onInterrupt);
  const code = await child.exited;
  process.off("SIGINT", onInterrupt);
  process.off("SIGTERM", onInterrupt);
  return code;
};

const systemctl = (args: string[]): { ok: boolean; out: string } => {
  const done = Bun.spawnSync(["systemctl", "--user", ...args], { stderr: "pipe" });
  return {
    ok: done.exitCode === 0,
    out: (done.exitCode === 0 ? done.stdout : done.stderr).toString().trim(),
  };
};

const readText = (path: string): string | undefined => {
  try {
    return readFileSync(path, "utf8").trim();
  } catch {
    return undefined;
  }
};

/**
 * Under the lock (systemd accounting's `stopLeftovers`): stops every other scope in the bench slice
 * (only a lock holder starts one there, so they are killed commands' leftovers, whose processes
 * would read as another benchmark); what it stopped.
 */
const stopOtherScopes = (manager = managerDir()): string[] => {
  const dir = `${manager}/${BENCH_SLICE}`;
  const own = (readText("/proc/self/cgroup") ?? "").split("/").at(-1);
  let scopes: string[];
  try {
    scopes = readdirSync(dir).filter((name) => name.endsWith(".scope") && name !== own);
  } catch {
    return [];
  }
  return scopes.map((scope) => {
    const procs = (readText(`${dir}/${scope}/cgroup.procs`) ?? "")
      .split("\n")
      .filter(Boolean).length;
    const done = systemctl(["stop", scope]);
    return `stopped ${scope}, a killed run's leftover (${procs} process${procs === 1 ? "" : "es"})${done.ok ? "" : ` FAILED (systemctl: ${done.out})`}`;
  });
};

/** The bench slice's CPU weight now ("idle" at cpu.idle 1); undefined without its cgroup. */
export const sliceWeight = (manager = managerDir()): string | undefined => {
  const state = sliceState(`${manager}/${BENCH_SLICE}`);
  return state.idle === "1" ? "idle" : state.weight;
};

/** The weight a slice's cgroup shows for a `CPUWeight=` value ("": the default, 100). */
export const weightOf = (value: string): string => (value === "" ? "100" : value);

/**
 * Sets the bench slice's `CPUWeight` at runtime ("" resets it to the default) and polls its cgroup
 * (up to 1 s) until it shows it; the problem, if any.
 */
export const setSliceWeight = (value: string): string | undefined => {
  const text = `${BENCH_SLICE} CPUWeight=${value === "" ? "(reset)" : value}`;
  const done = systemctl(["set-property", "--runtime", BENCH_SLICE, `CPUWeight=${value}`]);
  if (!done.ok) return `${text}: ${done.out}`;
  for (let tries = 0; tries < 10 && sliceWeight() !== weightOf(value); tries++) Bun.sleepSync(100);
  const now = sliceWeight();
  return now === weightOf(value) ? undefined : `${text} not in effect: weight ${now ?? "?"}`;
};

// ── /proc ──

/** Linux's SCHED_OTHER and SCHED_IDLE policy numbers (/proc/<pid>/stat field 41). */
const SCHED_OTHER = 0;
export const SCHED_IDLE = 5;

export interface Proc {
  pid: number;
  ppid: number;
  comm: string;
  /** R, S, D, Z (a zombie: exited, not reaped yet), … */
  state: string;
  nice: number;
  policy: number;
}

/** One task's stat (`id`: its pid or thread id); undefined once it is gone. */
const readStat = (path: string, id: number): Proc | undefined => {
  try {
    const stat = readFileSync(path, "utf8");
    const close = stat.lastIndexOf(")");
    const fields = stat.slice(close + 2).split(" ");
    return {
      pid: id,
      ppid: Number(fields[1]),
      comm: stat.slice(stat.indexOf("(") + 1, close),
      state: fields[0],
      nice: Number(fields[16]),
      policy: Number(fields[38]),
    };
  } catch {
    return undefined;
  }
};
const readProc = (pid: number): Proc | undefined => readStat(`/proc/${pid}/stat`, pid);

const allProcs = (): Proc[] =>
  readdirSync("/proc")
    .filter((entry) => /^\d+$/u.test(entry))
    .map((entry) => readProc(Number(entry)))
    .filter((proc) => proc !== undefined);

/** Every thread of `pid` (its pid field the thread id); none once it is gone. */
const tasksOf = (pid: number): Proc[] => {
  try {
    return readdirSync(`/proc/${pid}/task`)
      .map((tid) => readStat(`/proc/${pid}/task/${tid}/stat`, Number(tid)))
      .filter((task) => task !== undefined);
  } catch {
    return [];
  }
};

/** `roots` and all their descendants among `procs`. */
const descendantsOf = (procs: readonly Proc[], roots: Iterable<number>): Set<number> => {
  const children = new Map<number, number[]>();
  for (const proc of procs) children.set(proc.ppid, [...(children.get(proc.ppid) ?? []), proc.pid]);
  const found = new Set(roots);
  const stack = [...found];
  for (let pid = stack.pop(); pid !== undefined; pid = stack.pop()) {
    for (const child of children.get(pid) ?? []) {
      found.add(child);
      stack.push(child);
    }
  }
  return found;
};

/** SIGKILLs `root` and every descendant it has now (under `perf stat`: perf and its host). */
export const killTree = (root: number): void => {
  for (const pid of descendantsOf(allProcs(), [root])) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // gone since the listing
    }
  }
};

/** This process's ancestors. */
const ancestorsOf = (): Set<number> => {
  const ancestors = new Set<number>();
  for (let pid = process.ppid; pid > 1; pid = readProc(pid)?.ppid ?? 0) ancestors.add(pid);
  return ancestors;
};
/** This process's ancestors and its descendants (with itself). */
const family = (procs: Proc[]): { ancestors: Set<number>; descendants: Set<number> } => ({
  ancestors: ancestorsOf(),
  descendants: descendantsOf(procs, [process.pid]),
});

const cgroupOf = (pid: number | "self"): string | undefined => {
  try {
    return readFileSync(`/proc/${pid}/cgroup`, "utf8").trim();
  } catch {
    return undefined;
  }
};
/** This run's scope's cgroup dir; none in tree accounting (every process can read `0::/` there). */
const cgroupDir = (): string | undefined => {
  if (BY_TREE) return undefined;
  const path = readFileSync("/proc/self/cgroup", "utf8").trim().split("::").at(1);
  return path === undefined ? undefined : `/sys/fs/cgroup${path}`;
};
/**
 * The processes in this run's scope: its own, its containers' (podman --cgroups=disabled keeps
 * conmon and the container's processes there, though their parent is systemd --user), and those
 * its processes left behind (Chromium's crash handler, daemonized out of its tree). Tree
 * accounting: its descendants (it adopts their orphans: tree.ts `subreaper`).
 */
const scopePids = (): Set<number> => {
  if (BY_TREE) return descendantsOf(allProcs(), [process.pid]);
  const dir = cgroupDir();
  try {
    return new Set(
      dir === undefined
        ? []
        : readFileSync(`${dir}/cgroup.procs`, "utf8").split("\n").filter(Boolean).map(Number),
    );
  } catch {
    return new Set();
  }
};

/**
 * An engine's processes among `procs`: the trees under each root's topmost ancestor that is in
 * `scope` and is neither `self` nor one of `stop` (the run's ancestors). A container's root (its
 * server) climbs to conmon, whose parent is systemd --user; a host browser's stops at once, its
 * parent being the run itself.
 */
export const engineTree = (
  procs: readonly Proc[],
  self: number,
  stop: ReadonlySet<number>,
  scope: ReadonlySet<number>,
  roots: readonly number[],
): Set<number> => {
  const parent = new Map(procs.map(({ pid, ppid }) => [pid, ppid]));
  const tops = roots.map((root) => {
    let top = root;
    for (
      let up = parent.get(top);
      up !== undefined && up !== self && scope.has(up) && !stop.has(up);
      up = parent.get(top)
    )
      top = up;
    return top;
  });
  return descendantsOf(procs, tops);
};

/**
 * This run's processes among `procs` and whose each is: an engine's (its roots' engineTree), or the
 * run's own ("": `self` and its other descendants). Not every process in its scope or tree: the
 * crash handler a Chromium engine left there (tree accounting adopts it) runs SCHED_IDLE under
 * ananicy-cpp's rule for it, and it only waits for a crash; a zombie (in either accounting; in
 * tree accounting each adopted orphan that exited) runs nothing. Neither has children to leave out
 * with it.
 */
export const ownersOf = (
  procs: readonly Proc[],
  self: number,
  stop: ReadonlySet<number>,
  scope: ReadonlySet<number>,
  engineRoots: Readonly<Record<string, readonly number[]>>,
): Map<number, string> => {
  const running = procs.filter(
    ({ comm, state }) => state !== "Z" && !comm.startsWith("chrome_crashpad"),
  );
  const owners = new Map<number, string>();
  for (const [engine, roots] of Object.entries(engineRoots))
    for (const pid of engineTree(running, self, stop, scope, roots))
      if (!owners.has(pid)) owners.set(pid, engine);
  for (const pid of descendantsOf(running, [self])) if (!owners.has(pid)) owners.set(pid, "");
  return owners;
};

const cmdline = (pid: number): string => {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, "utf8").replaceAll("\0", " ").trim();
  } catch {
    return "";
  }
};

/** A page's content process (Chromium's renderer, Firefox's content process, WebKit's). */
const CONTENT = /--type=renderer|-contentproc|WebProcess/u;

/** CPU ticks so far (/proc/<pid>/stat utime + stime) of each content process in `roots`' trees. */
export const contentTicks = (roots: readonly number[]): Map<number, number> => {
  const ticks = new Map<number, number>();
  for (const pid of descendantsOf(allProcs(), roots)) {
    try {
      if (CONTENT.test(cmdline(pid))) {
        const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
        ticks.set(pid, Number(statField(stat, 14)) + Number(statField(stat, 15)));
      }
    } catch {
      // gone since the listing
    }
  }
  return ticks;
};

/**
 * The content process that used the most CPU between two `contentTicks` readings (one that started
 * since counts from 0): the page that ran in between. Browsers keep other content processes alive
 * (spares, earlier pages'), so the total so far would pick a wrong one.
 */
export const busiest = (
  before: ReadonlyMap<number, number>,
  after: ReadonlyMap<number, number>,
): number | undefined => {
  let found: number | undefined;
  let most = -1;
  for (const [pid, ticks] of after) {
    const used = ticks - (before.get(pid) ?? 0);
    if (used > most) {
      most = used;
      found = pid;
    }
  }
  return found;
};

/** The first process (by pid) whose command line passes `test`, if any. */
export const pidWhere = (test: (args: string) => boolean): number | undefined =>
  allProcs().find(({ pid }) => pid !== process.pid && test(cmdline(pid)))?.pid;

/** A process's start time (/proc/<pid>/stat field 22, clock ticks after boot); undefined once gone. */
const startOf = (pid: number): string | undefined => {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
  } catch {
    return undefined;
  }
};
/** This process as an owner, "<pid>:<start time>": a reused pid has another start time. */
export const ownerTag = (): string => `${process.pid}:${startOf(process.pid) ?? "?"}`;
/** Whether the process an owner tag names still runs. */
export const ownerAlive = (owner: string): boolean => {
  const [pid = "", start] = owner.split(":");
  return /^\d+$/u.test(pid) && startOf(Number(pid)) === start;
};

/**
 * A benchmark-like command: a bench path or host, a containerized browser's server (pw-server, run
 * as bench-pw) or a renamed Firefox, jfb, `bun test`, `playwright test`.
 */
const BENCH_ARGS =
  /\/bench\/|bench-(?:bun|node|pw|firefox)|bun-host|node-host|pw-server|js-framework-benchmark|webdriver-ts|\bbun test\b|\bplaywright test\b/u;
const ENGINE_COMM = /^(?:bun|node|bench-|chrome|chromium|headless_shell)/u;

/**
 * Benchmark-like processes among `procs` ("pid comm args"), less `skip` (this run's ancestors and
 * descendants) and those `inScope` (its cgroup, which holds its containers' processes too): an
 * engine-named process with a benchmark-like command, and any process started from Playwright's
 * browsers (ms-playwright: Chromium, Firefox and WebKit, on the host or in a Playwright image).
 * podman and conmon alone are not: any container (a desktop app's, a build's) would block every
 * run, while another run's containerized browser shows by its /ms-playwright/ processes and its
 * bench-pw server. A peer waiting for the lock is none: its `flock LOCK …` has no child yet (its
 * command line can still name a bench or a browser path), and the command that started it (a peer's
 * `bun …/bench.ts`, whose path names a bench) sleeps until this run ends. Counted, it kept the
 * holder "not idle" until the holder stopped as busy: any queued peer command stopped a running
 * run.
 */
export const benchLikeIn = (
  procs: readonly Proc[],
  skip: ReadonlySet<number>,
  argsOf: (pid: number) => string,
  inScope: (pid: number) => boolean,
): string[] => {
  const parents = new Set(procs.map(({ ppid }) => ppid));
  // The waiting flock and the command that started it: the flock's own command line can name a
  // benchmark-like path (a Playwright browser's) that it has not started yet
  const waiting = new Set(
    procs
      .filter(
        ({ pid, comm }) => comm === "flock" && !parents.has(pid) && argsOf(pid).includes(LOCK),
      )
      .flatMap(({ pid, ppid }) => [pid, ppid]),
  );
  const found: string[] = [];
  // Crashpad handlers outlive their browser and idle (Chrome daemonizes them out of the tree)
  const others = procs.filter(
    ({ pid, comm }) => !skip.has(pid) && !waiting.has(pid) && !comm.startsWith("chrome_crashpad"),
  );
  for (const { pid, comm } of others) {
    const args = argsOf(pid);
    const benchLike =
      args.includes("/ms-playwright/") || (ENGINE_COMM.test(comm) && BENCH_ARGS.test(args));
    // This run's scope holds only this run's processes (systemd-run --scope)
    if (args !== "" && benchLike && !inScope(pid))
      found.push(`${pid} ${comm} ${args.slice(0, 160)}`);
  }
  return found;
};

export const foreignBenches = (): string[] => {
  const procs = allProcs();
  const { ancestors, descendants } = family(procs);
  const mine = cgroupOf("self");
  return benchLikeIn(
    procs,
    new Set([...ancestors, ...descendants]),
    cmdline,
    // Tree accounting: the run is its descendants, skipped already
    (pid) => !BY_TREE && cgroupOf(pid) === mine,
  );
};

/** The lock's marker in a process's environment (`\0`-framed, as `environOf` gives it). */
const MARKER = `\0${LOCK_VAR}=${LOCK}\0`;
/** A process's environment at its exec, `\0` before each entry and after the last ("" unread). */
const environOf = (pid: number): string => {
  try {
    return `\0${readFileSync(`/proc/${pid}/environ`, "utf8")}`;
  } catch {
    return "";
  }
};

/**
 * Tree accounting's leftovers among `procs`: those whose environment (`environOf`) holds the
 * lock's marker (every process a locked command starts inherits it: `underLock`, config.ts
 * HOST_ENV) and their descendants (a Chromium zygote's children can lose it: its setproctitle
 * reuses the environment's memory; likely), less `skip` (this command's ancestors and descendants),
 * zombies, and a queued peer's waiting flock (it has no child yet). Under the lock no other holder
 * runs, so they are what a killed command left (its processes, reparented out of its tree).
 */
export const leftoversIn = (
  procs: readonly Proc[],
  skip: ReadonlySet<number>,
  environ: (pid: number) => string,
): Proc[] => {
  const parents = new Set(procs.map(({ ppid }) => ppid));
  const spared = ({ pid, comm, state }: Proc): boolean =>
    skip.has(pid) || state === "Z" || (comm === "flock" && !parents.has(pid));
  const marked = procs.filter((proc) => !spared(proc) && environ(proc.pid).includes(MARKER));
  const left = descendantsOf(
    procs,
    marked.map(({ pid }) => pid),
  );
  return procs.filter((proc) => left.has(proc.pid) && !spared(proc));
};

/**
 * Under the lock: a killed command's leftovers stopped (systemd accounting: the other scopes in
 * the bench slice; tree accounting: `leftoversIn`, SIGKILLed), what it stopped.
 */
export const stopLeftovers = (): string[] => {
  if (!BY_TREE) return stopOtherScopes();
  const procs = allProcs();
  const { ancestors, descendants } = family(procs);
  return leftoversIn(procs, new Set([...ancestors, ...descendants]), environOf).map(
    ({ pid, comm }) => {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        return `${pid} ${comm}, a killed command's leftover, gone before its SIGKILL`;
      }
      return `killed ${pid} ${comm}, a killed command's leftover (it or an ancestor carried ${LOCK_VAR})`;
    },
  );
};

/** This process's main thread, "nice/policy". */
const selfSched = (): string => {
  const self = readProc(process.pid);
  return self === undefined ? "?" : `${self.nice}/${self.policy}`;
};

const QUIET = { stdout: "ignore", stderr: "ignore" } as const;
/** Every thread of `pids` to nice 0 (renice is per thread on Linux), then SCHED_OTHER (chrt -a). */
const reset = (pids: readonly number[]): number => {
  const tids = pids.flatMap((pid) => tasksOf(pid).map(({ pid: tid }) => String(tid)));
  if (tids.length > 0) Bun.spawnSync(["renice", "-n", "0", "-p", ...tids], QUIET);
  for (const pid of pids) Bun.spawnSync(["chrt", "-a", "-o", "-p", "0", String(pid)], QUIET);
  return tids.length;
};

/**
 * Avoiding ananicy-cpp, second half. The rename (config.ts BIN) alone is not enough: ananicy-cpp
 * can hit the plain `bun` that starts the CLI at its exec, and flock → systemd-run → timeout →
 * bench-bun inherit its nice 16 and SCHED_IDLE (seen: the orchestrator, every host, and every
 * Chromium process SCHED_IDLE). So the run sets every thread of itself to SCHED_OTHER at nice 0
 * before it starts anything; hosts and Chromium inherit that. Unprivileged: leaving SCHED_IDLE and
 * lowering nice need RLIMIT_NICE to allow nice 0 (a limit of 20 or more, as an audio group's limits
 * often grant). Returns "nice/policy before -> after" of the main thread.
 */
export const resetSched = (): string => {
  const before = selfSched();
  reset([process.pid]);
  return `${before} -> ${selfSched()}`;
};

/**
 * resetSched for every task of a container engine (`roots`' engineTree: conmon, init, its server
 * and browser), after its launch: they start under ananicy-cpp's rules for their names (node:
 * SCHED_IDLE at nice 16, bash: nice −4), and processes forked later (WebKit's web processes)
 * inherit the reset. Only the engine's: other engines' processes keep their own scheduling,
 * whichever engines a run lists. ananicy-cpp's rescans set processes it names back (Firefox's to
 * nice −4: the per-page checks record it). Returns the tasks reset.
 */
export const resetEngineSched = (roots: readonly number[]): number => {
  const procs = allProcs();
  return reset([...engineTree(procs, process.pid, ancestorsOf(), scopePids(), roots)]);
};

export interface TaskSched {
  /** "nice/policy×n" over the tasks. */
  summary: string;
  /** Tasks on SCHED_IDLE, or on SCHED_OTHER at nice > 0: "nice/policy×n (comm, …)". */
  bad: string[];
  /**
   * The other tasks off SCHED_OTHER at nice 0: ananicy-cpp's nice −4 for Firefox, threads a
   * browser sets itself (WebKit's disk thread SCHED_BATCH at nice 19, Firefox's audio thread
   * SCHED_RR). Same format.
   */
  notes: string[];
}

/** A browser engine's threads judged: SCHED_IDLE and positive nice on SCHED_OTHER fail it. */
export const taskSched = (tasks: readonly Pick<Proc, "comm" | "nice" | "policy">[]): TaskSched => {
  const counts = new Map<string, number>();
  const comms = new Map<string, Set<string>>();
  const badKeys = new Set<string>();
  for (const { comm, nice, policy } of tasks) {
    const key = `${nice}/${policy}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    if (!comms.has(key)) comms.set(key, new Set());
    comms.get(key)?.add(comm);
    if (policy === SCHED_IDLE || (policy === SCHED_OTHER && nice > 0)) badKeys.add(key);
  }
  const text = (key: string): string => {
    const names = [...(comms.get(key) ?? [])];
    return `${key}×${counts.get(key)} (${names.slice(0, 3).join(", ")}${names.length > 3 ? ", …" : ""})`;
  };
  const off = [...counts.keys()].filter((key) => key !== `0/${SCHED_OTHER}`);
  return {
    summary: [...counts].map(([key, count]) => `${key}×${count}`).join(", "),
    bad: off.filter((key) => badKeys.has(key)).map((key) => text(key)),
    notes: off.filter((key) => !badKeys.has(key)).map((key) => text(key)),
  };
};

/** Every thread of `roots` and of their descendants: a browser engine's processes, judged. */
export const treeSched = (roots: readonly number[]): TaskSched =>
  taskSched([...descendantsOf(allProcs(), roots)].flatMap((pid) => tasksOf(pid)));

/** The scheduling of a set of processes, or of the whole run (schedOf). */
export interface SchedCount {
  /** "comm nice/policy×n" over their main threads. */
  summary: string;
  /** How many have a thread on SCHED_IDLE. */
  idle: number;
  /**
   * How many sit outside this process's cgroup: their CPU counts as others' load, and a
   * container's would read as another run's browser (tree accounting: none, by construction).
   */
  outsideScope: number;
}

const counted = (): SchedCount & { counts: Map<string, number> } => ({
  summary: "",
  idle: 0,
  outsideScope: 0,
  counts: new Map(),
});

/**
 * This run's processes (ownersOf: its descendants and each engine's tree, `engineRoots` naming each
 * engine's roots): their scheduling, in all and per engine.
 */
export const schedOf = (
  engineRoots: Readonly<Record<string, readonly number[]>> = {},
): SchedCount & { byEngine: Record<string, SchedCount> } => {
  const procs = allProcs();
  // Tree accounting: every process of the run is in its tree, so none is outside
  const mine = BY_TREE ? "" : cgroupOf("self");
  const groupOf = (pid: number): string | undefined => {
    if (!BY_TREE) return cgroupOf(pid);
    return readProc(pid) === undefined ? undefined : "";
  };
  const owners = ownersOf(procs, process.pid, ancestorsOf(), scopePids(), engineRoots);
  const all = counted();
  const byEngine = new Map<string, ReturnType<typeof counted>>();
  // A process gone since the listing (a closed page's content process) is neither in nor out
  const live = procs.flatMap((proc) => {
    const owner = owners.get(proc.pid);
    const group = owner === undefined ? undefined : groupOf(proc.pid);
    return owner === undefined || group === undefined ? [] : [{ proc, owner, group }];
  });
  for (const { proc, owner, group } of live) {
    let own = byEngine.get(owner);
    if (own === undefined) {
      own = counted();
      byEngine.set(owner, own);
    }
    const idle = tasksOf(proc.pid).some(({ policy }) => policy === SCHED_IDLE);
    const key = `${proc.comm} ${proc.nice}/${proc.policy}`;
    for (const tally of [all, own]) {
      if (idle) tally.idle++;
      if (group !== mine) tally.outsideScope++;
      tally.counts.set(key, (tally.counts.get(key) ?? 0) + 1);
    }
  }
  const done = ({ counts, ...tally }: ReturnType<typeof counted>): SchedCount => ({
    ...tally,
    summary: [...counts].map(([key, count]) => `${key}×${count}`).join(", "),
  });
  return {
    ...done(all),
    byEngine: Object.fromEntries(
      [...byEngine].filter(([owner]) => owner !== "").map(([owner, tally]) => [owner, done(tally)]),
    ),
  };
};

// ── load ──

const THREADS = cpus().length;
const readNumber = (path: string, pattern?: RegExp): number => {
  try {
    const text = readFileSync(path, "utf8");
    return Number(
      pattern === undefined ? text.trim() : (pattern.exec(text)?.groups?.["value"] ?? Number.NaN),
    );
  } catch {
    return Number.NaN;
  }
};
const k10temp = ((): string | undefined => {
  for (let index = 0; index < 16; index++) {
    try {
      const dir = `/sys/class/hwmon/hwmon${index}`;
      if (readFileSync(`${dir}/name`, "utf8").trim() === "k10temp") return `${dir}/temp1_input`;
    } catch {
      // no such hwmon
    }
  }
  return undefined;
})();

export interface Counters {
  at: number;
  busy: number;
  total: number;
  /** Steal ticks: a VM's host ran others on its CPUs (counted in `busy` too). */
  steal: number;
  /** How many CPUs were counted (watchCpus; absent: all). */
  threads?: number;
  /** The scope's CPU time, µs (cpu.stat usage_usec; tree accounting: tree.ts `treeUs`). */
  scopeUs: number;
  /** The scope's CPU pressure "some" total, µs (NaN in tree accounting). */
  pressureUs: number;
}

/**
 * Busy, total and steal ticks in a /proc/stat text: the aggregate line, or the sum of `cpus`' own
 * lines (a run that may use only some CPUs counts the load on those). Busy includes steal.
 */
export const cpuTicks = (
  stat: string,
  only?: ReadonlySet<number>,
): { busy: number; total: number; steal: number } => {
  let busy = 0;
  let total = 0;
  let steal = 0;
  for (const text of stat.split("\n")) {
    const [name = "", ...fields] = text.split(/\s+/u);
    const wanted =
      only === undefined
        ? name === "cpu"
        : /^cpu\d+$/u.test(name) && only.has(Number(name.slice(3)));
    if (wanted) {
      // user nice system idle iowait irq softirq steal
      const line = fields.map(Number);
      const lineBusy = line[0] + line[1] + line[2] + line[5] + line[6] + line[7];
      busy += lineBusy;
      total += lineBusy + line[3] + line[4];
      steal += line[7];
    }
  }
  return { busy, total, steal };
};

interface Watched {
  set: ReadonlySet<number>;
  text: string;
}
/** The CPUs the load readings count (undefined: all). */
let watched: Watched | undefined;
/**
 * Counts the load from others on the CPUs the run may use (`run`: undefined for all; a pinned or
 * otherwise restricted run's), for the idle rule, the sampler and every process's reading; set
 * once, before the first reading.
 */
export const watchCpus = (run?: readonly number[]): void => {
  watched = run === undefined ? undefined : { set: new Set(run), text: cpuListText(run) };
};

/** The machine's ticks (`cpuTicks`) and when they were read. */
export type MachineTicks = Pick<Counters, "at" | "busy" | "total" | "steal">;
const machineTicks = (): MachineTicks => ({
  ...cpuTicks(readFileSync("/proc/stat", "utf8"), watched?.set),
  at: performance.now(),
});

/**
 * Tree accounting's reading: own CPU from `tree` (tree.ts `treeUs`), with `machine` read between
 * the tree's two halves (each try reads it again; the last try's stands).
 */
export const treeCounters = (
  tree: (between: () => void) => number,
  machine: () => MachineTicks,
): MachineTicks & { scopeUs: number } => {
  // Replaced on every try: treeRead calls `between` on each
  let ticks: MachineTicks = { at: Number.NaN, busy: 0, total: 0, steal: 0 };
  const scopeUs = tree(() => {
    ticks = machine();
  });
  return { ...ticks, scopeUs };
};

const counters = (scope: string | undefined): Counters => {
  const read = BY_TREE
    ? treeCounters(treeUs, machineTicks)
    : {
        ...machineTicks(),
        scopeUs:
          scope === undefined ? 0 : readNumber(`${scope}/cpu.stat`, /usage_usec (?<value>\d+)/u),
      };
  return {
    ...read,
    ...(watched !== undefined && { threads: watched.set.size }),
    pressureUs:
      scope === undefined
        ? Number.NaN
        : readNumber(`${scope}/cpu.pressure`, /some.*total=(?<value>\d+)/u),
  };
};

/**
 * Cores busy outside the scope between two readings, on the CPUs they count (the ones the run may
 * use, so subtracting the scope's whole use is exact).
 */
const busyOthers = (from: Counters, to: Counters): number => {
  const total = to.total - from.total;
  const all = total > 0 ? ((to.busy - from.busy) / total) * (from.threads ?? THREADS) : 0;
  const mine = (to.scopeUs - from.scopeUs) / ((to.at - from.at) * 1000);
  return Math.max(0, all - (Number.isNaN(mine) ? 0 : mine));
};
/** Cores of steal between two readings, on the CPUs they count (part of `busyOthers`). */
const stealCores = (from: Counters, to: Counters): number => {
  const total = to.total - from.total;
  return total > 0 ? ((to.steal - from.steal) / total) * (from.threads ?? THREADS) : 0;
};
const hundredths = (value: number): number => Math.round(value * 100) / 100;

/**
 * The shortest window a load reading covers, ms. /proc/stat counts whole 10-ms ticks, so a shorter
 * window can read several cores busy on an idle machine (2026-11-26: 5-ms windows up to 3.5 cores,
 * 20-ms up to 5.1, 50-ms up to 0.19; one run's sampler read 12.86 cores in the sliver between its
 * last tick and a round's end, while no process of that round saw more than 0.37).
 */
export const MIN_WINDOW_MS = 100;
/** Cores busy outside the scope between two readings; undefined below MIN_WINDOW_MS. */
export const windowBusy = (from: Counters, to: Counters): number | undefined =>
  to.at - from.at < MIN_WINDOW_MS ? undefined : busyOthers(from, to);

/** The CPU counters now: read at a host process's or page's start. */
export const mark = (): Counters => counters(cgroupDir());
/**
 * Cores busy outside this run between two readings, and the steal in them when any (2 decimals);
 * nothing for a window shorter than MIN_WINDOW_MS (smoke processes can be).
 */
export const loadBetween = (from: Counters, to: Counters): { busy?: number; steal?: number } => {
  const busy = windowBusy(from, to);
  if (busy === undefined) return {};
  const steal = hundredths(stealCores(from, to));
  return { busy: hundredths(busy), ...(steal > 0 && { steal }) };
};
/** `loadBetween` since `from` and now: read at a host process's or page's end. */
export const loadSince = (from: Counters): { busy?: number; steal?: number } =>
  loadBetween(from, mark());

/**
 * A round's process (or page) with the most load from others ("engine column group", cores), and
 * whether that load was a burst: more than `busyMax` cores (the run's, config.ts `busyMaxFor`)
 * busy outside the run over its life; a redo's replaced processes left out.
 */
export const peakOf = (
  procs: readonly {
    round: number;
    engine: string;
    column: string;
    group: string;
    busy?: number;
    replaced?: true;
  }[],
  round: number,
  busyMax: number,
): { peak?: { proc: string; busy: number }; burst: boolean } => {
  let peak: { proc: string; busy: number } | undefined;
  // A redo's originals are out of the round: its burst is redone (run.ts redoDue)
  for (const { round: at, engine, column, group, busy, replaced } of procs)
    if (at === round && replaced === undefined && busy !== undefined && busy > (peak?.busy ?? -1))
      peak = { proc: `${engine} ${column} ${group}`, busy };
  return { ...(peak !== undefined && { peak }), burst: (peak?.busy ?? 0) > busyMax };
};

export interface Idle {
  idle: boolean;
  busyOthers: number;
  /** The steal in `busyOthers`, cores (absent in older records). */
  steal?: number;
  foreign: string[];
  /** The CPUs the load was counted on, when not all (watchCpus). */
  cpus?: string;
}

/**
 * The two idle rules over a `seconds` sample (at most `busyMax` cores busy), this run's own
 * processes and scope excluded.
 */
export const idleCheck = async (seconds: number, busyMax = BUSY_MAX): Promise<Idle> => {
  const scope = cgroupDir();
  const from = counters(scope);
  await Bun.sleep(seconds * 1000);
  const to = counters(scope);
  const busy = busyOthers(from, to);
  const foreign = foreignBenches();
  return {
    idle: busy <= busyMax && foreign.length === 0,
    busyOthers: busy,
    steal: hundredths(stealCores(from, to)),
    foreign,
    ...(watched !== undefined && { cpus: watched.text }),
  };
};

export const describeIdle = (
  { busyOthers: busy, foreign, cpus: on }: Pick<Idle, "busyOthers" | "foreign" | "cpus">,
  busyMax = BUSY_MAX,
): string =>
  `${busy.toFixed(2)} cores busy outside this run${on === undefined ? "" : ` on CPUs ${on}`} (max ${busyMax})${foreign.length > 0 ? `; benchmark-like processes:\n  ${foreign.join("\n  ")}` : ""}`;

/**
 * Quiet: this many MIN_WINDOW_MS windows in a row, each at most the threshold. One window lets a
 * steady load just over it through often (the counters step 0.1 core per 100 ms, so on 2 CPUs 0.3
 * cores reads 0.2 or less in about a quarter to half of the windows). Three in a row still let one
 * of random phase through: about 0.3 cores on 2 CPUs in 10-ms slots passed once per 2.4 s at 0.25
 * and once per 22 s at 0.125 (its cells read over config.ts `cleanMaxFor`, and the busy stops,
 * BUSY_CELLS and the gates' IDLE_WAIT_S, end such a run); one in step with the windows (30 ms of
 * every 100) never passed. An idle machine read over 0.25 in 1 of 400 windows (2 and 16 CPUs,
 * 2026-11-27); on 2 CPUs 1.3% of its windows read over 0.125 (2026-11-28; config.ts QUIET_MIN_S).
 */
export const QUIET_WINDOWS = 3;

/** What `waitQuiet` reads: one window's load, the benchmark-like processes, the clock, a pause. */
export interface Probe {
  /** Cores busy outside the run over the next MIN_WINDOW_MS. */
  window: () => Promise<number>;
  foreign: () => string[];
  /** ms */
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}

/** The machine's `Probe`: this run's scope excluded, on the CPUs it watches. */
const machineProbe = (): Probe => {
  const scope = cgroupDir();
  return {
    window: async () => {
      const from = counters(scope);
      await Bun.sleep(MIN_WINDOW_MS);
      return busyOthers(from, counters(scope));
    },
    foreign: foreignBenches,
    now: () => performance.now(),
    sleep: (ms) => Bun.sleep(ms),
  };
};

export interface Quiet {
  quiet: boolean;
  /** Seconds before the quiet windows began; all of it when not quiet. */
  waitedS: number;
  /** The last window's cores busy outside the run. */
  busy: number;
  /** Benchmark-like processes outside the run at the end (`scan` only). */
  foreign: string[];
}

/**
 * Waits for a quiet machine: with `scan`, no benchmark-like process outside the run (scanned once
 * a second while one runs), then QUIET_WINDOWS windows in a row, each at most `busyMax` cores busy
 * outside the run (a timed run's rounds and gates: its clean threshold, config.ts `cleanMaxFor`).
 * A run of windows after the first starts only while at most `maxS` have passed:
 * a quiet machine passes in QUIET_WINDOWS windows whatever `maxS`, and no wait lasts past `maxS`
 * plus those windows.
 */
export const waitQuiet = async (
  busyMax: number,
  maxS: number,
  scan: boolean,
  probe: Probe = machineProbe(),
): Promise<Quiet> => {
  const start = probe.now();
  const since = (): number => (probe.now() - start) / 1000;
  let foreign = scan ? probe.foreign() : [];
  while (foreign.length > 0 && maxS - since() >= 1) {
    // oxlint-disable-next-line no-await-in-loop -- one poll at a time
    await probe.sleep(1000);
    foreign = probe.foreign();
  }
  let streak = 0;
  let from = 0;
  let busy: number | undefined;
  while (foreign.length === 0 && streak < QUIET_WINDOWS) {
    if (streak === 0) {
      from = since();
      // The first run of windows always: the check itself, however long the scan took
      if (from > maxS && busy !== undefined) break;
    }
    // oxlint-disable-next-line no-await-in-loop -- one window at a time
    busy = await probe.window();
    streak = busy <= busyMax ? streak + 1 : 0;
  }
  // A benchmark-like process stayed: one window still, for the record
  busy ??= await probe.window();
  const quiet = streak >= QUIET_WINDOWS;
  return { quiet, waitedS: quiet ? from : since(), busy, foreign };
};

export interface RoundLoad {
  /** Mean and highest per-second cores busy outside the scope. */
  busyMean: number;
  busyMax: number;
  /** Mean and highest per-second cores of steal in them (absent when none, and in older records). */
  stealMean?: number;
  stealMax?: number;
  /** Δ of the scope's cpu.pressure "some" (ms): its tasks waited for a CPU. */
  pressureMs: number;
  tctlMaxC?: number;
  freqMaxMHz?: number;
  contended: boolean;
}

/**
 * One sampler tick from the reading `last` to `now`: the window's load, when it has one, and the
 * reading the next window starts from (a window too short to read grows into the next tick).
 */
export const tickWindow = (
  last: Counters,
  now: Counters,
): { busy?: number; steal?: number; from: Counters } => {
  const busy = windowBusy(last, now);
  return busy === undefined ? { from: last } : { busy, steal: stealCores(last, now), from: now };
};

/**
 * Per-second load sampling for the whole run, cut into rounds by `take`; a round is contended when
 * its mean load from others is over `busyMax` (the run's, config.ts `busyMaxFor`).
 */
export class Sampler {
  public readonly scope = cgroupDir();
  private last = counters(this.scope);
  private start = this.last;
  private busy: number[] = [];
  private steal: number[] = [];
  private tctl = -Infinity;
  private freq = -Infinity;
  private readonly timer: Timer;
  private readonly busyMax: number;

  public constructor(busyMax: number) {
    this.busyMax = busyMax;
    this.timer = setInterval(() => {
      this.tick();
    }, 1000);
  }

  private tick(): void {
    const { busy, steal, from } = tickWindow(this.last, counters(this.scope));
    if (busy !== undefined) this.busy.push(busy);
    if (steal !== undefined) this.steal.push(steal);
    this.last = from;
    if (k10temp !== undefined) this.tctl = Math.max(this.tctl, readNumber(k10temp) / 1000);
    for (let cpu = 0; cpu < THREADS; cpu++) {
      const khz = readNumber(`/sys/devices/system/cpu/cpu${cpu}/cpufreq/cpuinfo_avg_freq`);
      if (Number.isFinite(khz)) this.freq = Math.max(this.freq, khz / 1000);
    }
  }

  /** The load since the previous `take` (or the start). */
  public take(): RoundLoad {
    this.tick();
    const { busy, steal } = this;
    const busyMean = busy.reduce((sum, value) => sum + value, 0) / Math.max(1, busy.length);
    const stealMax = hundredths(Math.max(0, ...steal));
    const stealMean = steal.reduce((sum, value) => sum + value, 0) / Math.max(1, steal.length);
    const load: RoundLoad = {
      busyMean: hundredths(busyMean),
      busyMax: hundredths(Math.max(0, ...busy)),
      ...(stealMax > 0 && { stealMean: hundredths(stealMean), stealMax }),
      pressureMs: Math.round((this.last.pressureUs - this.start.pressureUs) / 1000),
      ...(Number.isFinite(this.tctl) && { tctlMaxC: this.tctl }),
      ...(Number.isFinite(this.freq) && { freqMaxMHz: Math.round(this.freq) }),
      contended: busyMean > this.busyMax,
    };
    this.start = this.last;
    this.busy = [];
    this.steal = [];
    this.tctl = -Infinity;
    this.freq = -Infinity;
    return load;
  }

  public stop(): void {
    clearInterval(this.timer);
  }
}

/** For the record: where the symlinks live. */
export const LOCK_INFO = { lock: LOCK, bin: BIN };
