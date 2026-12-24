// Tree accounting (bench/METHODOLOGY.md "Tree accounting"): the run's CPU read from its process tree (tree.ts),
// the locked command line with and without a scope, the leftovers it kills, the container sweep it
// skips, and the options it refuses (lock.ts, hosts/browsers.ts, bench.ts). The real-process tests
// run in a fresh bun each: a subreaper stays one for the process's life, and BENCH_ACCOUNTING and
// HOME (the lock, so the marker) are read at import.
//   cd bench && flock ~/.cache/stage1-bench.lock bun test tool

import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { LOCK, TOOL } from "./config.ts";
import { leftoversIn, lockArgv, type Proc, treeCounters } from "./lock.ts";
import { clockUs, tally, treeRead, type TreeSource, type TreeStats } from "./tree.ts";

interface Fake {
  pid: number;
  ppid: number;
  clockUs: number;
  kidsUs: number;
}
/** The run (10), its tree (11, 12, 13), its parent (9) and another process (20). */
const PROCS: Fake[] = [
  // The run's own CPU is `own`, never its stat or clock
  { pid: 10, ppid: 9, clockUs: 1e9, kidsUs: 1e9 },
  { pid: 11, ppid: 10, clockUs: 200, kidsUs: 30 },
  { pid: 12, ppid: 11, clockUs: 400, kidsUs: 0 },
  { pid: 13, ppid: 10, clockUs: 50, kidsUs: 0 },
  { pid: 9, ppid: 1, clockUs: 9000, kidsUs: 0 },
  { pid: 20, ppid: 1, clockUs: 7000, kidsUs: 0 },
];
type Read = "stat" | "clock";
const find = (pid: number): Fake => PROCS.find((proc) => proc.pid === pid) ?? PROCS[0];
/**
 * PROCS as a TreeSource whose `own` is 1000 µs: `gone(pid, read, try)` makes that read vanish
 * (tries count from 1), and `log` gets every call.
 */
const fake = (
  gone: (pid: number, read: Read, attempt: number) => boolean = () => false,
  log: string[] = [],
): TreeSource => {
  let attempt = 0;
  return {
    pids: () => {
      attempt++;
      return PROCS.map(({ pid }) => pid);
    },
    stat: (pid) => {
      log.push(`stat ${pid}`);
      const { ppid, kidsUs } = find(pid);
      return gone(pid, "stat", attempt) ? undefined : { ppid, kidsUs };
    },
    clock: (pid) => {
      log.push(`clock ${pid}`);
      return gone(pid, "clock", attempt) ? undefined : find(pid).clockUs;
    },
    own: () => {
      log.push("own");
      return 1000;
    },
  };
};
const nothing = (): void => {
  // no machine counters
};

describe("treeRead", () => {
  test("sums its own CPU and each descendant's clock and reaped children's, nobody else's", () => {
    expect.assertions(1);
    expect(treeRead(10, fake(), nothing)).toEqual({ us: 1680, tries: 1, consistent: true });
  });
  // Regression: a process born and reaped between two reads hid 0.6–1.2 cores of a page
  test("reads again when any listed process vanished before its stat, in the tree or not", () => {
    expect.assertions(1);
    const read = treeRead(
      10,
      fake((pid, what, attempt) => pid === 20 && what === "stat" && attempt === 1),
      nothing,
    );
    expect(read).toEqual({ us: 1680, tries: 2, consistent: true });
  });
  test("reads again when a descendant vanished before its clock", () => {
    expect.assertions(1);
    const read = treeRead(
      10,
      fake((pid, what, attempt) => pid === 12 && what === "clock" && attempt === 1),
      nothing,
    );
    expect(read).toEqual({ us: 1680, tries: 2, consistent: true });
  });
  test("gives up after 3 tries, the read marked inconsistent", () => {
    expect.assertions(1);
    // Both kinds of vanishing, every try, so giving up does not hinge on either check alone
    const { tries, consistent } = treeRead(
      10,
      fake((pid, what) => (pid === 20 && what === "stat") || (pid === 13 && what === "clock")),
      nothing,
    );
    expect({ tries, consistent }).toEqual({ tries: 3, consistent: false });
  });
  test("reads the machine between every stat and every clock", () => {
    expect.assertions(1);
    const log: string[] = [];
    treeRead(10, fake(undefined, log), () => {
      log.push("machine");
    });
    const at = log.indexOf("machine");
    expect({
      before: log.slice(0, at).filter((call) => !call.startsWith("stat")),
      after: log.slice(at + 1).filter((call) => call.startsWith("stat")),
    }).toEqual({ before: [], after: [] });
  });
  test("reads the machine again with each try", () => {
    expect.assertions(1);
    let reads = 0;
    // Both kinds of vanishing, so the second try does not hinge on either check alone
    treeRead(
      10,
      fake(
        (pid, what, attempt) =>
          attempt === 1 && ((pid === 20 && what === "stat") || (pid === 12 && what === "clock")),
      ),
      () => {
        reads++;
      },
    );
    expect(reads).toBe(2);
  });
});

