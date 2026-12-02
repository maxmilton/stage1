// What the machine did while a run timed, read without root and without touching a host (README
// "Machine noise"): per host process at its exit, the CPU it last ran on, its main thread's run
// time and run-queue wait, its huge pages, and the CPU count its engine sees; per round, every
// cpufreq policy (governor, EPP, boost, max/hardware-max frequency), the user manager's slices
// (weight, cpu.idle, effective cpuset), memory pressure and available memory; optionally (`--perf`)
// each bun/node host's effective clock and the package energy per round. Also the preflight rules a
// run prints before timing (warnings first; ok and info lines go to the record).

// sysfs/procfs reads that may be missing on other machines (hence the fallbacks); plural and
// singular names read best
// oxlint-disable node/no-sync oxclippy/similar-names

import { readdirSync, readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import {
  BUSY_CELLS,
  CAP_RATIO_MIN,
  MEM_AVAIL_MIN_PCT,
  MEM_PSI_MAX,
  STEAL_MAX_PCT,
} from "./config.ts";

const read = (path: string): string | undefined => {
  try {
    return readFileSync(path, "utf8").trim();
  } catch {
    return undefined;
  }
};

// ── CPU lists ──

/** A kernel CPU list ("0-5,8-9,12"; systemd also separates by spaces) as CPU numbers. */
export const parseCpuList = (text: string): number[] =>
  text
    .trim()
    .split(/[\s,]+/u)
    .filter(Boolean)
    .flatMap((part) => {
      const [from, to = from] = part.split("-").map(Number);
      if (!Number.isInteger(from) || !Number.isInteger(to) || to < from)
        throw new Error(`Not a CPU list: ${text}`);
      return Array.from({ length: to - from + 1 }, (_, index) => from + index);
    });

/** CPU numbers as a kernel CPU list, ranges joined ("0-5,8-9,12"). */
export const cpuListText = (cpus: Iterable<number>): string => {
  const sorted = [...new Set(cpus)].toSorted((left, right) => left - right);
  const parts: string[] = [];
  for (let at = 0; at < sorted.length;) {
    let end = at;
    while (end + 1 < sorted.length && sorted[end + 1] === sorted[end] + 1) end++;
    parts.push(end === at ? String(sorted[at]) : `${sorted[at]}-${sorted[end]}`);
    at = end + 1;
  }
  return parts.join(",");
};

/**
 * The CPUs a process may run on, from its /proc/<pid>/status text (Cpus_allowed_list: its cgroup's
 * cpuset, any parent slice's included, and its affinity); undefined when the text has none.
 */
export const allowedCpus = (status: string): number[] | undefined => {
  const list = /^Cpus_allowed_list:\s*(?<list>\S+)$/mu.exec(status)?.groups?.["list"];
  return list === undefined ? undefined : parseCpuList(list);
};

/** The online CPUs, and where they were read (`from`, recorded when not ONLINE). */
export interface Online {
  cpus: number[];
  from: string;
}
export const ONLINE = "/sys/devices/system/cpu/online";

/**
 * The online CPUs from what the machine shows: ONLINE's list (`sys`), else, where /sys hides it (a
 * sandbox; an empty file too, as a mask over /dev/null reads), /proc/stat's per-CPU lines (`stat`:
 * the kernel prints one per online CPU), else the CPUs this process may use (`status`), else
 * `parallelism` (availableParallelism) CPUs.
 */
export const onlineOf = (texts: {
  sys?: string | undefined;
  stat?: string | undefined;
  status?: string | undefined;
  parallelism: number;
}): Online => {
  const sys = parseCpuList(texts.sys ?? "");
  if (sys.length > 0) return { cpus: sys, from: ONLINE };
  const lines = [...(texts.stat ?? "").matchAll(/^cpu(?<cpu>\d+)\s/gmu)];
  if (lines.length > 0)
    return { cpus: lines.map(({ groups }) => Number(groups?.["cpu"])), from: "/proc/stat" };
  const allowed = allowedCpus(texts.status ?? "");
  if (allowed !== undefined) return { cpus: allowed, from: "Cpus_allowed_list" };
  return {
    cpus: Array.from({ length: texts.parallelism }, (_, index) => index),
    from: "availableParallelism()",
  };
};

/** The online CPUs now (`onlineOf`). */
export const onlineCpus = (): Online =>
  onlineOf({
    sys: read(ONLINE),
    stat: read("/proc/stat"),
    status: read("/proc/self/status"),
    parallelism: availableParallelism(),
  });

// ── per host process ──

/** A process's /proc texts as read at its exit: stat, schedstat (main thread), smaps_rollup. */
export interface ProcText {
  stat: string;
  schedstat?: string;
  smaps?: string;
}

/** What `hostCovariates` reads from a host's /proc texts. */
export interface HostCovariates {
  /** The CPU it last ran on (/proc/<pid>/stat field 39). */
  cpu: number;
  /** Its main thread's time on a CPU and waiting on a run queue, ms (/proc/<pid>/schedstat). */
  runMs?: number;
  waitMs?: number;
  /** Anonymous memory and the part of it in transparent huge pages, kB (smaps_rollup). */
  anonKB?: number;
  hugeKB?: number;
}

/** /proc/<pid>/stat field `field` (1-based, as proc(5) numbers them; the comm may hold spaces). */
export const statField = (stat: string, field: number): string =>
  stat.slice(stat.lastIndexOf(")") + 2).split(" ")[field - 3];

const kB = (smaps: string, key: string): number | undefined => {
  const value = new RegExp(`^${key}:\\s+(?<kb>\\d+) kB$`, "mu").exec(smaps)?.groups?.["kb"];
  return value === undefined ? undefined : Number(value);
};

export const hostCovariates = ({ stat, schedstat, smaps }: ProcText): HostCovariates => {
  const [run, wait] = schedstat === undefined ? [] : schedstat.trim().split(/\s+/u).map(Number);
  const anon = smaps === undefined ? undefined : kB(smaps, "Anonymous");
  const huge = smaps === undefined ? undefined : kB(smaps, "AnonHugePages");
  return {
    cpu: Number(statField(stat, 39)),
    ...(Number.isFinite(run) && { runMs: Math.round(run / 1e5) / 10 }),
    ...(Number.isFinite(wait) && { waitMs: Math.round(wait / 1e5) / 10 }),
    ...(anon !== undefined && { anonKB: anon }),
    ...(huge !== undefined && { hugeKB: huge }),
  };
};

/** A live process's /proc texts (a page's content process, read before the page closes). */
export const procText = (pid: number): ProcText | undefined => {
  const stat = read(`/proc/${pid}/stat`);
  if (stat === undefined) return undefined;
  const schedstat = read(`/proc/${pid}/schedstat`);
  const smaps = read(`/proc/${pid}/smaps_rollup`);
  return {
    stat,
    ...(schedstat !== undefined && { schedstat }),
    ...(smaps !== undefined && { smaps }),
  };
};

/**
 * `perf stat -x,` output: event -> value (cycles, task-clock in ms, Joules), each event without the
 * modifier perf adds when it may count user space only (`cycles:u` under perf_event_paranoid 2).
 */
export const perfValues = (text: string): Partial<Record<string, number>> => {
  const values: Partial<Record<string, number>> = {};
  for (const line of text.split("\n")) {
    const fields = line.split(",");
    const [value, , event = ""] = fields;
    if (fields.length > 2 && event !== "" && value !== "" && Number.isFinite(Number(value)))
      values[event.replace(/:[a-zA-Z]+$/u, "")] = Number(value);
  }
  return values;
};

/** A host's effective clock, GHz, from its `perf stat -e cycles,task-clock` output. */
export const perfGhz = (text: string): number | undefined => {
  const { cycles, "task-clock": ms } = perfValues(text);
  return cycles === undefined || ms === undefined || ms <= 0
    ? undefined
    : Math.round(cycles / ms / 1e4) / 100;
};

// ── per round ──

/** One cpufreq policy's files as read. */
export interface PolicyText {
  name: string;
  governor?: string | undefined;
  epp?: string | undefined;
  boost?: string | undefined;
  maxKHz?: string | undefined;
  hwMaxKHz?: string | undefined;
}

const CPUFREQ = "/sys/devices/system/cpu/cpufreq";

export const readPolicies = (): PolicyText[] => {
  let names: string[];
  try {
    names = readdirSync(CPUFREQ).filter((name) => /^policy\d+$/u.test(name));
  } catch {
    return [];
  }
  return names
    .toSorted((left, right) => Number(left.slice(6)) - Number(right.slice(6)))
    .map((name) => {
      const at = (file: string): string | undefined => read(`${CPUFREQ}/${name}/${file}`);
      return {
        name,
        governor: at("scaling_governor"),
        epp: at("energy_performance_preference"),
        boost: at("boost"),
        maxKHz: at("scaling_max_freq"),
        hwMaxKHz: at("cpuinfo_max_freq"),
      };
    });
};

/** The policies' values per field: one value, or "value (policies …), value (policies …)". */
export interface FreqState {
  governor: string;
  epp: string;
  /** The global boost file's value, then the policies'. */
  boost: string;
  maxKHz: string;
  /** The lowest scaling_max_freq / cpuinfo_max_freq over the policies (1 = no cap). */
  capRatio?: number;
}

/** Each distinct value with the policies holding it, when they disagree. */
const agreed = (policies: readonly PolicyText[], key: keyof Omit<PolicyText, "name">): string => {
  const holders = new Map<string, string[]>();
  for (const policy of policies) {
    const value = policy[key] ?? "?";
    holders.set(value, [...(holders.get(value) ?? []), policy.name.slice(6)]);
  }
  if (holders.size <= 1) return [...holders.keys()][0] ?? "?";
  return [...holders].map(([value, names]) => `${value} (policies ${names.join(",")})`).join(", ");
};

export const freqState = (policies: readonly PolicyText[], globalBoost?: string): FreqState => {
  const ratios = policies
    .map(({ maxKHz, hwMaxKHz }) => Number(maxKHz) / Number(hwMaxKHz))
    .filter((ratio) => Number.isFinite(ratio) && ratio > 0);
  const perPolicy = policies.some((policy) => policy.boost !== undefined)
    ? agreed(policies, "boost")
    : undefined;
  return {
    governor: agreed(policies, "governor"),
    epp: agreed(policies, "epp"),
    boost: [globalBoost ?? "?", ...(perPolicy === undefined ? [] : [perPolicy])].join(" / "),
    maxKHz: agreed(policies, "maxKHz"),
    ...(ratios.length > 0 && { capRatio: Math.round(Math.min(...ratios) * 1000) / 1000 }),
  };
};

/** The user manager's cgroup dir (…/user@<uid>.service) in a /proc/<pid>/cgroup text. */
export const managerOf = (cgroup: string): string | undefined => {
  const parts = (cgroup.trim().split("::")[1] ?? "").split("/");
  const at = parts.findIndex((part) => /^user@\d+\.service$/u.test(part));
  return at === -1 ? undefined : `/sys/fs/cgroup${parts.slice(0, at + 1).join("/")}`;
};

/** This process's user manager dir: its own cgroup's, else the login user's. */
export const managerDir = (): string => {
  const uid = process.getuid?.() ?? 0;
  return (
    managerOf(read("/proc/self/cgroup") ?? "")
    ?? `/sys/fs/cgroup/user.slice/user-${uid}.slice/user@${uid}.service`
  );
};

/** The top-level slices in the user manager's cgroup dir now, name -> dir. */
export const presentSlices = (manager = managerDir()): Record<string, string> => {
  try {
    return Object.fromEntries(
      readdirSync(manager)
        .filter((name) => name.endsWith(".slice"))
        .map((name) => [name, `${manager}/${name}`]),
    );
  } catch {
    return {};
  }
};

/** A slice's cgroup: CPU weight, cpu.idle, effective cpuset. */
export interface SliceState {
  weight?: string;
  idle?: string;
  cpus?: string;
}

export const sliceState = (dir: string): SliceState => {
  const fields = {
    weight: read(`${dir}/cpu.weight`),
    idle: read(`${dir}/cpu.idle`),
    cpus: read(`${dir}/cpuset.cpus.effective`),
  };
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
};

/** /proc/pressure/memory's "some avg10" (% of the last 10 s some task stalled on memory). */
export const memPsi10 = (text: string): number | undefined => {
  const value = /^some\s.*\bavg10=(?<avg10>[\d.]+)/mu.exec(text)?.groups?.["avg10"];
  return value === undefined ? undefined : Number(value);
};

/** MemAvailable as a % of MemTotal (/proc/meminfo). */
export const memAvailPct = (text: string): number | undefined => {
  const total = /^MemTotal:\s+(?<kb>\d+)/mu.exec(text)?.groups?.["kb"];
  const available = /^MemAvailable:\s+(?<kb>\d+)/mu.exec(text)?.groups?.["kb"];
  return total === undefined || available === undefined
    ? undefined
    : Math.round((Number(available) / Number(total)) * 1000) / 10;
};

/** The machine per round: frequency policies, the user manager's slices, memory. */
export interface MachineState extends FreqState {
  slices: Record<string, SliceState>;
  memPsi10?: number;
  memAvailPct?: number;
}

/** The state now; `slices` are the user manager's slice dirs by name. */
export const machineState = (slices: Readonly<Record<string, string>>): MachineState => {
  const psi = memPsi10(read("/proc/pressure/memory") ?? "");
  const avail = memAvailPct(read("/proc/meminfo") ?? "");
  return {
    ...freqState(readPolicies(), read(`${CPUFREQ}/boost`)),
    slices: Object.fromEntries(
      Object.entries(slices).map(([name, dir]) => [name, sliceState(dir)]),
    ),
    ...(psi !== undefined && { memPsi10: psi }),
    ...(avail !== undefined && { memAvailPct: avail }),
  };
};

/** The frequency fields of `state` that differ from `first`'s: "epp performance -> power". */
export const freqChanges = (first: FreqState, state: FreqState): string[] =>
  (["governor", "epp", "boost", "maxKHz"] as const)
    .filter((key) => state[key] !== first[key])
    .map((key) => `${key} ${first[key]} -> ${state[key]}`);

// ── timers ──

export interface Timer {
  unit: string;
  /** When it next fires, ms since the epoch. */
  nextMs: number;
  scope: "user" | "system";
}

/**
 * `systemctl [--user] list-timers --all -o json`: each timer's next elapse ("next", µs); undefined
 * for output that is no JSON list (an older systemctl).
 */
export const parseTimers = (json: string, scope: Timer["scope"]): Timer[] | undefined => {
  let rows: unknown;
  try {
    rows = JSON.parse(json);
  } catch {
    return undefined;
  }
  if (!Array.isArray(rows)) return undefined;
  return rows.flatMap((row: { unit?: unknown; next?: unknown }) =>
    typeof row.unit === "string" && typeof row.next === "number" && row.next > 0
      ? [{ unit: row.unit, nextMs: row.next / 1000, scope }]
      : [],
  );
};

/** The user and system timers, and the scopes whose timers could not be read. */
export const readTimers = (): { timers: Timer[]; unread: Timer["scope"][] } => {
  const timers: Timer[] = [];
  const unread: Timer["scope"][] = [];
  for (const scope of ["user", "system"] as const) {
    const out = Bun.spawnSync(
      ["systemctl", ...(scope === "user" ? ["--user"] : []), "list-timers", "--all", "-o", "json"],
      { stderr: "ignore" },
    );
    const parsed = out.exitCode === 0 ? parseTimers(out.stdout.toString(), scope) : undefined;
    if (parsed === undefined) unread.push(scope);
    else timers.push(...parsed);
  }
  return { timers, unread };
};

// ── preflight ──

export interface Preflight {
  level: "warn" | "ok" | "info";
  text: string;
}

export interface PreflightInput {
  freq: FreqState;
  platformProfile?: string;
  /** The run declares a frequency cap or boost off (--capped): a low cap ratio is no warning. */
  capped: boolean;
  memPsi10?: number;
  memAvailPct?: number;
  /**
   * The start's idle reading: cores busy outside the run on the CPUs it watches, and the steal in
   * them (a VM's host running others on its CPUs); the run's clean threshold (config.ts
   * `cleanMaxFor`).
   */
  idle: { busy: number; cpus: string; steal?: number; cleanMax: number };
  timers: readonly Timer[];
  /** The scopes whose timers could not be read (readTimers). */
  timersUnread?: readonly Timer["scope"][];
  /** The run's planned window, ms since the epoch. */
  window: { fromMs: number; toMs: number };
  /** CPUs the run may use (its scope's cpuset and its affinity), and the machine's online CPUs. */
  scopeCpus: number;
  online: number;
  pin?: string;
  /** Tree accounting (config.ts BENCH_ACCOUNTING=tree): no scope, so no memory cap. */
  tree?: boolean;
  /** A killed command's leftovers, stopped at this start (lock.ts `stopLeftovers`). */
  stopped?: readonly string[];
}

const disagrees = (value: string): boolean => value.includes("(policies");

/** One frequency field's line: a warning when policies disagree, or the boost file is `apart`. */
const freqLine = (name: string, value: string, apart = false): Preflight => {
  const why = apart ? ": the global boost file and the policies disagree" : "";
  return disagrees(value)
    ? { level: "warn", text: `${name} ${value}: policies disagree` }
    : { level: apart ? "warn" : "ok", text: `${name} ${value}${why}` };
};

/** The governor, EPP and boost lines: policies that disagree, or a global boost file apart. */
const freqLines = (freq: FreqState): Preflight[] => {
  // boost is "global / policies": the global file can differ from policies that agree
  const [global, policies = global] = freq.boost.split(" / ");
  return [
    freqLine("governor", freq.governor),
    freqLine("EPP", freq.epp),
    freqLine("boost", freq.boost, global !== "?" && global !== policies),
  ];
};

const minutes = (ms: number): number => ms / 60_000;

/** The timer lines: each due inside the window (warnings), or none, and timers not read. */
const timerLines = ({ timers, timersUnread = [], window }: PreflightInput): Preflight[] => {
  const due = timers.filter(({ nextMs }) => nextMs >= window.fromMs && nextMs <= window.toMs);
  return [
    ...due.map(({ unit, nextMs, scope }): Preflight => ({
      level: "warn",
      text: `${scope} timer ${unit} fires in ${minutes(nextMs - window.fromMs).toFixed(1)} min, inside the run's ${minutes(window.toMs - window.fromMs).toFixed(0)}-min window`,
    })),
    ...(timersUnread.length === 0
      ? []
      : [
          {
            level: "info" as const,
            text: `${timersUnread.join(" and ")} timers unreadable (systemctl list-timers -o json failed or is unsupported): not checked`,
          },
        ]),
    ...(due.length === 0 && timersUnread.length < 2
      ? [
          {
            level: "ok" as const,
            text: `no timer fires in the run's window (${timers.length} timers)`,
          },
        ]
      : []),
  ];
};

/** The preflight lines, warnings first. */
export const preflight = (input: PreflightInput): Preflight[] => {
  const { freq } = input;
  const lines: Preflight[] = freqLines(freq);
  const add = (warn: boolean, text: string, okLevel: Preflight["level"] = "ok"): void => {
    lines.push({ level: warn ? "warn" : okLevel, text });
  };
  if (input.platformProfile !== undefined)
    lines.push({ level: "info", text: `platform profile ${input.platformProfile}` });
  if (freq.capRatio !== undefined) {
    const low = freq.capRatio < CAP_RATIO_MIN;
    const text = `scaling_max_freq / cpuinfo_max_freq ${freq.capRatio} (lowest policy)`;
    if (low && input.capped) lines.push({ level: "info", text: `${text}: a declared cap` });
    else add(low, low ? `${text}: capped below the hardware maximum (--capped declares it)` : text);
  }
  if (input.memPsi10 !== undefined)
    add(input.memPsi10 > MEM_PSI_MAX, `memory pressure avg10 ${input.memPsi10}%`);
  if (input.memAvailPct !== undefined)
    add(input.memAvailPct < MEM_AVAIL_MIN_PCT, `memory available ${input.memAvailPct}%`);
  const unclean = input.idle.busy > input.idle.cleanMax;
  add(
    unclean,
    `${input.idle.busy.toFixed(2)} cores busy outside the run on ${input.idle.cpus === "all" ? "all CPUs" : `CPUs ${input.idle.cpus}`} (clean at most ${input.idle.cleanMax}${unclean ? `: a cell whose process reads like this is left out, and more than half of the last ${BUSY_CELLS} timed cells left out stop a timed run` : ""})`,
  );
  if (input.idle.steal !== undefined) {
    const pct = (input.idle.steal / input.scopeCpus) * 100;
    add(
      pct > STEAL_MAX_PCT,
      `steal ${pct.toFixed(1)}% of the run's ${input.scopeCpus} CPUs at the start${pct > STEAL_MAX_PCT ? ": the VM's host runs others on them (counted as load from others)" : ""}`,
    );
  }
  lines.push(...timerLines(input));
  const shrunk = input.scopeCpus < input.online;
  add(
    shrunk,
    shrunk
      ? `the run may use ${input.scopeCpus} of ${input.online} CPUs${input.pin === undefined ? " (a restricted parent slice or CPU affinity)" : ` (--pin=${input.pin})`}: the engines see ${input.scopeCpus}, so their JIT and GC thread pools shrink`
      : `the run may use all ${input.online} CPUs`,
  );
  if (input.tree)
    add(
      true,
      'tree accounting (BENCH_ACCOUNTING=tree): no memory cap, so a run that grows takes the machine\'s memory and swap (bench/METHODOLOGY.md "Tree accounting")',
    );
  for (const text of input.stopped ?? []) add(true, text);
  return lines.toSorted(
    (left, right) => Number(right.level === "warn") - Number(left.level === "warn"),
  );
};
