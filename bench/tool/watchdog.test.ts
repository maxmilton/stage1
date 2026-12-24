// watchdog.sh, one pass each (WATCHDOG_ONCE=1) over real processes: a hog allocates and holds
// 128 MB; the session process (ROOT) is this test process, or a stand-in where the hog must be
// outside the session.

import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, watch, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Subprocess } from "bun";

const WATCHDOG = `${import.meta.dir}/watchdog.sh`;
const DIR = mkdtempSync(join(tmpdir(), "stage1-watchdog-"));
afterAll(() => {
  rmSync(DIR, { recursive: true, force: true });
});

type Proc = Subprocess<"ignore", "pipe", "inherit">;

/** A process holding `mb` MB of touched memory, once it says so; `marker` lands in its command line. */
const hog = async (mb: number, marker = "hog"): Promise<Proc> => {
  const proc = Bun.spawn(
    [
      "bun",
      "-e",
      `/* ${marker} */ const a = new Uint8Array(${mb} << 20).fill(1); console.log("ready", a.length); await Bun.sleep(30_000);`,
    ],
    { stdout: "pipe" },
  );
  await proc.stdout.getReader().read();
  return proc;
};

/** One watchdog pass for session `root`, with `env` over limits that kill nothing: the exit code. */
const pass = (
  root: number | undefined,
  log: string,
  env: Record<string, string> = {},
): number | null =>
  Bun.spawnSync(["bash", WATCHDOG, ...(root === undefined ? [] : [String(root)])], {
    cwd: DIR,
    env: {
      PATH: Bun.env["PATH"] ?? "/usr/bin:/bin",
      WATCHDOG_LOG: join(DIR, log),
      WATCHDOG_ONCE: "1",
      WATCHDOG_PER_MB: "1000000",
      WATCHDOG_LOW_MB: "0",
      WATCHDOG_TOTAL_MB: "1000000",
      ...env,
    },
  }).exitCode;

/** How `proc` ended within `ms`: its signal or exit code, or "running". */
const ending = async (proc: Subprocess, ms: number): Promise<string> => {
  const code = await Promise.race([proc.exited, Bun.sleep(ms)]);
  return code === undefined ? "running" : String(proc.signalCode ?? `exit ${proc.exitCode}`);
};