const fresh = (): TreeStats => ({ tries: 3, reads: 0, retried: 0, inconsistent: 0, backwards: 0 });
const READ = { us: 1_000_000, tries: 1, consistent: true };

describe("tally", () => {
  test("counts a first-try consistent read in reads alone", () => {
    expect.assertions(1);
    const stats = fresh();
    tally(stats, READ, 0);
    expect(stats).toEqual({ tries: 3, reads: 1, retried: 0, inconsistent: 0, backwards: 0 });
  });
  test("counts a read that took a second try as read again", () => {
    expect.assertions(1);
    const stats = fresh();
    tally(stats, { ...READ, tries: 2 }, 0);
    expect(stats.retried).toBe(1);
  });
  test("counts a read still inconsistent after its last try", () => {
    expect.assertions(1);
    const stats = fresh();
    tally(stats, { ...READ, tries: 3, consistent: false }, 0);
    expect(stats.inconsistent).toBe(1);
  });
  test("counts a read 60 ms below the highest as backwards", () => {
    expect.assertions(1);
    const stats = fresh();
    tally(stats, READ, READ.us + 60_000);
    expect(stats.backwards).toBe(1);
  });
  test("leaves a read 40 ms below the highest out of backwards (a tick's floor)", () => {
    expect.assertions(1);
    const stats = fresh();
    tally(stats, READ, READ.us + 40_000);
    expect(stats.backwards).toBe(0);
  });
  test("keeps the highest through a fall", () => {
    expect.assertions(1);
    expect(tally(fresh(), READ, READ.us + 60_000)).toBe(READ.us + 60_000);
  });
});

describe("treeCounters", () => {
  test("reads the machine between the tree's stats and its clocks", () => {
    expect.assertions(1);
    const log: string[] = [];
    treeCounters(
      (between) => {
        log.push("stats");
        between();
        log.push("clocks");
        return 0;
      },
      () => {
        log.push("machine");
        return { at: 0, busy: 0, total: 0, steal: 0 };
      },
    );
    expect(log).toEqual(["stats", "machine", "clocks"]);
  });
  test("gives the last try's machine reading and clock, with the tree's CPU", () => {
    expect.assertions(1);
    let reads = 0;
    const read = treeCounters(
      (between) => {
        between();
        between();
        return 7;
      },
      () => {
        reads++;
        return { at: reads * 100, busy: reads, total: reads * 10, steal: 0 };
      },
    );
    expect(read).toEqual({ at: 200, busy: 2, total: 20, steal: 0, scopeUs: 7 });
  });
});

