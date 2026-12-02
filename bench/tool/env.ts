// Environment snapshot for run records (every field readable without root): CPU, frequency driver,
// governor, EPP, boost, power profile, ananicy, Tctl, load, pressure, memory, cgroup, virtualization
// (systemd-detect-virt, container markers: recorded only), and this process's nice/policy; plus git
// provenance.
//   bun bench/tool/bench.ts env [--json]
// sysfs/procfs reads that may be missing on other machines (hence the fallbacks); `vars` records env
// oxlint-disable node/no-sync node/no-process-env

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { cpus, hostname, loadavg, release } from "node:os";
import { sha } from "./bundle.ts";
import type { Git, RunRecord } from "./record.ts";
import type { ColumnSources } from "./suite.ts";

const read = (path: string): string | undefined => {
  try {
    return readFileSync(path, "utf8").trim();
  } catch {
    return undefined;
  }
};
/** A command's stdout, trimmed; undefined when it fails or is not installed (`any`: any exit code). */
const run = (argv: string[], any = false): string | undefined => {
  try {
    const out = Bun.spawnSync(argv, { stderr: "ignore" });
    return out.exitCode === 0 || any ? out.stdout.toString().trim() : undefined;
  } catch {
    // Bun throws for an executable not on PATH (powerprofilesctl on a server, a container)
    return undefined;
  }
};
const CPU = "/sys/devices/system/cpu";
const THREADS = cpus().length;
const perCpu = (file: string): string[] =>
  Array.from({ length: THREADS }, (_, index) => read(`${CPU}/cpu${index}/${file}`) ?? "?");
const uniq = (values: string[]): string => [...new Set(values)].join(",");
const tctl = (): number | undefined => {
  for (let index = 0; index < 16; index++) {
    const dir = `/sys/class/hwmon/hwmon${index}`;
    if (read(`${dir}/name`) === "k10temp") return Number(read(`${dir}/temp1_input`)) / 1000;
  }
  return undefined;
};
const psi = (): { total: number; avg10: number } => {
  const groups = /avg10=(?<avg10>[\d.]+).*total=(?<total>\d+)/u.exec(
    read("/proc/pressure/cpu") ?? "",
  )?.groups;
  return {
    total: Number(groups?.["total"] ?? Number.NaN),
    avg10: Number(groups?.["avg10"] ?? Number.NaN),
  };
};

/** HEAD, changed paths and a hash of the tracked diff of the git tree at `dir`. */
export const git = (dir: string): Git => {
  const shaOut = run(["git", "-C", dir, "rev-parse", "--short=12", "HEAD"]);
  const status = run(["git", "-C", dir, "status", "--porcelain"]);
  const dirty = status === undefined ? undefined : status.split("\n").filter(Boolean).length;
  const diff = run(["git", "-C", dir, "diff", "HEAD"]);
  return {
    dir,
    ...(shaOut !== undefined && { sha: shaOut }),
    ...(dirty !== undefined && { dirty }),
    ...(diff !== undefined && diff !== "" && { diff: sha(diff) }),
  };
};

/** Resolve git facts once per tree even if several columns and twins use it. */
export const columnProvenance = (
  sources: ColumnSources,
): NonNullable<RunRecord["columnSources"]> => {
  const trees = Object.fromEntries(
    [...new Set(Object.values(sources).map((column) => column.root))].map((root) => [
      root,
      git(root),
    ]),
  );
  return Object.fromEntries(
    Object.entries(sources).map(([label, column]) => [
      label,
      { ...column, git: trees[column.root] },
    ]),
  );
};

/**
 * A hash of every file under `dirs` (relative path and content; `*.test.ts` left out): the tool's
 * and a suite's own code, tracked or not. `git` misses untracked files and uncommitted edits'
 * content: records of untracked code from before and after a host fix once carried the same git
 * provenance.
 */
export const codeHash = (trees: readonly string[]): string => {
  const hash = createHash("sha256");
  for (const root of trees) {
    for (const name of readdirSync(root, { recursive: true, encoding: "utf8" }).toSorted()) {
      const path = `${root}/${name}`;
      if (!name.endsWith(".test.ts") && statSync(path).isFile())
        hash.update(`${name}\0`).update(readFileSync(path)).update("\0");
    }
  }
  return hash.digest("hex").slice(0, 12);
};

/**
 * The orchestrator's engine-relevant environment variables (BENCH_* changes the tool; CHROMIUM the
 * browser): recorded, so a run's inputs are on file. Hosts never see them (config.ts HOST_ENV).
 */
const VARS =
  /^(?:NODE_|BUN_|V8_|JSC_|UV_|MALLOC|LD_PRELOAD|LD_LIBRARY_PATH|CHROMIUM|PLAYWRIGHT_|BENCH_)/u;