describe("watchdog.sh", () => {
  test("kills a session process over the per-process limit", async () => {
    expect.assertions(1);
    await using hogged = await hog(128);
    pass(process.pid, "per.log", { WATCHDOG_PER_MB: "64" });
    expect(await ending(hogged, 2000)).toBe("SIGKILL");
  });

  test("kills the largest session process while available memory is under the limit", async () => {
    expect.assertions(2);
    await using sleeper = Bun.spawn(["sleep", "30"]);
    await using hogged = await hog(128);
    pass(process.pid, "low.log", { WATCHDOG_LOW_MB: "100000000" });
    expect(await ending(hogged, 2000)).toBe("SIGKILL");
    // Sleeps only to show that no signal arrives
    expect(await ending(sleeper, 200)).toBe("running");
  });

  test("kills the largest session process while the session's processes exceed the total limit", async () => {
    expect.assertions(1);
    await using hogged = await hog(128);
    pass(process.pid, "total.log", { WATCHDOG_TOTAL_MB: "64" });
    expect(await ending(hogged, 2000)).toBe("SIGKILL");
  });

  test("waits for a fresh sample before an aggregate kill after a per-process kill", async () => {
    expect.assertions(2);
    await using large = await hog(128);
    await using small = await hog(24);
    pass(process.pid, "resample.log", { WATCHDOG_PER_MB: "96", WATCHDOG_TOTAL_MB: "128" });
    expect(await ending(large, 2000)).toBe("SIGKILL");
    expect(await ending(small, 200)).toBe("running");
  });

  test("raises a session process's oom_score_adj to 1000", async () => {
    expect.assertions(1);
    await using sleeper = Bun.spawn(["sleep", "30"]);
    // Below 1000 first: a capped runner (choom -n 1000) passes 1000 down to its children
    writeFileSync(`/proc/${sleeper.pid}/oom_score_adj`, "999");
    pass(process.pid, "adj.log");
    expect(readFileSync(`/proc/${sleeper.pid}/oom_score_adj`, "utf8").trim()).toBe("1000");
  });

  test("never signals the session process itself", async () => {
    expect.assertions(1);
    await using hogged = await hog(128);
    pass(hogged.pid, "root.log", { WATCHDOG_PER_MB: "64", WATCHDOG_LOW_MB: "100000000" });
    // Sleeps only to show that no signal arrives
    expect(await ending(hogged, 200)).toBe("running");
  });

  test("leaves processes outside the session alone", async () => {
    expect.assertions(1);
    await using root = Bun.spawn(["sleep", "30"]);
    await using hogged = await hog(128);
    pass(root.pid, "outside.log", { WATCHDOG_PER_MB: "64" });
    // Sleeps only to show that no signal arrives
    expect(await ending(hogged, 200)).toBe("running");
  });

  test("watches processes outside the session whose command line matches WATCHDOG_MATCH", async () => {
    expect.assertions(1);
    await using root = Bun.spawn(["sleep", "30"]);
    const marker = `watchdog-match-${crypto.randomUUID()}`;
    await using hogged = await hog(128, marker);
    pass(root.pid, "match.log", {
      WATCHDOG_PER_MB: "64",
      WATCHDOG_MATCH: marker,
      WATCHDOG_DRY: "1",
    });
    expect(readFileSync(join(DIR, "match.log"), "utf8")).toMatch(
      new RegExp(`DRY would KILL over-64MB rss=\\d+MB pid=${hogged.pid} `, "u"),
    );
  });

  test("a dry run kills nothing", async () => {
    expect.assertions(1);
    await using hogged = await hog(128);
    pass(process.pid, "dry.log", { WATCHDOG_PER_MB: "64", WATCHDOG_DRY: "1" });
    // Sleeps only to show that no signal arrives
    expect(await ending(hogged, 200)).toBe("running");
  });

  test("a dry run logs the kill it would make", async () => {
    expect.assertions(1);
    await using hogged = await hog(128);
    pass(process.pid, "dry-log.log", { WATCHDOG_PER_MB: "64", WATCHDOG_DRY: "1" });
    expect(readFileSync(join(DIR, "dry-log.log"), "utf8")).toMatch(
      new RegExp(`DRY would KILL over-64MB rss=\\d+MB pid=${hogged.pid} `, "u"),
    );
  });

  test("writes the startup log to a bare filename", () => {
    expect.assertions(2);
    expect(
      pass(process.pid, "unused.log", { WATCHDOG_LOG: "relative.log", WATCHDOG_DRY: "1" }),
    ).toBe(0);
    expect(readFileSync(join(DIR, "relative.log"), "utf8")).toContain("watchdog start");
  });

  test("exits before signalling workers when the startup log fails", async () => {
    expect.assertions(2);
    await using hogged = await hog(128);
    const code = pass(process.pid, "unused.log", { WATCHDOG_LOG: DIR, WATCHDOG_PER_MB: "64" });
    expect(await ending(hogged, 200)).toBe("running");
    expect(code).toBe(1);
  });

  test("exits once the session process is gone", async () => {
    expect.assertions(1);
    await using root = Bun.spawn(["sleep", "30"]);
    // Its start check refuses a session that is already gone (exit 2): end the session after its start line
    const started = Promise.withResolvers<string>();
    const watcher = watch(DIR, (_event, name) => {
      if (name === "end.log") started.resolve(name);
    });
    await using dog = Bun.spawn(["bash", WATCHDOG, String(root.pid)], {
      env: { PATH: Bun.env["PATH"] ?? "/usr/bin:/bin", WATCHDOG_LOG: join(DIR, "end.log") },
    });
    await started.promise;
    watcher.close();
    root.kill();
    await root.exited;
    expect(await ending(dog, 3000)).toBe("exit 0");
  });

  test("exits 2 when it finds no session process", () => {
    expect.assertions(1);
    expect(pass(undefined, "none.log", { WATCHDOG_AGENTS: "no-such-agent-name" })).toBe(2);
  });
});