/** `script` (a module) in a fresh bun with PATH and `env`: its exit code, stdout and stderr. */
const bunE = (
  script: string,
  env: Record<string, string> = {},
): { code: number | null; out: string; err: string } => {
  const done = Bun.spawnSync([process.execPath, "-e", script], {
    env: { PATH: Bun.env["PATH"] ?? "/usr/bin:/bin", ...env },
    stderr: "pipe",
  });
  return { code: done.exitCode, out: done.stdout.toString(), err: done.stderr.toString() };
};
/** `bunE`'s last stdout line, as JSON; it throws when the bun failed. */
const inBun = (script: string, env: Record<string, string> = {}): unknown => {
  const { code, out, err } = bunE(script, env);
  if (code !== 0) throw new Error(`bun -e exited ${code}: ${err}`);
  return JSON.parse(out.trim().split("\n").at(-1) ?? "");
};
/** A fresh HOME: its own LOCK under .cache (missing yet), so its own marker; removed on dispose. */
const freshHome = (): { home: string; lock: string } & Disposable => {
  const home = mkdtempSync(`${tmpdir()}/stage1-bench-home-`);
  return {
    home,
    lock: `${home}/.cache/stage1-bench.lock`,
    [Symbol.dispose]: () => {
      rmSync(home, { recursive: true, force: true });
    },
  };
};
/** A bun that burns 200 ms of CPU (its getrusage calls make half of it system time). */
const BURN = `const from = process.cpuUsage(); for (let used = process.cpuUsage(from); used.user + used.system < 200_000; used = process.cpuUsage(from));`;
/**
 * ms of tree CPU over an orphan's life: `sh` starts BURN in the background and exits, and its
 * stdout's EOF says both have exited.
 */
const orphanMs = (adopt: boolean): number =>
  inBun(`
    import { subreaper, treeUs } from "${TOOL}/tree.ts";
    ${adopt ? "subreaper();" : ""}
    const none = () => {};
    const before = treeUs(none);
    const sh = Bun.spawn(["sh", "-c", '"$0" -e "$1" &', process.execPath, ${JSON.stringify(BURN)}], { stdout: "pipe" });
    await new Response(sh.stdout).text();
    await sh.exited;
    console.log((treeUs(none) - before) / 1000);
  `) as number;

describe("treeUs", () => {
  test("counts an orphan the run adopted, once", () => {
    expect.assertions(1);
    // 200 ms burnt, plus the orphan bun's start and sh: a few ms, where a second count adds 200
    expect(orphanMs(true)).toSatisfy((ms: number) => ms >= 200 && ms < 300);
  });
  // Characterization: the kernel reparents an orphan out of the tree, so tree.ts needs `subreaper`
  test("misses an orphan's CPU without the subreaper", () => {
    expect.assertions(1);
    expect(orphanMs(false)).toBeLessThan(200);
  });
  test("counts a reaped child's CPU as its own resource usage gives it", () => {
    expect.assertions(1);
    const { tree, child } = inBun(`
      import { treeUs } from "${TOOL}/tree.ts";
      const none = () => {};
      const before = treeUs(none);
      const child = Bun.spawn([process.execPath, "-e", ${JSON.stringify(BURN)}]);
      await child.exited;
      const tree = (treeUs(none) - before) / 1000;
      console.log(JSON.stringify({ tree, child: Number(child.resourceUsage().cpuTime.total) / 1000 }));
    `) as { tree: number; child: number };
    // The rest is this bun's own spawn and wait: a few ms, where a miss is 200
    expect(Math.abs(tree - child)).toBeLessThan(20);
  });
});

describe("clockUs", () => {
  // Characterization: no permission check, so the run reads every descendant's, whoever runs it
  test("reads another user's process's CPU clock", () => {
    expect.assertions(1);
    expect(clockUs(1)).toBeGreaterThan(0);
  });
  // Characterization: tree.ts reads again on this
  test("gives none for a process already reaped", async () => {
    expect.assertions(1);
    const child = Bun.spawn(["true"]);
    await child.exited;
    expect(clockUs(child.pid)).toBeUndefined();
  });
});

