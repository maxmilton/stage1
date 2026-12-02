// What a run reads about the machine (machine.ts) from recorded /proc and /sys text: CPU lists, a
// host's covariates at exit, perf's output, the cpufreq policies, memory, timers, and the preflight
// rules; and the per-CPU load counting the idle rule uses under --pin (lock.ts).
//   cd bench && flock ~/.cache/stage1-bench.lock bun test tool

import { describe, expect, test } from "bun:test";
import { cpuTicks } from "./lock.ts";
import {
  allowedCpus,
  cpuListText,
  freqChanges,
  freqState,
  hostCovariates,
  managerOf,
  memAvailPct,
  memPsi10,
  ONLINE,
  onlineOf,
  parseCpuList,
  parseTimers,
  perfGhz,
  type PolicyText,
  preflight,
  type PreflightInput,
  statField,
} from "./machine.ts";

// A /proc/<pid>/stat line recorded on Linux 7.3, its comm changed to hold a space and a ")"
// (proc(5): field 39 is the CPU last run on, here 14)
const STAT =
  "224071 (bench bun) x) R 224070 224071 224070 0 -1 4194304 90 0 0 0 0 0 0 0 16 -4 1 0 1228442 8081408 1474 18446744073709551615 94012492161024 94012492200273 140728776674832 0 0 0 0 0 0 0 0 0 17 14 0 0 0 0 0 94012492216816 94012492218596 94012877312000 140728776680287 140728776680307 140728776680307 140728776683499 0";
const SMAPS = `55d0c0000000-7ffd5b5f9000 ---p 00000000 00:00 0                          [rollup]
Rss:              290816 kB
Pss:              280000 kB
Anonymous:        262144 kB
AnonHugePages:     47104 kB
Swap:                  0 kB`;

describe("parseCpuList", () => {
  test("reads ranges and single CPUs", () => {
    expect.assertions(1);
    expect(parseCpuList("0-2,6,10-11")).toEqual([0, 1, 2, 6, 10, 11]);
  });
  test("reads systemd's space-separated lists", () => {
    expect.assertions(1);
    expect(parseCpuList("0-1 4")).toEqual([0, 1, 4]);
  });
  test("rejects a reversed range", () => {
    expect.assertions(1);
    expect(() => parseCpuList("5-3")).toThrow("Not a CPU list");
  });
});

describe("cpuListText", () => {
  test("joins consecutive CPUs into ranges, sorted", () => {
    expect.assertions(1);
    expect(cpuListText([12, 0, 1, 2, 3, 4, 5, 8, 9, 13, 14, 15])).toBe("0-5,8-9,12-15");
  });
});

describe("hostCovariates", () => {
  test("reads the CPU last run on from stat field 39, past a comm holding spaces and parens", () => {
    expect.assertions(1);
    expect(hostCovariates({ stat: STAT }).cpu).toBe(14);
  });
  test("reads the main thread's run time and run-queue wait from schedstat (ns to ms)", () => {
    expect.assertions(1);
    const { runMs, waitMs } = hostCovariates({ stat: STAT, schedstat: "415327193 34045000 7\n" });
    expect([runMs, waitMs]).toEqual([415.3, 34]);
  });
  test("reads anonymous memory and its huge pages from smaps_rollup", () => {
    expect.assertions(1);
    const { anonKB, hugeKB } = hostCovariates({ stat: STAT, smaps: SMAPS });
    expect([anonKB, hugeKB]).toEqual([262_144, 47_104]);
  });
  test("leaves out what a text it lacks would give", () => {
    expect.assertions(1);
    expect(Object.keys(hostCovariates({ stat: STAT }))).toEqual(["cpu"]);
  });
});

describe("statField", () => {
  test("numbers fields as proc(5) does: 22 is the start time", () => {
    expect.assertions(1);
    expect(statField(STAT, 22)).toBe("1228442");
  });
});