/** Names whose values a record never holds (NODE_AUTH_TOKEN, PLAYWRIGHT_SERVICE_ACCESS_TOKEN, …). */
const SECRET = /TOKEN|SECRET|PASS|KEY|AUTH|CRED/iu;
/** A URL's user info (`https://user:token@host`), in any value. */
const USERINFO = /(?<=:\/\/)[^\s/@]+@/gu;
/**
 * What a record keeps of `all`: the VARS variables, a secret-like name's value as "(set)", and any
 * URL's user info as "(set)@" (BUN_CONFIG_REGISTRY=https://user:token@host/).
 */
export const recordedVars = (
  all: Readonly<Record<string, string | undefined>>,
): Record<string, string> =>
  Object.fromEntries(
    Object.entries(all).flatMap(([name, value]) => {
      if (value === undefined || !VARS.test(name)) return [];
      return [[name, SECRET.test(name) ? "(set)" : value.replaceAll(USERINFO, "(set)@")]];
    }),
  );

/** What moves between the start and end of a run. */
export const envEnd = (): Record<string, unknown> => ({
  tctlC: tctl(),
  loadavg: loadavg().map((value) => Math.round(value * 100) / 100),
  psiCpuSomeUs: psi().total,
  psiCpuAvg10: psi().avg10,
});

export const env = (): Record<string, unknown> => {
  const meminfo: Record<string, number> = {};
  for (const { groups } of (read("/proc/meminfo") ?? "").matchAll(/^(?<key>\w+):\s+(?<kb>\d+)/gmu))
    if (groups !== undefined) meminfo[groups["key"]] = Number(groups["kb"]) / 1_048_576;
  const cgroup = (read("/proc/self/cgroup") ?? "").split("::")[1] ?? "";
  const stat = read("/proc/self/stat") ?? "";
  const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  return {
    host: hostname(),
    kernel: release(),
    cmdline: read("/proc/cmdline"),
    cpu: cpus()[0]?.model,
    threads: THREADS,
    smt: read(`${CPU}/smt/control`),
    driver: uniq(perCpu("cpufreq/scaling_driver")),
    pstate: read(`${CPU}/amd_pstate/status`) ?? read(`${CPU}/intel_pstate/status`),
    governor: uniq(perCpu("cpufreq/scaling_governor")),
    epp: uniq(perCpu("cpufreq/energy_performance_preference")),
    boost: read(`${CPU}/cpufreq/boost`) ?? read(`${CPU}/intel_pstate/no_turbo`),
    maxKHz: uniq(perCpu("cpufreq/scaling_max_freq")),
    prefcore: perCpu("cpufreq/amd_pstate_prefcore_ranking").join(" "),
    isolated: read(`${CPU}/isolated`) ?? null,
    powerProfile: run(["powerprofilesctl", "get"]),
    ananicy: run(["systemctl", "is-active", "ananicy-cpp"]) ?? "inactive",
    thp: read("/sys/kernel/mm/transparent_hugepage/enabled"),
    aslr: read("/proc/sys/kernel/randomize_va_space"),
    ...envEnd(),
    memAvailGiB: Math.round((meminfo["MemAvailable"] ?? 0) * 10) / 10,
    swapUsedGiB: Math.round(((meminfo["SwapTotal"] ?? 0) - (meminfo["SwapFree"] ?? 0)) * 10) / 10,
    cgroup,
    cgroupCpuWeight: read(`/sys/fs/cgroup${cgroup}/cpu.weight`),
    cgroupCpus: read(`/sys/fs/cgroup${cgroup}/cpuset.cpus.effective`),
    cgroupMemoryMax: read(`/sys/fs/cgroup${cgroup}/memory.max`),
    // "none" when on bare metal (exit 1); undefined without systemd
    virt: run(["systemd-detect-virt"], true),
    container: ["/run/.containerenv", "/.dockerenv"].filter((path) => existsSync(path)),
    self: { comm: read("/proc/self/comm"), nice: Number(fields[16]), policy: Number(fields[38]) },
    vars: recordedVars(process.env),
  };
};

/** One line of the snapshot (`bench.ts env`). */
export const envLine = (snapshot: Record<string, unknown>): string => {
  const self = snapshot["self"] as { comm: string; nice: number; policy: number };
  return [
    snapshot["host"],
    snapshot["cpu"],
    `${String(snapshot["threads"])}t smt=${String(snapshot["smt"])}`,
    `${String(snapshot["driver"])}/${String(snapshot["pstate"])}`,
    `gov=${String(snapshot["governor"])} epp=${String(snapshot["epp"])} boost=${String(snapshot["boost"])}`,
    `profile=${String(snapshot["powerProfile"])} ananicy=${String(snapshot["ananicy"])}`,
    `tctl=${String(snapshot["tctlC"])}°C load=${String(snapshot["loadavg"])} psi10=${String(snapshot["psiCpuAvg10"])}`,
    `virt=${String(snapshot["virt"])}${(snapshot["container"] as string[]).length > 0 ? " container" : ""}`,
    `self=${self.comm} nice=${self.nice} policy=${self.policy}`,
    `cg=${String(snapshot["cgroup"]).split("/").at(-1)}`,
  ].join(" ");
};