describe("lockArgv", () => {
  test("runs the command in its own capped scope in the bench slice", () => {
    expect.assertions(1);
    expect(lockArgv(false, { limitS: 69.2, pin: "2-3" }, "/b/bench-bun", ["run", "store"])).toEqual(
      [
        "flock",
        "-F",
        LOCK,
        "systemd-run",
        "--user",
        "--scope",
        "-q",
        "--slice=stage1bench.slice",
        "-p",
        "MemoryMax=6G",
        "-p",
        "MemorySwapMax=0",
        "-p",
        "AllowedCPUs=2-3",
        "--",
        "timeout",
        "-k",
        "10",
        "70",
        "/b/bench-bun",
        `${TOOL}/bench.ts`,
        "run",
        "store",
      ],
    );
  });
  test("runs the command under the lock without a scope in tree accounting", () => {
    expect.assertions(1);
    expect(lockArgv(true, { limitS: 600, mem: "3G" }, "/b/bench-bun", ["size", "store"])).toEqual([
      "flock",
      "-F",
      LOCK,
      "timeout",
      "-k",
      "10",
      "600",
      "/b/bench-bun",
      `${TOOL}/bench.ts`,
      "size",
      "store",
    ]);
  });
});

const MARKED = `\0HOME=/x\0STAGE1_BENCH_LOCK=${LOCK}\0`;
const proc = (pid: number, comm: string, state = "S", ppid = 1): Proc => ({
  pid,
  ppid,
  comm,
  state,
  nice: 0,
  policy: 0,
});
/** The pids `leftoversIn` names among `procs`, each with environment `environ`. */
const left = (procs: Proc[], environ: string, skip: number[] = []): number[] =>
  leftoversIn(procs, new Set(skip), () => environ).map(({ pid }) => pid);

describe("leftoversIn", () => {
  test("names a process carrying the lock's marker", () => {
    expect.assertions(1);
    expect(left([proc(30, "bench-node")], MARKED)).toEqual([30]);
  });
  test("leaves out a variable that only resembles the marker", () => {
    expect.assertions(1);
    expect(
      [`\0STAGE1_BENCH_LOCK=${LOCK}.old\0`, `\0XSTAGE1_BENCH_LOCK=${LOCK}\0`].flatMap((environ) =>
        left([proc(31, "bun")], environ),
      ),
    ).toEqual([]);
  });
  test("spares this command's own ancestors and descendants", () => {
    expect.assertions(1);
    expect(left([proc(40, "timeout")], MARKED, [40])).toEqual([]);
  });
  test("spares a queued peer's waiting flock", () => {
    expect.assertions(1);
    expect(left([proc(41, "flock")], MARKED)).toEqual([]);
  });
  test("names a flock that has a child (a holder's, not a waiting peer's)", () => {
    expect.assertions(1);
    expect(left([proc(43, "flock"), proc(44, "timeout", "S", 43)], MARKED)).toEqual([43, 44]);
  });
  test("leaves out a zombie (exited already)", () => {
    expect.assertions(1);
    expect(left([proc(42, "chrome", "Z")], MARKED)).toEqual([]);
  });
  test("names a marked leftover's descendants, also those without the marker", () => {
    expect.assertions(1);
    const procs = [proc(50, "chrome"), proc(51, "chrome", "S", 50), proc(52, "bash")];
    const found = leftoversIn(procs, new Set(), (pid) => (pid === 50 ? MARKED : "\0HOME=/x\0"));
    expect(found.map(({ pid }) => pid)).toEqual([50, 51]);
  });
});

/**
 * stopLeftovers in a fresh bun with the marker as a locked command has it, with a child that
 * inherits it: the signal that ended the child once the bun sent it SIGTERM ("SIGKILL": killed
 * first). The child holds none of the bun's pipes, so a bun that dies first returns at once.
 */
const STOP = `
  import { stopLeftovers } from "${TOOL}/lock.ts";
  const child = Bun.spawn(["sleep", "10"], { stdio: ["ignore", "ignore", "ignore"] });
  stopLeftovers();
  child.kill("SIGTERM");
  await child.exited;
  console.log(JSON.stringify(child.signalCode));
`;
/** STOP's environment in a fresh home: its own lock, a marker only this test's processes carry. */
const marked = (home: { home: string; lock: string }): Record<string, string> => ({
  HOME: home.home,
  BENCH_ACCOUNTING: "tree",
  STAGE1_BENCH_LOCK: home.lock,
});