describe("perfGhz", () => {
  test("is cycles per task-clock µs from perf stat -x, output", () => {
    expect.assertions(1);
    const text =
      "# started on Fri Nov 27\n\n4612000000,,cycles,1000000000,100.00,,\n1000.00,msec,task-clock,1000000000,100.00,,\n";
    expect(perfGhz(text)).toBe(4.61);
  });
  test("is undefined when a counter is not supported", () => {
    expect.assertions(1);
    expect(
      perfGhz("<not supported>,,cycles,0,100.00,,\n0.53,msec,task-clock,527589,100.00,,"),
    ).toBeUndefined();
  });
  test("reads the user-space-only events perf names under perf_event_paranoid 2", () => {
    expect.assertions(1);
    expect(
      perfGhz(
        "4612000000,,cycles:u,1000000000,100.00,,\n1000.00,msec,task-clock:u,1000000000,100.00,,",
      ),
    ).toBe(4.61);
  });
});

describe("allowedCpus", () => {
  // /proc/<pid>/status lines recorded on Linux 7.3, a process restricted to 8 of 16 CPUs
  const STATUS =
    "Name:\tbench-bun\nCpus_allowed:\t00ff\nCpus_allowed_list:\t0-7\nMems_allowed:\t1\n";
  test("reads the CPUs a process may run on from Cpus_allowed_list", () => {
    expect.assertions(1);
    expect(allowedCpus(STATUS)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });
  test("is undefined for a text without the line", () => {
    expect.assertions(1);
    expect(allowedCpus("Name:\tbench-bun\n")).toBeUndefined();
  });
});

describe("onlineOf", () => {
  // /proc/stat lines recorded on Linux 7.3, cpu2's line removed as an offline CPU's is
  const PROC_STAT =
    "cpu  9162197 1038602 1108024 134987426 44649962 154704 70392 0 0 0\ncpu0 513276 28821 82733 7149970 4125978 11259 21826 0 0 0\ncpu1 486041 23805 63800 10132473 1251267 5899 6518 0 0 0\ncpu3 388661 15306 65346 6703671 4768670 7203 5886 0 0 0\nintr 1 2 3\nctxt 4\n";
  test("reads /sys/devices/system/cpu/online when it is readable", () => {
    expect.assertions(1);
    expect(onlineOf({ sys: "0-1", stat: PROC_STAT, parallelism: 9 })).toEqual({
      cpus: [0, 1],
      from: ONLINE,
    });
  });
  // Regression: a sandbox that hid /sys (a Kata VM, 9 CPUs) read as 1 CPU: 0.0625 cores clean
  test("reads the per-CPU lines of /proc/stat when /sys hides the online list", () => {
    expect.assertions(1);
    expect(onlineOf({ stat: PROC_STAT, parallelism: 9 })).toEqual({
      cpus: [0, 1, 3],
      from: "/proc/stat",
    });
  });
  // An online file masked by /dev/null reads empty: 0 CPUs would leave every cell unclean
  test("reads the per-CPU lines of /proc/stat when the online list is empty", () => {
    expect.assertions(1);
    expect(onlineOf({ sys: "", stat: PROC_STAT, parallelism: 9 })).toEqual({
      cpus: [0, 1, 3],
      from: "/proc/stat",
    });
  });
  test("reads the CPUs the process may use when /proc/stat has no per-CPU line", () => {
    expect.assertions(1);
    expect(
      onlineOf({
        stat: "cpu  1 2 3 4 5 6 7 0 0 0\n",
        status: "Name:\tbench-bun\nCpus_allowed_list:\t0-3\n",
        parallelism: 9,
      }),
    ).toEqual({ cpus: [0, 1, 2, 3], from: "Cpus_allowed_list" });
  });
  test("counts availableParallelism's CPUs when nothing lists them", () => {
    expect.assertions(1);
    expect(onlineOf({ parallelism: 3 })).toEqual({
      cpus: [0, 1, 2],
      from: "availableParallelism()",
    });
  });
});

const policy = (name: string, fields: Partial<PolicyText> = {}): PolicyText => ({
  name,
  governor: "performance",
  epp: "performance",
  boost: "1",
  maxKHz: "4830600",
  hwMaxKHz: "4830600",
  ...fields,
});

describe("freqState", () => {
  test("gives one value per field when every policy agrees", () => {
    expect.assertions(1);
    expect(freqState([policy("policy0"), policy("policy1")], "1")).toEqual({
      governor: "performance",
      epp: "performance",
      boost: "1 / 1",
      maxKHz: "4830600",
      capRatio: 1,
    });
  });
  test("names the policies holding each value when they disagree", () => {
    expect.assertions(1);
    const state = freqState([policy("policy0"), policy("policy1", { epp: "power" })], "1");
    expect(state.epp).toBe("performance (policies 0), power (policies 1)");
  });
  test("gives the lowest scaling_max_freq / cpuinfo_max_freq", () => {
    expect.assertions(1);
    const state = freqState([policy("policy0"), policy("policy1", { maxKHz: "4000000" })], "1");
    expect(state.capRatio).toBe(0.828);
  });
});

describe("freqChanges", () => {
  test("names each frequency field that changed since the first round", () => {
    expect.assertions(1);
    const first = freqState([policy("policy0")], "1");
    const later = freqState([policy("policy0", { boost: "0", maxKHz: "3200000" })], "0");
    expect(freqChanges(first, later)).toEqual([
      "boost 1 / 1 -> 0 / 0",
      "maxKHz 4830600 -> 3200000",
    ]);
  });
});

describe("memory", () => {
  test("memPsi10 reads the some line's avg10", () => {
    expect.assertions(1);
    expect(
      memPsi10(
        "some avg10=0.25 avg60=0.10 avg300=0.00 total=4378\nfull avg10=0.12 avg60=0.00 avg300=0.00 total=4313",
      ),
    ).toBe(0.25);
  });
  test("memAvailPct is MemAvailable as a % of MemTotal", () => {
    expect.assertions(1);
    expect(
      memAvailPct(
        "MemTotal:       32555696 kB\nMemFree:        16334928 kB\nMemAvailable:   25566100 kB\n",
      ),
    ).toBe(78.5);
  });
});

describe("parseTimers", () => {
  // Recorded from systemd 262's `systemctl --user list-timers --all -o json` ("next": µs)
  const JSON_TEXT =
    '[{"next":1795737720000000,"left":1795737720000000,"last":1795734156079303,"passed":10401081322,"unit":"git-maintenance@hourly.timer","activates":"git-maintenance@hourly.service"},{"next":0,"left":0,"last":0,"passed":0,"unit":"never.timer","activates":"never.service"}]';
  test("gives each timer's next elapse in ms, without timers that never fire", () => {
    expect.assertions(1);
    expect(parseTimers(JSON_TEXT, "user")).toEqual([
      { unit: "git-maintenance@hourly.timer", nextMs: 1_795_737_720_000, scope: "user" },
    ]);
  });
  test("is undefined for output that is not JSON (an older systemctl): no timer read", () => {
    expect.assertions(1);
    expect(parseTimers("NEXT LEFT LAST PASSED UNIT ACTIVATES", "system")).toBeUndefined();
  });
});

/** A quiet machine's preflight input; `change` overrides it. */
const input = (change: Partial<PreflightInput> = {}): PreflightInput => ({
  freq: freqState([policy("policy0"), policy("policy1")], "1"),
  capped: false,
  memPsi10: 0,
  memAvailPct: 78,
  idle: { busy: 0.1, cpus: "all", cleanMax: 0.5 },
  timers: [],
  window: { fromMs: 1_000_000, toMs: 1_000_000 + 20 * 60_000 },
  scopeCpus: 16,
  online: 16,
  ...change,
});
const warnings = (change: Partial<PreflightInput>): string[] =>
  preflight(input(change))
    .filter(({ level }) => level === "warn")
    .map(({ text }) => text);

describe("preflight", () => {
  test("warns about nothing on a quiet machine", () => {
    expect.assertions(1);
    expect(warnings({})).toEqual([]);
  });
  test("warns when policies disagree on EPP", () => {
    expect.assertions(1);
    const freq = freqState([policy("policy0"), policy("policy1", { epp: "balance_power" })], "1");
    expect(warnings({ freq })).toEqual([
      "EPP performance (policies 0), balance_power (policies 1): policies disagree",
    ]);
  });
  test("warns when a policy's max frequency is under 99.5% of the hardware's", () => {
    expect.assertions(1);
    const freq = freqState([policy("policy0", { maxKHz: "4800000" })], "1");
    expect(warnings({ freq })).toHaveLength(1);
  });
  test("does not warn about a frequency cap the run declares", () => {
    expect.assertions(1);
    const freq = freqState([policy("policy0", { maxKHz: "4000000" })], "1");
    expect(warnings({ freq, capped: true })).toEqual([]);
  });
  test("warns that tree accounting runs without a memory cap", () => {
    expect.assertions(1);
    expect(warnings({ tree: true })).toEqual([
      'tree accounting (BENCH_ACCOUNTING=tree): no memory cap, so a run that grows takes the machine\'s memory and swap (bench/METHODOLOGY.md "Tree accounting")',
    ]);
  });
  test("warns about memory pressure above 0.1% avg10", () => {
    expect.assertions(1);
    expect(warnings({ memPsi10: 0.5 })).toEqual(["memory pressure avg10 0.5%"]);
  });
  test("warns when under 10% of memory is available", () => {
    expect.assertions(1);
    expect(warnings({ memAvailPct: 8.2 })).toEqual(["memory available 8.2%"]);
  });
  test("warns when steal takes over 2% of the run's CPUs at the start", () => {
    expect.assertions(1);
    expect(
      warnings({
        idle: { busy: 0.1, cpus: "all", steal: 0.05, cleanMax: 0.125 },
        scopeCpus: 2,
        online: 2,
      }),
    ).toEqual([
      "steal 2.5% of the run's 2 CPUs at the start: the VM's host runs others on them (counted as load from others)",
    ]);
  });
  test("does not warn about steal of 2% or less", () => {
    expect.assertions(1);
    expect(
      warnings({
        idle: { busy: 0.1, cpus: "all", steal: 0.04, cleanMax: 0.125 },
        scopeCpus: 2,
        online: 2,
      }),
    ).toEqual([]);
  });
  test("warns when the CPUs the run watches are busy", () => {
    expect.assertions(1);
    expect(warnings({ idle: { busy: 1.5, cpus: "6-7,10-11", cleanMax: 0.5 } })).toEqual([
      "1.50 cores busy outside the run on CPUs 6-7,10-11 (clean at most 0.5: a cell whose process reads like this is left out, and more than half of the last 20 timed cells left out stop a timed run)",
    ]);
  });
  // A 4-CPU VM: 0.3 cores pass the start's loud threshold (0.5) but leave every cell out
  test("warns when the load reads over the clean threshold, under the loud one", () => {
    expect.assertions(1);
    expect(
      warnings({ idle: { busy: 0.3, cpus: "all", cleanMax: 0.25 }, scopeCpus: 4, online: 4 }),
    ).toEqual([
      "0.30 cores busy outside the run on all CPUs (clean at most 0.25: a cell whose process reads like this is left out, and more than half of the last 20 timed cells left out stop a timed run)",
    ]);
  });
  test("does not warn about a load at the clean threshold", () => {
    expect.assertions(1);
    expect(
      warnings({ idle: { busy: 0.25, cpus: "all", cleanMax: 0.25 }, scopeCpus: 4, online: 4 }),
    ).toEqual([]);
  });
  test("warns about a timer that fires inside the run's window", () => {
    expect.assertions(1);
    const timers = [
      {
        unit: "git-maintenance@hourly.timer",
        nextMs: 1_000_000 + 12 * 60_000,
        scope: "user" as const,
      },
    ];
    expect(warnings({ timers })).toEqual([
      "user timer git-maintenance@hourly.timer fires in 12.0 min, inside the run's 20-min window",
    ]);
  });
  test("does not warn about a timer after the window", () => {
    expect.assertions(1);
    const timers = [
      { unit: "daily.timer", nextMs: 1_000_000 + 21 * 60_000, scope: "system" as const },
    ];
    expect(warnings({ timers })).toEqual([]);
  });
  test("warns when --pin shrinks the CPU count the engines see", () => {
    expect.assertions(1);
    expect(warnings({ scopeCpus: 4, pin: "6-7,10-11" })).toEqual([
      "the run may use 4 of 16 CPUs (--pin=6-7,10-11): the engines see 4, so their JIT and GC thread pools shrink",
    ]);
  });
  test("warns when a restricted parent slice or affinity shrinks the CPU count without --pin", () => {
    expect.assertions(1);
    expect(warnings({ scopeCpus: 8 })).toEqual([
      "the run may use 8 of 16 CPUs (a restricted parent slice or CPU affinity): the engines see 8, so their JIT and GC thread pools shrink",
    ]);
  });
  test("warns when the global boost file disagrees with the policies", () => {
    expect.assertions(1);
    const freq = freqState([policy("policy0"), policy("policy1")], "0");
    expect(warnings({ freq })).toEqual([
      "boost 0 / 1: the global boost file and the policies disagree",
    ]);
  });
  test("notes timers it could not read rather than calling them none", () => {
    expect.assertions(1);
    expect(
      preflight(input({ timersUnread: ["user", "system"] }))
        .map(({ text }) => text)
        .filter((text) => text.includes("timer")),
    ).toEqual([
      "user and system timers unreadable (systemctl list-timers -o json failed or is unsupported): not checked",
    ]);
  });
  test("warns about the scopes a killed run left running", () => {
    expect.assertions(1);
    expect(
      warnings({ stopped: ["stopped run-x.scope, a killed run's leftover (3 processes)"] }),
    ).toEqual(["stopped run-x.scope, a killed run's leftover (3 processes)"]);
  });
  test("lists warnings before ok and info lines", () => {
    expect.assertions(1);
    expect(preflight(input({ memAvailPct: 5 }))[0]?.level).toBe("warn");
  });
});

describe("managerOf", () => {
  test("finds the user manager's cgroup dir above a scope in a slice", () => {
    expect.assertions(1);
    expect(
      managerOf(
        "0::/user.slice/user-1000.slice/user@1000.service/stage1bench.slice/run-p1.scope\n",
      ),
    ).toBe("/sys/fs/cgroup/user.slice/user-1000.slice/user@1000.service");
  });
  test("finds none outside a user manager (a login session's scope)", () => {
    expect.assertions(1);
    expect(managerOf("0::/user.slice/user-1000.slice/session-2.scope")).toBeUndefined();
  });
});

describe("cpuTicks", () => {
  // Recorded /proc/stat lines: user nice system idle iowait irq softirq steal guest guest_nice
  const PROC_STAT = `cpu  175376 17550 43553 15955348 3360773 12974 7095 0 0 0
cpu0 10682 689 3562 940019 265163 842 1832 0 0 0
cpu1 5475 419 1872 1161738 54843 342 1121 0 0 0
intr 1234 0 0`;
  test("counts the aggregate line when every CPU is watched", () => {
    expect.assertions(1);
    expect(cpuTicks(PROC_STAT)).toEqual({ busy: 256_548, total: 19_572_669, steal: 0 });
  });
  test("counts only the watched CPUs' own lines", () => {
    expect.assertions(1);
    expect(cpuTicks(PROC_STAT, new Set([1]))).toEqual({ busy: 9229, total: 1_225_810, steal: 0 });
  });
  test("counts steal apart, and as busy", () => {
    expect.assertions(1);
    // A VM's line: user 100 … steal 40 (the eighth field)
    expect(cpuTicks("cpu0 100 0 50 800 10 0 0 40 0 0", new Set([0]))).toEqual({
      busy: 190,
      total: 1000,
      steal: 40,
    });
  });
});