describe("stopLeftovers", () => {
  test("kills a process outside its family that carries the lock's marker", async () => {
    expect.assertions(1);
    using home = freshHome();
    await using outside = Bun.spawn(["sleep", "30"], {
      env: { PATH: Bun.env["PATH"] ?? "", ...marked(home) },
    });
    // Whether the bun itself survived is the next test's
    bunE(STOP, marked(home));
    outside.kill("SIGTERM");
    await outside.exited;
    expect(outside.signalCode).toBe("SIGKILL");
  });
  test("spares its own descendant, which carries the marker too", () => {
    expect.assertions(1);
    using home = freshHome();
    expect(inBun(STOP, marked(home))).toBe("SIGTERM");
  });
});

describe("sweepContainers", () => {
  test("runs no podman in tree accounting", () => {
    expect.assertions(1);
    using home = freshHome();
    mkdirSync(`${home.home}/bin`);
    // A podman that only leaves a mark: the sweep lists nothing
    writeFileSync(`${home.home}/bin/podman`, `#!/bin/sh\ntouch "${home.home}/ran"\n`, {
      mode: 0o755,
    });
    const ran = (accounting: string): boolean => {
      inBun(
        `import { sweepContainers } from "${TOOL}/hosts/browsers.ts";
        console.log(JSON.stringify(sweepContainers()));`,
        {
          HOME: home.home,
          PATH: `${home.home}/bin:${Bun.env["PATH"] ?? ""}`,
          BENCH_ACCOUNTING: accounting,
        },
      );
      return existsSync(`${home.home}/ran`);
    };
    // Tree first; systemd's then shows the sweep finds this podman
    expect([ran("tree"), ran("systemd")]).toEqual([false, true]);
  });
});

describe("underLock", () => {
  // Regression: its busy probe ran before LOCK's directory existed, and failed as if held
  test("waits for no one in a home without the lock's directory", () => {
    expect.assertions(1);
    using home = freshHome();
    // Tree accounting: no systemd scope for a test; bench.ts refuses the command at once
    const { err } = bunE(
      `import { underLock } from "${TOOL}/lock.ts";
      process.exitCode = await underLock(["nosuch"], { limitS: 60 });`,
      { HOME: home.home, BENCH_ACCOUNTING: "tree" },
    );
    expect(err.split("\n")[0]).toBe("Unknown command nosuch");
  });
});

/** bench.ts with `args` and BENCH_ACCOUNTING=`accounting`: its exit code and first stderr line. */
const cli = (args: string[], accounting: string): { code: number | null; first: string } => {
  const done = Bun.spawnSync([process.execPath, `${TOOL}/bench.ts`, ...args], {
    env: {
      PATH: Bun.env["PATH"] ?? "/usr/bin:/bin",
      HOME: Bun.env["HOME"] ?? "/",
      BENCH_ACCOUNTING: accounting,
    },
    stdout: "ignore",
    stderr: "pipe",
  });
  return { code: done.exitCode, first: done.stderr.toString().split("\n")[0] };
};

describe("bench.ts", () => {
  test("refuses --mem, --pin and --weight in tree accounting (exit 2)", () => {
    expect.assertions(1);
    const args = ["run", "store", "--mode=smoke", "--mem=1G", "--pin=0-1", "--weight=50"];
    expect(cli(args, "tree")).toEqual({
      code: 2,
      first:
        '--mem, --pin, --weight: BENCH_ACCOUNTING=tree has no systemd scope (bench/METHODOLOGY.md "Tree accounting")',
    });
  });
  test("refuses an unknown BENCH_ACCOUNTING (exit 2)", () => {
    expect.assertions(1);
    expect(cli(["env"], "cgroup")).toEqual({
      code: 2,
      first: "BENCH_ACCOUNTING=cgroup: systemd (the default) or tree",
    });
  });
});
