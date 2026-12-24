// What the runner does per round and per process: the column order, the hosts' environment and
// what they load before the bundle, the prelude's place in every entry, load-burst flags, loud
// cells and when a run stops, the pinned minifiers, and the root's Playwright. Run under the lock: bun test counts as
// benchmark-like load.
//   cd bench && flock ~/.cache/stage1-bench.lock bun test tool

import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { basename } from "node:path";
import { suite as store } from "../suites/store/suite.ts";
import { bunBundle, minifierVersions } from "./bundle.ts";
import { playwrightVersion } from "./checks.ts";
import {
  BUSY_CELLS,
  busyMaxFor,
  cleanMaxFor,
  HOST_CWD,
  HOST_ENV,
  IDLE_WAIT_S,
  INFRA,
  LOCK,
  QUIET_MIN_S,
  RUSH_GRACE_S,
  SCRATCH,
  TOOL,
  TREE,
} from "./config.ts";
import { type EngineCheck, ENGINES, HOST_BUN, HOST_NODE } from "./engines.ts";
import {
  benchLikeIn,
  type Counters,
  engineTree,
  loadBetween,
  MIN_WINDOW_MS,
  ownersOf,
  peakOf,
  type Probe,
  type Proc,
  taskSched,
  tickWindow,
  waitQuiet,
  windowBusy,
} from "./lock.ts";
import { parseTarget, planText, sigmaOf } from "./plan.ts";
import type { ProcRecord, ResultCell, RoundMeta, RunRecord, Stop } from "./record.ts";
import { analyse, covariatesText, loadLines, noiseLines, render } from "./report.ts";
import {
  addSamples,
  afterCell,
  afterPass,
  afterRound,
  busyStop,
  busyWindow,
  cellClean,
  cellMode,
  type CellSteps,
  cleanTally,
  columnOrder,
  countGate,
  endProblems,
  engineNa,
  exitCode,
  gateTally,
  loudText,
  newRecord,
  nextStep,
  passUnclean,
  redoDue,
  redoFits,
  refusalText,
  reserveOf,
  roundLength,
  type RoundTally,
  roundText,
  type RunOptions,
  runProcess,
  schedProblems,
  settleRedo,
  shortStopText,
  spareS,
  starless,
  stopLine,
  truncateRounds,
  waitLimit,
  weightRun,
} from "./run.ts";
import { capOf } from "./stats.ts";
import {
  adapterEntry,
  entryOf,
  loadSuite,
  parseColumns,
  rowProblem,
  selectedCases,
} from "./suite.ts";

const COLUMNS = ["a", "b", "c", "d"];
/** `rounds` orders as a run draws them. */
const orders = (seed: number, rounds: number): string[][] => {
  const order = columnOrder(seed, COLUMNS);
  return Array.from({ length: rounds }, () => order());
};

describe("columnOrder", () => {
  test("runs every column once a round", () => {
    expect.assertions(1);
    expect(orders(1, 50).every((each) => each.toSorted().join(",") === COLUMNS.join(","))).toBe(
      true,
    );
  });
  test("repeats a run's orders from its seed", () => {
    expect.assertions(1);
    expect(orders(42, 20)).toEqual(orders(42, 20));
  });
  test("differs with another seed", () => {
    expect.assertions(1);
    expect(orders(42, 20)).not.toEqual(orders(43, 20));
  });
  test("puts every column behind every other, unlike a rotation", () => {
    expect.assertions(1);
    const behind = new Set(
      orders(7, 100).flatMap((each) => each.slice(1).map((column, at) => `${each[at]}${column}`)),
    );
    expect(behind.size).toBe(COLUMNS.length * (COLUMNS.length - 1));
  });
});

describe("hosts' environment", () => {
  test("is the allowlist: PATH and HOME passed on, the rest fixed", () => {
    expect.assertions(2);
    expect(Object.keys(HOST_ENV).toSorted()).toEqual([
      "DBUS_SESSION_BUS_ADDRESS",
      "HOME",
      "LANG",
      "PATH",
      "STAGE1_BENCH_LOCK",
      "TZ",
    ]);
    expect([HOST_ENV["LANG"], HOST_ENV["TZ"]]).toEqual(["C.UTF-8", "UTC"]);
  });
  test("is all a host process sees, in a cwd with no bunfig.toml or .env", async () => {
    expect.assertions(1);
    // Started from the stage1 tree, bun would add BUN_FEATURE_FLAG_NO_ORPHANS (its bunfig.toml)
    const script =
      "process.stdout.write(JSON.stringify({ rows: [process.cwd(), ...Object.keys(process.env).toSorted()].map((name) => [name, 0, null]) }))";
    const { rows } = await runProcess([process.execPath, "-e", script], 30);
    expect(rows.map(([name]) => name)).toEqual([HOST_CWD, ...Object.keys(HOST_ENV).toSorted()]);
  });
});

/** A bundle file in a fresh temporary directory, deleted on dispose. */
const bundleFile = (js: string): { path: string } & Disposable => {
  const dir = mkdtempSync(`${tmpdir()}/stage1-bench-host-`);
  writeFileSync(`${dir}/bundle.mjs`, js);
  return {
    path: `${dir}/bundle.mjs`,
    [Symbol.dispose]: () => {
      rmSync(dir, { recursive: true, force: true });
    },
  };
};

test("adapterEntry runs selected cases through a group export", async () => {
  expect.assertions(1);
  const dir = mkdtempSync(`${tmpdir()}/stage1-bench-group-`);
  try {
    writeFileSync(`${dir}/variant.js`, "export const ops = 3;");
    writeFileSync(
      `${dir}/cases.js`,
      'export const readGroup = (api, want) => ["read_a", "read_b", "write"].filter(want).map((name) => [name, api.ops, [7]]);',
    );
    const entry = adapterEntry(["ops"], () => `${dir}/variant.js`, `${dir}/cases.js`);
    writeFileSync(
      `${dir}/entry.js`,
      entry("fixture", { meta: null, na: new Set(["read_b"]) }, "read", "^read", ["read_b"]),
    );
    using bundle = bundleFile(await bunBundle({ entry: `${dir}/entry.js`, root: TREE }));
    const { rows, error } = await runProcess([process.execPath, HOST_BUN, bundle.path], 30);
    expect([rows, error]).toEqual([[["read_a", 3, [7]]], undefined]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("hosts load nothing before the bundle", () => {
  test("bun: no module in the cache when the bundle starts", async () => {
    expect.assertions(1);
    using bundle = bundleFile(
      'globalThis.benchReport([["bundle ran", 0, null], ...Object.keys(import.meta.require.cache).map((name) => [name, 0, null])]);',
    );
    const { rows } = await runProcess([process.execPath, HOST_BUN, bundle.path], 30);
    expect(rows).toEqual([["bundle ran", 0, null]]);
  });
  test("node: the same built-in modules as node running the bundle as its main module", async () => {
    expect.assertions(2);
    using bundle = bundleFile(
      'const rows = process.moduleLoadList.filter((name) => name.startsWith("NativeModule")).map((name) => [name, 0, null]);\n(globalThis.benchReport ?? ((all) => process.stdout.write(JSON.stringify({ rows: all }))))(rows);',
    );
    const main = await runProcess(["node", "--expose-gc", bundle.path], 30);
    const hosted = await runProcess(["node", "--expose-gc", HOST_NODE, bundle.path], 30);
    expect(main.rows.length).toBeGreaterThan(0);
    expect(hosted.rows).toEqual(main.rows);
  });
});

/**
 * What a bundle ran, in order: `files` and the entry `entry(dir)` in a package named and marked
 * `"sideEffects": false`, as stage1 is, bundled as `run` bundles.
 */
const ran = async (
  files: Record<string, string>,
  entry: (dir: string) => string,
): Promise<string[]> => {
  const dir = mkdtempSync(`${tmpdir()}/stage1-bench-prelude-`);
  try {
    writeFileSync(`${dir}/package.json`, '{ "name": "fixture", "sideEffects": false }');
    for (const [name, text] of Object.entries(files)) writeFileSync(`${dir}/${name}`, text);
    writeFileSync(`${dir}/entry.js`, entry(dir));
    const js = await bunBundle({ entry: `${dir}/entry.js`, root: TREE });
    const host = globalThis as unknown as { ran?: string[] };
    host.ran = [];
    try {
      // oxlint-disable-next-line typescript/no-implied-eval no-new-func typescript/no-unsafe-call -- runs the bundle as a host does
      new Function(js)();
      return host.ran;
    } finally {
      delete host.ran;
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

/** An entry of a suite whose prelude and cases each record that they ran. */
const withPrelude = (prelude: boolean): Promise<string[]> =>
  ran(
    {
      "prelude.js": 'export const prelude = () => globalThis.ran.push("prelude");',
      "cases.js": 'export const cases = () => globalThis.ran.push("cases");',
    },
    (dir) =>
      entryOf(
        {
          ...store,
          prelude: `${dir}/prelude.js`,
          entry: () => `import { cases } from ${JSON.stringify(`${dir}/cases.js`)};\ncases();`,
        },
        prelude,
        "signals",
        { meta: null, na: new Set() },
        "read",
        ".",
        [],
      ),
  );

// Serial: the bundles record what ran on globalThis
describe("prelude", () => {
  test.serial("runs at bundle load, before the cases", async () => {
    expect.assertions(1);
    expect(await withPrelude(true)).toEqual(["prelude", "cases"]);
  });
  test.serial("is left out with --no-prelude", async () => {
    expect.assertions(1);
    expect(await withPrelude(false)).toEqual(["cases"]);
  });
  // Why entryOf calls the prelude instead of importing it bare (a bare import once left none)
  test.serial(
    "characterization (Bun 1.4.4): a named sideEffects-false package's bare import is dropped",
    async () => {
      expect.assertions(1);
      const order = await ran(
        { "effects.js": 'globalThis.ran.push("effects");' },
        (dir) => `import ${JSON.stringify(`${dir}/effects.js`)};\nglobalThis.ran.push("entry");`,
      );
      expect(order).toEqual(["entry"]);
    },
  );
});

describe("rootPlugin", () => {
  test("resolves the package's own `stage1/src/…` imports into the root tree", async () => {
    expect.assertions(1);
    const dir = mkdtempSync(`${tmpdir()}/stage1-bench-root-`);
    try {
      mkdirSync(`${dir}/root/src`, { recursive: true });
      writeFileSync(`${dir}/root/src/probe.ts`, 'export const where = "the root tree";');
      writeFileSync(
        `${dir}/entry.js`,
        'import { where } from "stage1/src/probe.ts";\nglobalThis.where = where;',
      );
      const js = await bunBundle({ entry: `${dir}/entry.js`, root: `${dir}/root` });
      expect(js).toContain("the root tree");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("scratch (bundles, diag --keep)", () => {
  test("is a dot-directory, which bench/tsconfig.json's include skips", () => {
    expect.assertions(1);
    // Bundles there would fail bench's `tsc --noEmit` (checkJs) while a run lasts
    expect(basename(SCRATCH)).toStartWith(".");
  });
});

describe("minifiers (second pass)", () => {
  test("are the exact versions bench/package.json pins", async () => {
    expect.assertions(1);
    const { devDependencies } = (await Bun.file(`${INFRA}/package.json`).json()) as {
      devDependencies: Record<string, string>;
    };
    expect(minifierVersions()).toEqual({
      terser: devDependencies["terser"],
      swc: devDependencies["@swc/core"],
    });
  });
});

describe("shared tools (the root's install)", () => {
  test("Playwright is the version the root package.json pins", async () => {
    expect.assertions(1);
    // The root's pin, not bench's: bench resolves Playwright by walking up to the root's install
    const { devDependencies } = (await Bun.file(`${TREE}/package.json`).json()) as {
      devDependencies: Record<string, string>;
    };
    expect(playwrightVersion()).toBe(devDependencies["@playwright/test"]);
  });
});

const proc = (
  round: number,
  column: string,
  busy?: number,
): { round: number; engine: string; column: string; group: string; busy?: number } => ({
  round,
  engine: "bun",
  column,
  group: "read",
  ...(busy !== undefined && { busy }),
});

/** A round's meta with only the load fields the report reads. */
const meta = (round: number, extra: Partial<RoundMeta>): RoundMeta => ({
  round,
  start: "",
  ms: 1000,
  waitedS: 0,
  before: { busyOthers: 0, foreign: [] },
  sched: "",
  schedIdle: 0,
  outsideScope: 0,
  busyMean: 0.1,
  busyMax: 0.5,
  pressureMs: 0,
  contended: false,
  ...extra,
});

/** CPU counters `at` ms: `busy` of `total` /proc/stat ticks, the scope's CPU time `scopeUs`. */
const counters = (at: number, busy: number, total: number, scopeUs: number): Counters => ({
  at,
  busy,
  total,
  steal: 0,
  scopeUs,
  pressureUs: 0,
});

describe("windowBusy", () => {
  // Regression: a run's sampler read 12.86 cores in a few-ms window at a round's end
  test("reads nothing over a window shorter than MIN_WINDOW_MS", () => {
    expect.assertions(1);
    expect(windowBusy(counters(0, 0, 0, 0), counters(MIN_WINDOW_MS - 95, 1, 2, 0))).toBeUndefined();
  });
  test("reads every core's busy share less the scope's over a longer window", () => {
    expect.assertions(1);
    // Every tick busy, the scope one core for 1 s
    expect(windowBusy(counters(0, 0, 0, 0), counters(1000, 1600, 1600, 1_000_000))).toBe(
      cpus().length - 1,
    );
  });
  test("reads a window on the CPUs a pinned run may use as that many cores", () => {
    expect.assertions(1);
    // 8 CPUs counted, every tick of theirs busy for 1 s
    expect(
      windowBusy(
        { ...counters(0, 0, 0, 0), threads: 8 },
        { ...counters(1000, 800, 800, 0), threads: 8 },
      ),
    ).toBe(8);
  });
});

describe("tickWindow (the sampler)", () => {
  test("grows a window too short to read into the next tick", () => {
    expect.assertions(1);
    const last = counters(0, 0, 0, 0);
    expect(tickWindow(last, counters(MIN_WINDOW_MS - 95, 1, 2, 0)).from).toBe(last);
  });
  test("reads the steal in a window as cores of the CPUs counted", () => {
    expect.assertions(1);
    // 2 CPUs, 200 ticks in 1 s: 50 of them steal
    const from = { ...counters(0, 0, 0, 0), threads: 2 };
    expect(tickWindow(from, { ...from, at: 1000, busy: 50, total: 200, steal: 50 }).steal).toBe(
      0.5,
    );
  });
});

describe("loadBetween (a process's load)", () => {
  test("gives the busy cores and the steal in them", () => {
    expect.assertions(1);
    const from = { ...counters(0, 0, 0, 0), threads: 2 };
    expect(loadBetween(from, { ...from, at: 1000, busy: 100, total: 200, steal: 25 })).toEqual({
      busy: 1,
      steal: 0.25,
    });
  });
  test("records no steal on a machine without any", () => {
    expect.assertions(1);
    const from = { ...counters(0, 0, 0, 0), threads: 2 };
    expect(loadBetween(from, { ...from, at: 1000, busy: 100, total: 200 })).toEqual({ busy: 1 });
  });
});

/**
 * A `Probe` whose windows read `busy` in turn (the last one again after the list), each 100 ms on
 * its clock, and whose benchmark-like processes are `foreign` for that many scans of `scanMs` each.
 */
const probe = (
  busy: readonly number[],
  foreign = 0,
  scanMs = 0,
): Probe & { windows: () => number } => {
  let at = 0;
  let read = 0;
  let scans = 0;
  return {
    window: () => {
      at += 100;
      // A wait that never ends would spin on resolved promises, past any test timeout
      if (read >= 10_000) return Promise.reject(new Error("waitQuiet read 10 000 windows"));
      return Promise.resolve(busy[Math.min(read++, busy.length - 1)]);
    },
    foreign: () => {
      at += scanMs;
      return scans++ < foreign ? ["1 bench-bun other run"] : [];
    },
    now: () => at,
    sleep: (ms) => {
      at += ms;
      return Promise.resolve();
    },
    windows: () => read,
  };
};

describe("waitQuiet", () => {
  test("passes a quiet machine in three windows, with no wait", async () => {
    expect.assertions(1);
    const quiet = probe([0.1]);
    const out = await waitQuiet(0.25, 10, true, quiet);
    expect({ quiet: out.quiet, waitedS: out.waitedS, windows: quiet.windows() }).toEqual({
      quiet: true,
      waitedS: 0,
      windows: 3,
    });
  });
  test("starts over after a loud window", async () => {
    expect.assertions(1);
    // Quiet from the fourth window on: the wait is the first three's 0.3 s
    const out = await waitQuiet(0.25, 10, false, probe([0.2, 0.2, 0.3, 0.2]));
    expect(out.waitedS).toBeCloseTo(0.3, 9);
  });
  // A steady load just over the threshold reads under it in some 100-ms windows (0.1-core steps)
  test("never passes a load whose windows are loud every third one", async () => {
    expect.assertions(1);
    const out = await waitQuiet(
      0.25,
      5,
      false,
      probe(Array.from({ length: 99 }, (_, at) => (at % 3 === 2 ? 0.3 : 0.2))),
    );
    expect(out.quiet).toBe(false);
  });
  test("ends a wait at maxS, with the last window's reading", async () => {
    expect.assertions(1);
    const out = await waitQuiet(0.25, 2, false, probe([0.5]));
    expect({ quiet: out.quiet, busy: out.busy, waitedS: out.waitedS }).toEqual({
      quiet: false,
      busy: 0.5,
      waitedS: 2.1,
    });
  });
  test("finishes a run of quiet windows begun before maxS", async () => {
    expect.assertions(1);
    // The quiet windows begin at 0.1 s and end at 0.4 s
    const out = await waitQuiet(0.25, 0.15, false, probe([0.5, 0.1]));
    expect({ quiet: out.quiet, waitedS: out.waitedS }).toEqual({ quiet: true, waitedS: 0.1 });
  });
  test("still checks a quiet machine when no wait is left", async () => {
    expect.assertions(1);
    const { quiet } = await waitQuiet(0.25, 0, true, probe([0.1]));
    expect(quiet).toBe(true);
  });
  // Regression: the scan's own time used up a wait of 0 (smoke), so no window was ever read
  test("still checks a quiet machine when the scan used up the wait", async () => {
    expect.assertions(1);
    const { quiet } = await waitQuiet(0.25, 0, true, probe([0.1], 0, 30));
    expect(quiet).toBe(true);
  });
  test("waits while a benchmark-like process runs, counted in the wait", async () => {
    expect.assertions(1);
    // Three scans see it, each followed by a 1-s pause
    const out = await waitQuiet(0.25, 10, true, probe([0.1], 3));
    expect({ quiet: out.quiet, waitedS: out.waitedS }).toEqual({ quiet: true, waitedS: 3 });
  });
  test("is not quiet while a benchmark-like process outlasts maxS, the processes named", async () => {
    expect.assertions(1);
    const out = await waitQuiet(0.25, 2, true, probe([0.1], 99));
    expect({ quiet: out.quiet, foreign: out.foreign }).toEqual({
      quiet: false,
      foreign: ["1 bench-bun other run"],
    });
  });
  test("leaves benchmark-like processes to the caller without `scan` (the gate)", async () => {
    expect.assertions(1);
    const { quiet } = await waitQuiet(0.25, 10, false, probe([0.1], 99));
    expect(quiet).toBe(true);
  });
});

describe("benchLikeIn", () => {
  const ARGS: Record<number, string> = {
    10: "bun /x/bench/tool/bench.ts run store signals",
    11: `flock ${LOCK} systemd-run --user --scope -q -- timeout 1260 /x/bench-bun /x/bench/tool/bench.ts run store signals`,
    20: "/x/bench-node --expose-gc /x/bench/tool/hosts/node-host.mjs /x/b.mjs",
  };
  const found = (procs: { pid: number; ppid: number; comm: string }[]): string[] =>
    benchLikeIn(
      procs.map((entry) => ({ ...entry, state: "S", nice: 0, policy: 0 })),
      new Set(),
      (pid) => ARGS[pid] ?? "",
      () => false,
    );
  // Regression: a peer's queued `bench.ts` (its flock still waiting) kept a running run "not idle"
  // until it stopped as busy
  test("leaves out a peer's command waiting for the lock", () => {
    expect.assertions(1);
    const waiting = [
      { pid: 10, ppid: 1, comm: "bun" },
      { pid: 11, ppid: 10, comm: "flock" },
    ];
    expect(found(waiting)).toEqual([]);
  });
  // Regression: a queued flock whose command named a Playwright browser path matched as one
  test("leaves out a waiting flock whose command names Playwright's browsers", () => {
    expect.assertions(1);
    const queued = `flock -w 1200 ${LOCK} bash -c cmp /x/.cache/ms-playwright/chromium-1/chrome /y`;
    const procs = [
      { pid: 12, ppid: 1, comm: "bash", state: "S", nice: 0, policy: 0 },
      { pid: 13, ppid: 12, comm: "flock", state: "S", nice: 0, policy: 0 },
    ];
    expect(
      benchLikeIn(
        procs,
        new Set(),
        (pid) => (pid === 13 ? queued : "bash"),
        () => false,
      ),
    ).toEqual([]);
  });
  test("names a peer's bench host", () => {
    expect.assertions(1);
    expect(found([{ pid: 20, ppid: 1, comm: "bench-node" }])).toEqual([
      `20 bench-node ${ARGS[20]}`,
    ]);
  });
});

describe("benchLikeIn (containers)", () => {
  /** Recorded command lines of a container WebKit run, and an unrelated container's. */
  const ARGS: Record<number, string> = {
    30: "/x/bench-podman --cgroup-manager=cgroupfs run --rm -i --init c7f896c7 sh -c …",
    31: "/usr/bin/conmon --api-version 1 -c 0f3d -u 0f3d -n festive_hopper",
    32: "/tmp/bench-pw /stage1-bench/pw-server.mjs /stage1-bench/playwright-core webkit {} 1:2/1",
    33: "/ms-playwright/webkit-2388/minibrowser-wpe/bin/MiniBrowser --inspector-pipe --headless",
    40: "podman run --rm -it ghcr.io/example/firefox:latest",
    41: "/usr/bin/conmon --api-version 1 -c 9a1b -u 9a1b -n eager_lovelace",
  };
  const PROCS = [
    { pid: 30, ppid: 1, comm: "bench-podman", state: "S", nice: 0, policy: 0 },
    { pid: 31, ppid: 1, comm: "conmon", state: "S", nice: 0, policy: 0 },
    { pid: 32, ppid: 31, comm: "node-MainThread", state: "S", nice: 0, policy: 0 },
    { pid: 33, ppid: 32, comm: "MiniBrowser", state: "S", nice: 0, policy: 0 },
    { pid: 40, ppid: 1, comm: "podman", state: "S", nice: 0, policy: 0 },
    { pid: 41, ppid: 1, comm: "conmon", state: "S", nice: 0, policy: 0 },
  ];
  const found = (pids: number[], inScope: (pid: number) => boolean): string[] =>
    benchLikeIn(
      PROCS.filter(({ pid }) => pids.includes(pid)),
      new Set(),
      (pid) => ARGS[pid] ?? "",
      inScope,
    );
  test("names another scope's containerized browser", () => {
    expect.assertions(1);
    expect(found([33], () => false)).toEqual([`33 MiniBrowser ${ARGS[33]}`]);
  });
  test("names another run's container server (bench-pw)", () => {
    expect.assertions(1);
    expect(found([32], () => false)).toEqual([`32 node-MainThread ${ARGS[32]}`]);
  });
  test("leaves out an unrelated container's podman and conmon", () => {
    expect.assertions(1);
    expect(found([40, 41], () => false)).toEqual([]);
  });
  test("leaves out this run's own container, in its scope", () => {
    expect.assertions(1);
    expect(found([30, 31, 32, 33], () => true)).toEqual([]);
  });
});

/**
 * A recorded run's processes (`timeout` → bench-bun; pids renumbered): a container WebKit engine
 * (podman's conmon and fuse-overlayfs daemonized to systemd --user 1159) and a Chromium engine,
 * whose crash handlers were daemonized there too. All but systemd --user sit in the run's scope.
 */
const RUN: Proc[] = [
  [9, 8, "timeout"],
  [10, 9, "bench-bun"],
  [12, 10, "bench-podman"],
  [13, 12, "exe"],
  [14, 1159, "fuse-overlayfs"],
  [15, 1159, "conmon"],
  [16, 15, "podman-init"],
  [17, 16, "node-MainThread"],
  [18, 17, "bash"],
  [19, 18, "MiniBrowser"],
  [20, 10, "chrome"],
  [21, 1159, "chrome_crashpad"],
  [22, 20, "chrome"],
].map(([pid, ppid, comm]) => ({
  pid: Number(pid),
  ppid: Number(ppid),
  comm: String(comm),
  state: "S",
  nice: 0,
  policy: 0,
}));
const SELF = 10;
const ANCESTORS = new Set([9, 8]);
const SCOPE = new Set(RUN.map(({ pid }) => pid));
const ARMS = { webkit: [17], chrome: [20] };

describe("engineTree", () => {
  // A container engine's scheduling reset covers exactly these: never another engine's processes
  test("covers a container's conmon, init, server, and browser, and nothing else", () => {
    expect.assertions(1);
    expect(
      [...engineTree(RUN, SELF, ANCESTORS, SCOPE, [17])].toSorted((left, right) => left - right),
    ).toEqual([15, 16, 17, 18, 19]);
  });
  test("stops a host browser's tree at the browser, whose parent is the run", () => {
    expect.assertions(1);
    expect(
      [...engineTree(RUN, SELF, ANCESTORS, SCOPE, [20])].toSorted((left, right) => left - right),
    ).toEqual([20, 22]);
  });
});

describe("ownersOf", () => {
  // Regression: counted from the scope, ananicy-cpp's crashpad rule (SCHED_IDLE) failed every run
  test("leaves out the crash handler a Chromium engine left in the run's scope", () => {
    expect.assertions(1);
    expect(ownersOf(RUN, SELF, ANCESTORS, SCOPE, ARMS).has(21)).toBe(false);
  });
  test("gives each engine its own processes", () => {
    expect.assertions(1);
    const owners = ownersOf(RUN, SELF, ANCESTORS, SCOPE, ARMS);
    expect([owners.get(19), owners.get(22)]).toEqual(["webkit", "chrome"]);
  });
  test("gives the run's other descendants to the run itself", () => {
    expect.assertions(1);
    expect(ownersOf(RUN, SELF, ANCESTORS, SCOPE, ARMS).get(13)).toBe("");
  });
  // Regression: tree accounting adopts the crash handler (SCHED_IDLE), which failed a smoke run
  test("leaves out a crash handler the run adopted", () => {
    expect.assertions(1);
    const adopted = {
      pid: 23,
      ppid: SELF,
      comm: "chrome_crashpad",
      state: "S",
      nice: 0,
      policy: 5,
    };
    expect(ownersOf([...RUN, adopted], SELF, ANCESTORS, SCOPE, ARMS).has(23)).toBe(false);
  });
  test("leaves out a zombie of the run's", () => {
    expect.assertions(1);
    const zombie = { pid: 24, ppid: SELF, comm: "chrome", state: "Z", nice: 0, policy: 0 };
    expect(ownersOf([...RUN, zombie], SELF, ANCESTORS, SCOPE, ARMS).has(24)).toBe(false);
  });
});

/** A round's scheduling with one SCHED_IDLE process (ananicy-cpp's node rule: nice 16). */
const idle = (byEngine: Record<string, { idle: number; outsideScope: number }>) => ({
  summary: "node-MainThread 16/5×1",
  idle: 1,
  outsideScope: 0,
  byEngine: Object.fromEntries(
    Object.entries(byEngine).map(([engine, counts]) => [
      engine,
      { summary: "node-MainThread 16/5×1", ...counts },
    ]),
  ),
});

describe("schedProblems", () => {
  // Regression: filed as the run's own, it made `run` exit 1 for an information engine
  test("files an engine's SCHED_IDLE process under that engine", () => {
    expect.assertions(1);
    expect(schedProblems(0, [], idle({ webkit: { idle: 1, outsideScope: 0 } }))).toEqual([
      { text: "round 1: webkit: 1 processes SCHED_IDLE: node-MainThread 16/5×1", engine: "webkit" },
    ]);
  });
  test("files a SCHED_IDLE process of no engine as the run's own", () => {
    expect.assertions(1);
    expect(schedProblems(0, [], idle({})).map(({ engine }) => engine)).toEqual([undefined]);
  });
  test("files an engine's processes outside the run's scope under that engine", () => {
    expect.assertions(1);
    const sched = { ...idle({ webkit: { idle: 0, outsideScope: 2 } }), idle: 0 };
    expect(schedProblems(0, [], sched)).toEqual([
      {
        text: "round 1: webkit: 2 processes outside the run's scope: node-MainThread 16/5×1",
        engine: "webkit",
      },
    ]);
  });
});

describe("taskSched", () => {
  // Recorded: container Firefox under the image's plain node (ananicy-cpp's node rule)
  test("fails threads on SCHED_IDLE", () => {
    expect.assertions(1);
    expect(taskSched([{ comm: "firefox", nice: -4, policy: 5 }]).bad).toEqual(["-4/5×1 (firefox)"]);
  });
  // Recorded: ananicy-cpp's podman rule (Service) before the rename
  test("fails a positive nice on SCHED_OTHER", () => {
    expect.assertions(1);
    expect(taskSched([{ comm: "exe", nice: 10, policy: 0 }]).bad).toEqual(["10/0×1 (exe)"]);
  });
  // Recorded: WebKit's disk thread, Firefox's audio thread, and ananicy-cpp's firefox rule
  const OWN = [
    { comm: "WPEWebP:disk$0", nice: 19, policy: 3 },
    { comm: "AudioIP~allback", nice: 0, policy: 2 },
    { comm: "Isolated Web Co", nice: -4, policy: 0 },
    { comm: "WPEWebProcess", nice: 0, policy: 0 },
  ];
  test("does not fail a browser's own thread policies or a negative nice", () => {
    expect.assertions(1);
    expect(taskSched(OWN).bad).toEqual([]);
  });
  test("notes every thread off SCHED_OTHER at nice 0", () => {
    expect.assertions(1);
    expect(taskSched(OWN).notes).toEqual([
      "19/3×1 (WPEWebP:disk$0)",
      "0/2×1 (AudioIP~allback)",
      "-4/0×1 (Isolated Web Co)",
    ]);
  });
});

describe("engineNa", () => {
  test("runs a heap group as n/a on an engine with no heap reading", () => {
    expect.assertions(1);
    expect(engineNa(ENGINES["webkit"], store.heapGroups, "mem")).toBe(true);
  });
  test("runs a heap group on an engine with a heap reading", () => {
    expect.assertions(1);
    expect(engineNa(ENGINES["firefox"], store.heapGroups, "mem")).toBe(false);
  });
  test("runs the other groups on an engine with no heap reading", () => {
    expect.assertions(1);
    expect(engineNa(ENGINES["webkit"], store.heapGroups, "read")).toBe(false);
  });
});

describe("exitCode", () => {
  test("is 0 when every problem is an information engine's", () => {
    expect.assertions(1);
    expect(exitCode(["webkit", "firefox"])).toBe(0);
  });
  test("is 1 when a judged engine has a problem", () => {
    expect.assertions(1);
    expect(exitCode(["webkit", "chrome"])).toBe(1);
  });
  test("is 1 for a problem of the run's own", () => {
    expect.assertions(1);
    expect(exitCode([undefined])).toBe(1);
  });
});

/** An A/A record of one case: per round, the twin's median is the base's × `drift(round)`. */
const aaRun = (drifts: Record<string, (round: number) => number>): RunRecord => {
  const rounds = 12;
  const cell = (scale: (round: number) => number): { ops: number; rounds: number[][] } => ({
    ops: 1000,
    rounds: Array.from({ length: rounds }, (_, round) => [10 * scale(round)]),
  });
  return {
    date: "2026-11-27T00:00:00.000Z",
    seconds: 1,
    smoke: false,
    rounds,
    roundsPlanned: rounds,
    cases: ".",
    minify: "terser",
    columns: ["base", "base~aa"],
    engines: Object.keys(drifts),
    versions: {},
    gate: "",
    bundles: {},
    wall: Object.fromEntries(
      Object.keys(drifts).map((engine) => [
        engine,
        { base: { read: 12_000 }, "base~aa": { read: 12_000 } },
      ]),
    ),
    results: Object.fromEntries(
      Object.entries(drifts).map(([engine, drift]) => [
        engine,
        { read4: { suite: "read", columns: { base: cell(() => 1), "base~aa": cell(drift) } } },
      ]),
    ),
    errors: [],
  };
};

/** Engines with walls (a smoke-sized record's) but no A/A σ: no A/A run and no fallback. */
const noSigma = (target = "geo:2%"): string => {
  const run = { ...aaRun({ firefox: () => 1, webkit: () => 1 }), results: {} };
  const input = {
    runs: [{ file: "store/fw.json", run }],
    columns: ["base", "base~aa"],
    engines: ["firefox", "webkit"],
    cases: ".",
    groups: 1,
    pageEngines: 2,
  };
  return planText(input, parseTarget(target), 1200);
};

/**
 * planText for `engines` (A/A records of 12 rounds, the twin `drift` off) whose columns each take
 * `seconds` a round, for `target`.
 */
const slowPlan = (
  engines: string[],
  seconds: number,
  drift: (round: number) => number = () => 1.01,
  target = "geo:2%",
): string => {
  const run = aaRun(Object.fromEntries(engines.map((engine) => [engine, drift])));
  const wall = Object.fromEntries(
    engines.map((engine) => [
      engine,
      { base: { read: seconds * 12_000 }, "base~aa": { read: seconds * 12_000 } },
    ]),
  );
  const input = {
    runs: [{ file: "store/aa.json", run: { ...run, wall } }],
    columns: ["base", "base~aa"],
    engines,
    cases: ".",
    groups: 1,
    pageEngines: 0,
  };
  return planText(input, parseTarget(target), 1200);
};

describe("sigmaOf", () => {
  test("takes no A/A σ from an older version's block run, whose rounds mix treatments", () => {
    expect.assertions(1);
    const run: RunRecord = {
      ...aaRun({ bun: (round) => (round % 2 === 0 ? 1.1 : 0.9) }),
      yield: { arms: ["off", "idle"], blockRounds: 4, blockSeed: 1, settings: {}, problems: [] },
    };
    expect(sigmaOf([{ file: "store/blocks.json", run }], "bun", ".")?.from).toBe(
      "store A/A, built in",
    );
  });
});

/** planText for bun (A/A within 1%) and node (A/A ±30%: no count reaches geo 2%), 1 s a round each. */
const reachSplit = (): string => {
  const run = aaRun({ bun: () => 1.01, node: (round) => (round % 2 === 0 ? 1.3 : 0.77) });
  const wall = Object.fromEntries(
    ["bun", "node"].map((engine) => [
      engine,
      { base: { read: 12_000 }, "base~aa": { read: 12_000 } },
    ]),
  );
  const input = {
    runs: [{ file: "store/aa.json", run: { ...run, wall } }],
    columns: ["base", "base~aa"],
    engines: ["bun", "node"],
    cases: ".",
    groups: 1,
    pageEngines: 0,
  };
  return planText(input, parseTarget("geo:2%"), 1200);
};

describe("planText (an engine out of reach)", () => {
  test("plans no rounds when one judged engine reaches the target and another cannot", () => {
    expect.assertions(1);
    expect(reachSplit()).toMatch(/: bun \d+, node none -> none up to 100 rounds/u);
  });
  // Regression: an engine out of reach dropped the smaller engine sets
  test("still lists the smaller engine sets", () => {
    expect.assertions(1);
    expect(reachSplit()).toContain("smaller engine sets in this budget");
  });
});

describe("planText", () => {
  test("counts the rounds the judged engines need, not an information engine's", () => {
    expect.assertions(1);
    // bun's twin within ±0.5% of its base, webkit's ±20%: webkit alone would need many more rounds
    const run = aaRun({
      bun: (round) => (round % 2 === 0 ? 1.005 : 0.995),
      webkit: (round) => (round % 2 === 0 ? 1.2 : 0.8),
    });
    const input = {
      runs: [{ file: "store/aa.json", run }],
      columns: ["base", "base~aa"],
      engines: ["bun", "webkit"],
      cases: ".",
      groups: 1,
      pageEngines: 1,
    };
    const text = planText(input, parseTarget("geo:2%"), 1200);
    expect(text).toMatch(/: bun (?<rounds>\d+) -> \k<rounds> rounds /u);
  });
  test("gives *'s chance for the judged engines only", () => {
    expect.assertions(1);
    // As above: webkit's ±20% would reach 80% within no budget
    const run = aaRun({
      bun: (round) => (round % 2 === 0 ? 1.005 : 0.995),
      webkit: (round) => (round % 2 === 0 ? 1.2 : 0.8),
    });
    const input = {
      runs: [{ file: "store/aa.json", run }],
      columns: ["base", "base~aa"],
      engines: ["bun", "webkit"],
      cases: ".",
      groups: 1,
      pageEngines: 1,
    };
    expect(planText(input, parseTarget("geo:2%"), 1200)).toMatch(
      /catches geo 2% at \d+ rounds: bun \d+%$/mu,
    );
  });
  // Regression: an unknown σ counted as MIN_ROUNDS, and as reaching 80%
  test("leaves the rounds open for engines with no A/A σ", () => {
    expect.assertions(1);
    expect(noSigma()).toMatch(
      /: firefox \?, webkit \? -> at least 6 rounds minutes unknown \(no A\/A σ for firefox, webkit;/u,
    );
  });
  test("leaves the chance of * open for engines with no A/A σ", () => {
    expect.assertions(1);
    expect(noSigma()).toContain("catches geo 2% at 6 rounds: firefox ?, webkit ?");
  });
  test("plans no rounds for a target at the floor, and gives *'s chance at the most that fit", () => {
    expect.assertions(3);
    const text = slowPlan(["bun", "node"], 1, (round) => [1.01, 0.99][round % 2], "geo:1%");
    expect(text).toContain(
      ": bun none, node none -> none up to 100 rounds (at the 1% floor or under it, * marks a change at most about half the time) (the 20-min budget fits",
    );
    expect(text).toMatch(
      /catches geo 1% at \d+ rounds, the most where it peaks that fit: bun \d+%, node \d+%$/mu,
    );
    // Nothing a smaller set or more rounds would reach
    expect(text).not.toMatch(/unclean cells|smaller engine sets/u);
  });
  test("plans no rounds for a target at the floor on engines with no A/A σ either", () => {
    expect.assertions(1);
    expect(noSigma("geo:1%")).toContain(
      ": firefox ?, webkit ? -> none up to 100 rounds (at the 1%",
    );
  });
  test("plans the most rounds any judged engine needs", () => {
    expect.assertions(1);
    // σ 1.57% and 1.04%: a 2% geomean caught 80% of the time from 12 and from 6 rounds
    const run = aaRun({
      bun: (round) => [1.015, 0.985][round % 2],
      node: (round) => [1.01, 0.99][round % 2],
    });
    const input = {
      runs: [{ file: "store/aa.json", run }],
      columns: ["base", "base~aa"],
      engines: ["bun", "node"],
      cases: ".",
      groups: 1,
      pageEngines: 0,
    };
    expect(planText(input, parseTarget("geo:2%"), 1200)).toContain(
      ": bun 12, node 6 -> 12 rounds ",
    );
  });
  // Regression: plan gave `*`'s power at 6 rounds when the budget fit fewer
  test("says no * is possible when the budget fits fewer than 6 rounds", () => {
    expect.assertions(1);
    // 0.4 + 2 × 100 s per round, 5.3 s setup: 5.3 + (4 + 1.15) × 200.4 = 1037 ≤ 1200 < 1238
    expect(slowPlan(["bun"], 100)).toContain(
      "no `*` possible: the 20-min budget fits 5 rounds, fewer than the 6 the sign test needs",
    );
  });
  test("names a smaller engine set that fits 6 rounds, with *'s chance there", () => {
    expect.assertions(1);
    // bun and node: 320.4 s per round, 3 fit; bun alone: 160.4 s, 7 fit, so 6 (where * peaks)
    expect(slowPlan(["bun", "node"], 80)).toMatch(/^ {2}bun: 160\.4 s, 6 rounds: bun \d+%$/mu);
  });
  // Regression: a normal-model count planned 12 rounds for a cloud record's case 5%, where * caught
  // it 62% of the time (80% from 20)
  test("plans the rounds where * catches the target 80% of the time, as the reach line says", () => {
    expect.assertions(1);
    // σ 1.57%: a 2% geomean caught 51% of the time in 6 rounds, 75% in 9 and 88% in 12 (rulePower)
    expect(slowPlan(["bun"], 1, (round) => [1.015, 0.985][round % 2])).toMatch(
      /: bun 12 -> 12 rounds .*\n.*\n.*catches geo 2% at 12 rounds: bun 88%$/mu,
    );
  });
  test("plans the largest count where * peaks that fits, not the last round that fits", () => {
    expect.assertions(1);
    // σ 2.1% needs 17 rounds; 0.4 + 2 × 70 s per round: 5.3 + (7 + 1.15) × 140.4 = 1150 ≤ 1200, so
    // 8 fit, and 6 run (Regression: plan gave * at 8)
    expect(slowPlan(["bun"], 70, (round) => [1.02, 0.98][round % 2])).toMatch(
      /catches geo 2% at 6 rounds, the most where it peaks that fit/u,
    );
  });
});

describe("sigmaOf (loud cells)", () => {
  test("leaves a loud round out of the A/A σ", () => {
    expect.assertions(1);
    // The twin ±1% every round but round 4, twice the base: in a cell a process saw 3 cores busy in
    const run: RunRecord = {
      ...aaRun({ bun: (round) => [1.01, 0.99][round % 2] * (round === 3 ? 2 : 1) }),
      busyMax: 1,
      procs: [{ round: 3, engine: "bun", column: "base", group: "read", ms: 1, busy: 3 }],
    };
    expect(sigmaOf([{ file: "store/aa.json", run }], "bun", ".")?.caseMed).toBeLessThan(0.011);
  });
});

describe("busyMaxFor", () => {
  test("scales the loud threshold to a 2-CPU run: 0.25 cores", () => {
    expect.assertions(1);
    expect(busyMaxFor(2, false)).toBe(0.25);
  });
  test("keeps 1 core from 8 CPUs up", () => {
    expect.assertions(1);
    expect([busyMaxFor(8, false), busyMaxFor(16, false), busyMaxFor(64, false)]).toEqual([1, 1, 1]);
  });
  test("is BENCH_BUSY_MAX's value unscaled when it is set", () => {
    expect.assertions(1);
    // BUSY_MAX is BENCH_BUSY_MAX's value, 1 when unset
    expect(busyMaxFor(2, true)).toBe(1);
  });
});

describe("load bursts", () => {
  test("name the round's process with the most load from others", () => {
    expect.assertions(1);
    const procs = [proc(0, "a", 3), proc(1, "a", 0.2), proc(1, "b", 0.6)];
    expect(peakOf(procs, 1, 1).peak).toEqual({ proc: "bun b read", busy: 0.6 });
  });
  test("flag a round whose peak process ran with more than the run's busyMax cores busy", () => {
    expect.assertions(1);
    // A 2-CPU run's threshold
    expect([
      peakOf([proc(0, "a", 0.26)], 0, 0.25).burst,
      peakOf([proc(0, "a", 0.25)], 0, 0.25).burst,
    ]).toEqual([true, false]);
  });
  test("give no peak without per-process reads (old records)", () => {
    expect.assertions(1);
    expect(peakOf([proc(0, "a")], 0, 1)).toEqual({ burst: false });
  });
});

/** A finished host process of a (round, engine, group) cell. */
const finished = (column: string, extra: Partial<ProcRecord> = {}): ProcRecord => ({
  round: 0,
  engine: "bun",
  column,
  group: "read",
  ms: 900,
  ...extra,
});

describe("redoDue", () => {
  test("redoes a cell one of whose processes saw more than cleanMax cores busy", () => {
    expect.assertions(1);
    expect(redoDue([finished("a", { busy: 0.2 }), finished("b", { busy: 0.6 })], 0.5, false)).toBe(
      true,
    );
  });
  test("does not redo a cell whose processes stayed at cleanMax or under", () => {
    expect.assertions(1);
    expect(redoDue([finished("a", { busy: 0.5 }), finished("b", { busy: 0.1 })], 0.5, false)).toBe(
      false,
    );
  });
  // Light load: a reading between the clean and loud thresholds is left out, so it is redone too
  test("redoes a 2-CPU run's cell that read between its clean and loud thresholds", () => {
    expect.assertions(1);
    expect(redoDue([finished("a", { busy: 0.2 })], cleanMaxFor(0.25), false)).toBe(true);
  });
  test("redoes a cell at most once", () => {
    expect.assertions(1);
    expect(redoDue([finished("a", { busy: 3, redo: true })], 0.5, false)).toBe(false);
  });
  test("does not redo a cell with a failed process", () => {
    expect.assertions(1);
    expect(
      redoDue([finished("a", { busy: 3 }), finished("b", { error: "exit 1" })], 0.5, false),
    ).toBe(false);
  });
  test("does not redo processes too short for a load reading", () => {
    expect.assertions(1);
    expect(redoDue([finished("a"), finished("b")], 0.5, false)).toBe(false);
  });
  test("does not redo a heap group, whose mem cases are never masked", () => {
    expect.assertions(1);
    expect(redoDue([finished("a", { busy: 3 })], 0.5, true)).toBe(false);
  });
});

describe("cellClean", () => {
  test("is false when a counted process of the cell was loud", () => {
    expect.assertions(1);
    expect(cellClean([finished("a", { busy: 0.1 }), finished("b", { busy: 2 })], false, 1)).toBe(
      false,
    );
  });
  test("is true when only a process a redo replaced was loud", () => {
    expect.assertions(1);
    const procs = [finished("a", { busy: 2, replaced: true }), finished("a", { busy: 0.1 })];
    expect(cellClean(procs, false, 1)).toBe(true);
  });
  test("is true for a loud heap group (mem cases are never masked)", () => {
    expect.assertions(1);
    expect(cellClean([finished("a", { busy: 2 })], true, 1)).toBe(true);
  });
  test("counts at the run's threshold", () => {
    expect.assertions(1);
    expect(cellClean([finished("a", { busy: 0.3 })], false, 0.25)).toBe(false);
  });
  test("is undefined when no process ran (no round for the cell)", () => {
    expect.assertions(1);
    expect(cellClean([], false, 1)).toBeUndefined();
  });
});

describe("passUnclean", () => {
  test("is true when a process saw more than cleanMax cores busy", () => {
    expect.assertions(1);
    expect(passUnclean([finished("a", { busy: 0.1 }), finished("b", { busy: 0.2 })], 0.125)).toBe(
      true,
    );
  });
  test("is false at cleanMax and without readings", () => {
    expect.assertions(1);
    expect(passUnclean([finished("a", { busy: 0.125 }), finished("b")], 0.125)).toBe(false);
  });
});

describe("busyWindow", () => {
  test("adds a cell with a counted process over the clean threshold as left out", () => {
    expect.assertions(1);
    const cell = [finished("a", { busy: 0.1 }), finished("b", { busy: 0.2 })];
    expect(busyWindow([false], cell, { cleanMax: 0.125, heap: false })).toEqual([false, true]);
  });
  test("adds a cell whose counted processes read at the clean threshold or under as clean", () => {
    expect.assertions(1);
    const cell = [finished("a", { busy: 0.1 }), finished("b", { busy: 0.125 })];
    expect(busyWindow([true], cell, { cleanMax: 0.125, heap: false })).toEqual([true, false]);
  });
  test("reads a cell's redo that counted, not the pass it replaced", () => {
    expect.assertions(1);
    const cell = [
      finished("a", { busy: 2, replaced: true }),
      finished("a", { busy: 0.1, redo: true }),
    ];
    expect(busyWindow([], cell, { cleanMax: 0.125, heap: false })).toEqual([false]);
  });
  test("stays as it was over a cell without readings", () => {
    expect.assertions(1);
    expect(
      busyWindow([true], [finished("a"), finished("b", { busy: 2, replaced: true })], {
        cleanMax: 1,
        heap: false,
      }),
    ).toEqual([true]);
  });
  test("stays as it was over a heap group's loud cell (mem cases are never masked)", () => {
    expect.assertions(1);
    expect(
      busyWindow([false], [finished("a", { busy: 2 })], { cleanMax: 0.125, heap: true }),
    ).toEqual([false]);
  });
  test("keeps the last BUSY_CELLS cells", () => {
    expect.assertions(1);
    const full = [true, ...Array.from({ length: BUSY_CELLS - 1 }, () => false)];
    expect(
      busyWindow(full, [finished("a", { busy: 0 })], { cleanMax: 0.125, heap: false }),
    ).toEqual(Array.from({ length: BUSY_CELLS }, () => false));
  });
});

describe("gateTally", () => {
  const clean = { cleanMax: 0.125, heap: false };
  test("sums the gates' seconds", () => {
    expect.assertions(1);
    const gates = gateTally();
    expect([gates.add(100), gates.add(50.5)]).toEqual([100, 150.5]);
  });
  test("caps a gate at what the gates since the last clean cell left of IDLE_WAIT_S, a busy stop", () => {
    expect.assertions(1);
    const gates = gateTally();
    gates.add(100);
    gates.add(50);
    expect(gates.limit(IDLE_WAIT_S)).toEqual({ maxS: IDLE_WAIT_S - 150, stop: "busy" });
  });
  test("leaves no wait past the first windows once the gates waited IDLE_WAIT_S in all", () => {
    expect.assertions(1);
    const gates = gateTally();
    gates.add(IDLE_WAIT_S);
    expect(gates.limit(IDLE_WAIT_S)).toEqual({ maxS: 0, stop: "busy" });
  });
  test("caps a gate at what the budget leaves when that is shorter, a budget stop", () => {
    expect.assertions(1);
    const gates = gateTally();
    gates.add(200);
    expect(gates.limit(60)).toEqual({ maxS: 60, stop: "budget" });
  });
  test("starts again after a clean timed cell", () => {
    expect.assertions(1);
    const gates = gateTally();
    gates.add(200);
    gates.after([finished("a", { busy: 0.1 }), finished("b", { busy: 0.125 })], clean);
    expect(gates.limit(IDLE_WAIT_S)).toEqual({ maxS: IDLE_WAIT_S, stop: "busy" });
  });
  test("keeps the gates' seconds over a cell left out", () => {
    expect.assertions(1);
    const gates = gateTally();
    gates.add(200);
    gates.after([finished("a", { busy: 0.1 }), finished("b", { busy: 0.2 })], clean);
    expect(gates.limit(IDLE_WAIT_S)).toEqual({ maxS: IDLE_WAIT_S - 200, stop: "busy" });
  });
  test("keeps them over a heap group's cell and one without readings (no entry)", () => {
    expect.assertions(1);
    const gates = gateTally();
    gates.add(200);
    gates.after([finished("a", { busy: 0 })], { cleanMax: 0.125, heap: true });
    gates.after([finished("a"), finished("b", { busy: 0, replaced: true })], clean);
    expect(gates.limit(IDLE_WAIT_S)).toEqual({ maxS: IDLE_WAIT_S - 200, stop: "busy" });
  });
});

describe("afterCell", () => {
  const clean = { cleanMax: 0.125, heap: false };
  test("starts the gates' tally again after a clean cell", () => {
    expect.assertions(1);
    const gates = gateTally();
    gates.add(200);
    afterCell(gates, [], [finished("a", { busy: 0.1 })], clean);
    expect(gates.limit(IDLE_WAIT_S)).toEqual({ maxS: IDLE_WAIT_S, stop: "busy" });
  });
  test("stops the run once the window holds more than half of BUSY_CELLS left out", () => {
    expect.assertions(1);
    const half = Array.from({ length: BUSY_CELLS }, (_, at) => at >= BUSY_CELLS / 2);
    expect(afterCell(gateTally(), half, [finished("a", { busy: 0.2 })], clean).stop).toBe(true);
  });
});

/** A busy stop's window of BUSY_CELLS cells, `out` of them left out. */
const windowOf = (out: number): boolean[] =>
  Array.from({ length: BUSY_CELLS }, (_, at) => at < out);

describe("busyStop", () => {
  test("stops the run when more than half of the last BUSY_CELLS were left out", () => {
    expect.assertions(1);
    expect(busyStop(windowOf(BUSY_CELLS / 2 + 1))).toBe(true);
  });
  test("goes on with half of them left out", () => {
    expect.assertions(1);
    expect(busyStop(windowOf(BUSY_CELLS / 2))).toBe(false);
  });
  test("stops before BUSY_CELLS cells ran once more than half of BUSY_CELLS were left out", () => {
    expect.assertions(1);
    expect(busyStop(Array.from({ length: BUSY_CELLS / 2 + 1 }, () => true))).toBe(true);
  });
});

describe("newRecord", () => {
  const options: RunOptions = {
    selected: selectedCases(store, "."),
    sources: {
      signals: { variant: "signals", root: TREE },
      klass: { variant: "klass", root: TREE },
    },
    suite: store,
    columns: ["signals", "klass"],
    engines: ["bun"],
    cases: ".",
    rounds: 9,
    budgetS: 600,
    mode: "confirm",
    minify: "bun",
    timeoutS: 300,
    name: "t",
    keep: false,
    root: TREE,
    schedStart: "",
    seed: 1,
    prelude: true,
    perf: false,
    capped: false,
  };
  // Regression guard: a record without cleanMax is masked at its busyMax (report.ts cleanMaxOf)
  test("records the clean threshold at half the loud one", () => {
    expect.assertions(1);
    const { busyMax, cleanMax } = newRecord(options, { started: 0, busyMax: 0.25, host: {} });
    expect({ busyMax, cleanMax }).toEqual({ busyMax: 0.25, cleanMax: 0.125 });
  });
  test("records redos after the gate in timed runs, none in smoke runs", () => {
    expect.assertions(1);
    const at = { started: 0, busyMax: 0.25, host: {} };
    expect([
      newRecord(options, at).redo,
      newRecord({ ...options, mode: "smoke" }, at).redo,
    ]).toEqual(["gate", "off"]);
  });
});

describe("roundText", () => {
  test("names a round a gate out of the budget's time finished without gates", () => {
    expect.assertions(1);
    expect(roundText(meta(2, { rushed: true }), 9)).toContain(
      "(finished without gates: the budget)",
    );
  });
});

describe("cleanMaxFor", () => {
  test("is half the loud threshold", () => {
    expect.assertions(1);
    expect([cleanMaxFor(0.25), cleanMaxFor(1)]).toEqual([0.125, 0.5]);
  });
  test("leaves out a cell whose process read between it and the loud threshold", () => {
    expect.assertions(1);
    expect(cellClean([finished("a", { busy: 0.2 })], false, cleanMaxFor(0.25))).toBe(false);
  });
});

/**
 * `afterPass`'s steps, faked: each gate's stop in turn, whether a redo fits, and how the redo ends
 * (cut: a signal or a dropped browser); the steps called and the log.
 */
const cellSteps = ({
  gates = [],
  fits = true,
  redo = "quiet",
}: {
  gates?: (Stop | undefined)[];
  fits?: boolean;
  redo?: "quiet" | "unclean" | "loud" | "cut";
}): { called: string[]; logged: string[]; steps: CellSteps } => {
  const called: string[] = [];
  const logged: string[] = [];
  const redone = {
    quiet: [finished("a", { busy: 0.1, redo: true })],
    unclean: [finished("a", { busy: 0.6, redo: true })],
    loud: [finished("a", { busy: 3, redo: true })],
    cut: undefined,
  }[redo];
  return {
    called,
    logged,
    steps: {
      gate: () => {
        called.push("gate");
        const stop = gates.shift();
        return Promise.resolve({ text: "quiet", ...(stop !== undefined && { stop }) });
      },
      fits: () => fits,
      redo: () => {
        called.push("redo");
        return Promise.resolve(redone);
      },
      log: (text) => {
        logged.push(text);
      },
    },
  };
};
const LOUD = [finished("a", { busy: 2 }), finished("b", { busy: 0.1 })];
/** `afterPass` on `pass` at cleanMax 0.5. */
const after = (
  pass: readonly ProcRecord[],
  { due = true, last = false }: { due?: boolean; last?: boolean },
  steps: CellSteps,
) => afterPass(pass, { due, last, cleanMax: 0.5, where: "round 1: bun read" }, steps);

describe("afterPass", () => {
  test("runs nothing after a clean pass", async () => {
    expect.assertions(2);
    const { called, steps } = cellSteps({});
    expect(await after([finished("a", { busy: 0.5 })], { due: false }, steps)).toBeUndefined();
    expect(called).toEqual([]);
  });
  // Light load: a pass between the clean and loud thresholds is waited out and redone like a loud one
  test("gates an unclean pass under the loud threshold, then redoes it", async () => {
    expect.assertions(1);
    const { called, steps } = cellSteps({});
    await after([finished("a", { busy: 0.6 })], {}, steps);
    expect(called).toEqual(["gate", "redo"]);
  });
  test("gates a loud pass, then redoes it when due", async () => {
    expect.assertions(2);
    const { called, steps } = cellSteps({});
    expect(await after(LOUD, {}, steps)).toBeUndefined();
    expect(called).toEqual(["gate", "redo"]);
  });
  test("gates a loud pass not due a redo (a heap group's) before the next cell", async () => {
    expect.assertions(1);
    const { called, steps } = cellSteps({});
    await after(LOUD, { due: false }, steps);
    expect(called).toEqual(["gate"]);
  });
  test("skips a redo that does not fit the budget", async () => {
    expect.assertions(1);
    const { called, steps } = cellSteps({ fits: false });
    await after(LOUD, {}, steps);
    expect(called).toEqual(["gate"]);
  });
  test("gates a loud redo again", async () => {
    expect.assertions(1);
    const { called, steps } = cellSteps({ redo: "loud" });
    await after(LOUD, {}, steps);
    expect(called).toEqual(["gate", "redo", "gate"]);
  });
  test("gates an unclean redo under the loud threshold again", async () => {
    expect.assertions(1);
    const { called, steps } = cellSteps({ redo: "unclean" });
    await after(LOUD, {}, steps);
    expect(called).toEqual(["gate", "redo", "gate"]);
  });
  test("ends after a redo a signal or a dropped browser cut", async () => {
    expect.assertions(2);
    const { called, steps } = cellSteps({ redo: "cut", gates: [undefined, "busy"] });
    expect(await after(LOUD, {}, steps)).toBeUndefined();
    expect(called).toEqual(["gate", "redo"]);
  });
  test("cuts the round when a gate before a later cell runs out at IDLE_WAIT_S", async () => {
    expect.assertions(2);
    const { called, steps } = cellSteps({ gates: ["busy"] });
    expect(await after(LOUD, {}, steps)).toEqual({ stop: "busy", cut: true });
    expect(called).toEqual(["gate"]);
  });
  test("cuts the round when the gate after a loud redo runs out at IDLE_WAIT_S", async () => {
    expect.assertions(1);
    const { steps } = cellSteps({ gates: [undefined, "busy"], redo: "loud" });
    expect(await after(LOUD, {}, steps)).toEqual({ stop: "busy", cut: true });
  });
  test("leaves the rest of the round ungated when a gate the budget capped runs out", async () => {
    expect.assertions(2);
    const { logged, steps } = cellSteps({ gates: ["budget"] });
    expect(await after(LOUD, {}, steps)).toEqual({ rush: true });
    expect(logged).toEqual([
      "round 1: bun read: quiet: the rest of the round runs without gates or redos",
    ]);
  });
  test("skips the redo when a gate the budget capped runs out", async () => {
    expect.assertions(1);
    const { called, steps } = cellSteps({ gates: ["budget"] });
    await after(LOUD, {}, steps);
    expect(called).toEqual(["gate"]);
  });
  test("leaves the rest of the round ungated when the gate after a loud redo runs out of the budget", async () => {
    expect.assertions(1);
    const { steps } = cellSteps({ gates: [undefined, "budget"], redo: "loud" });
    expect(await after(LOUD, {}, steps)).toEqual({ rush: true });
  });
  // Regression: a gate after the round's last cell guarded nothing of the round, and running out
  // there threw away a finished round
  test("does not gate the round's last loud pass without a redo due", async () => {
    expect.assertions(2);
    const { called, steps } = cellSteps({ gates: ["budget"] });
    expect(await after(LOUD, { due: false, last: true }, steps)).toBeUndefined();
    expect(called).toEqual([]);
  });
  test("gates the round's last loud pass before its redo, but not a loud redo", async () => {
    expect.assertions(1);
    const { called, steps } = cellSteps({ redo: "loud" });
    await after(LOUD, { last: true }, steps);
    expect(called).toEqual(["gate", "redo"]);
  });
  test("keeps the round when the gate before its last cell's redo runs out at IDLE_WAIT_S, the redo skipped", async () => {
    expect.assertions(3);
    const { called, logged, steps } = cellSteps({ gates: ["busy"] });
    expect(await after(LOUD, { last: true }, steps)).toEqual({ stop: "busy", cut: false });
    expect(called).toEqual(["gate"]);
    expect(logged).toEqual(["round 1: bun read: quiet: the round counts, its redo skipped"]);
  });
  // Nothing of the round follows its last cell: a rush there counted a round without gates that had
  // none
  test("keeps the round as gated when the gate before its last cell's redo runs out of the budget", async () => {
    expect.assertions(2);
    const { logged, steps } = cellSteps({ gates: ["budget"] });
    expect(await after(LOUD, { last: true }, steps)).toBeUndefined();
    expect(logged).toEqual(["round 1: bun read: quiet: its redo skipped"]);
  });
});

describe("cleanTally", () => {
  test("gives how many clean rounds a cell of the last round still lacks", () => {
    expect.assertions(1);
    const tally = cleanTally(3);
    tally.add(
      new Map([
        ["bun read", true],
        ["bun write", false],
      ]),
    );
    tally.add(
      new Map([
        ["bun read", true],
        ["bun write", true],
      ]),
    );
    // bun write: 1 of 3
    expect(tally.short()).toBe(2);
  });
  test("leaves out cells the last round did not run (a dropped engine)", () => {
    expect.assertions(1);
    const tally = cleanTally(3);
    tally.add(
      new Map([
        ["bun read", true],
        ["node read", false],
      ]),
    );
    tally.add(new Map([["bun read", true]]));
    tally.add(new Map([["bun read", true]]));
    expect(tally.short()).toBe(0);
  });
  test("is 0 before any round", () => {
    expect.assertions(1);
    expect(cleanTally(9).short()).toBe(0);
  });
});

/** `nextStep` after `done` rounds of 60 s, 500 s used of a 1200-s budget; `change` overrides. */
const step = (done: number, change: Partial<Parameters<typeof nextStep>[0]> = {}) =>
  nextStep({
    done,
    target: 9,
    cap: 17,
    short: 0,
    gated: true,
    elapsedS: 500,
    needS: 69,
    roundS: 60,
    budgetS: 1200,
    ...change,
  });

describe("nextStep", () => {
  test("stops at the target when every engine/group pair has its clean rounds", () => {
    expect.assertions(1);
    expect(step(9).stop).toBe("rounds");
  });
  test("goes on past the target while a cell is short of clean rounds", () => {
    expect.assertions(1);
    expect(step(9, { short: 2 }).stop).toBeUndefined();
  });
  // 10 and 11 rounds are judged worse than 9: past the target the run aims at good counts only
  test("aims past the target at the first good count by which every cell could be clean", () => {
    expect.assertions(1);
    expect([step(9, { short: 1 }).until, step(9, { short: 4 }).until]).toEqual([12, 15]);
  });
  test("aims past a target of 6 at 9 for a cell 2 short", () => {
    expect.assertions(1);
    expect(step(6, { target: 6, cap: 12, short: 2 }).until).toBe(9);
  });
  test("goes on from a count where * is weaker once every cell is clean", () => {
    expect.assertions(1);
    expect(step(10, { budgetS: 2000 })).toEqual({ until: 12 });
  });
  test("stops past the target at a good count once every cell is clean", () => {
    expect.assertions(1);
    expect(step(12).stop).toBe("rounds");
  });
  test("stops at the cap with an engine/group pair still short", () => {
    expect.assertions(1);
    expect(step(17, { short: 1 }).stop).toBe("cap");
  });
  test("never goes past the target without clean-round stopping (smoke)", () => {
    expect.assertions(1);
    expect(step(9, { short: 2, cap: 9, gated: false }).stop).toBe("rounds");
  });
  // 6 of 6 is caught more often than 8 of 8: rounds 7 and 8 would lower `*`'s power
  test("stops at 6 rather than run rounds 7 and 8 when 9 do not fit", () => {
    expect.assertions(1);
    // 500 + 69 + 2 × 60 = 689 > 650
    expect(step(6, { target: 12, budgetS: 650 })).toEqual({ stop: "budget", until: 9 });
  });
  test("goes on toward 9 when rounds 7 to 9 fit, though the target's 12 do not", () => {
    expect.assertions(1);
    // 689 ≤ 700; to 12: 500 + 69 + 5 × 60 = 869
    expect(step(6, { target: 12, budgetS: 700 })).toEqual({ until: 9 });
  });
  test("does not start a timed run that cannot fit 6 rounds", () => {
    expect.assertions(1);
    // The records' 60-s rounds: 6 × 60 = 360 > 300 s left
    expect(step(0, { elapsedS: 300, needS: 60, budgetS: 600 })).toEqual({
      stop: "budget",
      until: 6,
    });
  });
  test("runs a requested target under 6 when it fits", () => {
    expect.assertions(1);
    expect(step(0, { target: 3, cap: 6, elapsedS: 300, needS: 60, budgetS: 600 })).toEqual({
      until: 3,
    });
  });
  test("checks only the next round without the good counts (smoke)", () => {
    expect.assertions(1);
    expect(step(6, { gated: false, budgetS: 570 })).toEqual({ until: 7 });
  });
});

describe("roundLength", () => {
  test("is the records' estimate before round 1, nothing outside the plan yet", () => {
    expect.assertions(1);
    expect(roundLength(0, { slowestS: 0, extraSumS: 0, firstS: 40 })).toEqual({
      roundS: 40,
      needS: 40,
      extraS: 0,
      marginS: 6,
    });
  });
  test("adds the rounds' mean time outside the plan (waits, gates, redos) to every round", () => {
    expect.assertions(1);
    expect(roundLength(2, { slowestS: 40, extraSumS: 60, firstS: 30 })).toEqual({
      roundS: 70,
      needS: 76,
      extraS: 30,
      marginS: 6,
    });
  });
  // Regression: planned without its gates and redos, a loaded run started rounds it could not
  // finish, and a gate out of budget cut one (a 7-min run under 3-s bursts at 50% duty: round 1
  // took 98 s, 44 s of it planned; 3 rounds, then round 4 cut)
  test("stops a loaded run whose gates and redos leave 6 rounds no room", () => {
    expect.assertions(1);
    const { roundS, needS } = roundLength(1, { slowestS: 44.6, extraSumS: 55.7, firstS: 41 });
    const at = { done: 1, target: 9, cap: 17, short: 0, gated: true, elapsedS: 108 };
    expect(nextStep({ ...at, needS, roundS, budgetS: 420 }).stop).toBe("budget");
  });
});

describe("reserveOf", () => {
  test("keeps the round's planned length, the later rounds and the next one's margin", () => {
    expect.assertions(1);
    // Round 3 of a run to 6: 46 s (40 × 1.15) of its own, 3 × 70 s, 6 s of round 4's margin
    const length = roundLength(2, { slowestS: 40, extraSumS: 60, firstS: 40 });
    expect(reserveOf(2, 6, length)).toBe(262);
  });
  test("keeps no margin when no round follows up to the next stopping count", () => {
    expect.assertions(1);
    expect(reserveOf(5, 6, roundLength(5, { slowestS: 40, extraSumS: 0, firstS: 40 }))).toBe(46);
  });
});

/** A round's tally before any gate. */
const noTally = (): RoundTally => ({
  gates: 0,
  gateS: 0,
  gateMaxS: 0,
  redos: 0,
  redoS: 0,
  cappedS: 0,
});

describe("countGate", () => {
  test("counts a gate the budget capped that ran out as capped", () => {
    expect.assertions(1);
    const tally = noTally();
    countGate(tally, 3);
    countGate(tally, 40, "budget");
    expect(tally).toMatchObject({ gates: 2, gateS: 43, gateMaxS: 40, cappedS: 40 });
  });
  test("counts a gate that passed or ran out at IDLE_WAIT_S as not capped", () => {
    expect.assertions(1);
    const tally = noTally();
    countGate(tally, 3);
    countGate(tally, 300, "busy");
    expect(tally.cappedS).toBe(0);
  });
});

describe("afterRound", () => {
  const before = { slowestS: 30, extraSumS: 10 };
  test("takes the round's time outside its plan out of its length, into the later rounds' mean", () => {
    expect.assertions(1);
    expect(afterRound(before, { tookS: 55, outsideS: 15, cappedS: 0, rushed: false })).toEqual({
      slowestS: 40,
      extraSumS: 25,
    });
  });
  test("leaves a capped gate's seconds out of the later rounds' mean", () => {
    expect.assertions(1);
    expect(afterRound(before, { tookS: 155, outsideS: 115, cappedS: 100, rushed: true })).toEqual({
      slowestS: 30,
      extraSumS: 25,
    });
  });
  test("keeps the slowest round when a round ran ungated after a capped gate", () => {
    expect.assertions(1);
    expect(
      afterRound(before, { tookS: 155, outsideS: 100, cappedS: 100, rushed: true }).slowestS,
    ).toBe(30);
  });
  test("takes a first round's length though it ran ungated (no other measure)", () => {
    expect.assertions(1);
    expect(
      afterRound(
        { slowestS: 0, extraSumS: 0 },
        { tookS: 140, outsideS: 100, cappedS: 100, rushed: true },
      ).slowestS,
    ).toBe(40);
  });
  // Regression: the check after a round a capped gate ran out charged every later round that gate's
  // seconds, the next round a margin the gate had not left, and every round the rushed round's
  // length, so the run stopped though the load had ended
  test("lets a run go on after a gate took all the budget left beyond the reserve", () => {
    expect.assertions(1);
    // Round 3 of a run to 6 (slowest 40 s, nothing outside the plan), its gate 10 s in at 300 s of
    // 600: the gate takes all it may, the round's ungated rest 34 s (4 over its slowest, within the
    // 46 s planned for it)
    const slowestS = 40;
    const reserved = reserveOf(2, 6, roundLength(2, { slowestS, extraSumS: 0, firstS: 40 }));
    const gateS = spareS({ elapsedS: 300, roundS: 10, extraS: 0, needS: reserved, budgetS: 600 });
    const state = afterRound(
      { slowestS, extraSumS: 0 },
      { tookS: 10 + gateS + 34, outsideS: gateS, cappedS: gateS, rushed: true },
    );
    const { needS, roundS } = roundLength(3, { ...state, firstS: 40 });
    const at = { done: 3, target: 9, cap: 17, short: 0, gated: true, budgetS: 600 };
    expect(nextStep({ ...at, elapsedS: 300 + gateS + 34, needS, roundS }).stop).toBeUndefined();
  });
});

describe("loudText", () => {
  test("names where the online CPUs were read only when not /sys", () => {
    expect.assertions(2);
    const counts = { busyMax: 1, cleanMax: 0.5, cpus: 9, gated: false, rounds: 9, cap: 18 };
    expect(loudText({ ...counts, from: "/proc/stat" })).toContain(
      "(of the 9 CPUs it may use; online CPUs from /proc/stat)",
    );
    expect(loudText(counts)).toContain("(of the 9 CPUs it may use)");
  });
});

describe("shortStopText", () => {
  test("refuses a timed run a busy machine stopped before 6 rounds", () => {
    expect.assertions(1);
    expect(shortStopText("busy", 1, () => "; advice")).toBe(
      "busy: stopped after 1 round; a timed run needs 6 rounds for any `*`: try again on a quieter machine",
    );
  });
  test("refuses one the budget stopped inside a round before 6, with the engine sets that fit", () => {
    expect.assertions(1);
    expect(shortStopText("budget", 3, () => "; advice")).toBe(
      "budget: stopped after 3 rounds; advice",
    );
  });
  test("does not refuse from 6 rounds on", () => {
    expect.assertions(1);
    expect(shortStopText("busy", 6, () => "; advice")).toBeUndefined();
  });
});

/**
 * `bench.ts run store signals` with `extra`: its exit code and first error line. An unknown engine
 * fails right after the run's settings, so a regression never starts a run.
 */
const runRefusal = (...extra: string[]): [number | null, string] => {
  const done = Bun.spawnSync(["bun", `${TOOL}/bench.ts`, "run", "store", "signals", ...extra]);
  return [done.exitCode, done.stderr.toString().split("\n", 1)[0]];
};

describe("run's --rounds", () => {
  // Its starless errors and the stop errors assume it (run.ts `starless`)
  test("refuses fewer than 6 in a timed run, before the lock", () => {
    expect.assertions(1);
    expect(runRefusal("--mode=screen", "--rounds=5", "--engines=none")).toEqual([
      2,
      "--rounds: at least 6 in a timed run, the fewest for any `*`",
    ]);
  });
  test("takes 1 in a smoke run", () => {
    expect.assertions(1);
    expect(runRefusal("--mode=smoke", "--rounds=1", "--engines=none")[1]).toMatch(
      /^Unknown engine none /u,
    );
  });
});

describe("capOf", () => {
  test("is the largest good count up to twice the target in timed runs", () => {
    expect.assertions(1);
    // 18 and 11 are not good counts
    expect([capOf(9, true), capOf(6, true), capOf(10, true)]).toEqual([17, 12, 20]);
  });
  test("is the target without clean-round stopping (smoke)", () => {
    expect.assertions(1);
    expect(capOf(9, false)).toBe(9);
  });
});

/** `stopLine` before round `round + 1` on `stop`, 100 s of 300 used, 6 rounds needing 360 s. */
const stopBefore = (round: number, stop: "budget" | "cap" | "rounds", gated = true) =>
  stopLine({
    round,
    step: { stop, until: 6 },
    short: 1,
    rounds: 9,
    needS: 360,
    budgetS: 300,
    elapsedS: 100,
    gated,
  });

describe("stopLine", () => {
  test("refuses a timed run that cannot fit 6 rounds before it starts", () => {
    expect.assertions(1);
    expect(stopBefore(0, "budget")).toEqual({
      text: "budget: 100 s used, rounds 1–6 (to the next count worth stopping at) need ≈ 360 s of 300 s: not starting",
      refused: true,
    });
  });
  test("refuses after its own rounds show 6 do not fit", () => {
    expect.assertions(2);
    const { refused, text } = stopBefore(3, "budget");
    expect(refused).toBe(true);
    expect(text).toMatch(/stopping after 3$/u);
  });
  test("stops a timed run from 6 rounds on without refusing", () => {
    expect.assertions(1);
    expect(stopBefore(6, "budget").refused).toBe(false);
  });
  test("never refuses a smoke run", () => {
    expect.assertions(1);
    expect(stopBefore(2, "budget", false).refused).toBe(false);
  });
  test("names the time per round outside the plan that the need includes", () => {
    expect.assertions(1);
    const at = { round: 2, step: { stop: "budget" as const, until: 6 }, short: 0, rounds: 9 };
    expect(
      stopLine({ ...at, needS: 400, extraS: 41.6, budgetS: 600, elapsedS: 250, gated: true }).text,
    ).toBe(
      "budget: 250 s used, rounds 3–6 (to the next count worth stopping at) need ≈ 400 s (with 42 s per round of waits for quiet, gates and redos) of 600 s: stopping after 2",
    );
  });
  test("names the setup in a refusal before it", () => {
    expect.assertions(1);
    const at = { round: 0, step: { stop: "budget" as const, until: 6 }, short: 0, rounds: 9 };
    expect(
      stopLine({ ...at, needS: 360, budgetS: 300, elapsedS: 0, gated: true, setupS: 12 }).text,
    ).toContain("need ≈ 360 s (+ 12 s setup) of 300 s: not starting");
  });
});

describe("refusalText", () => {
  // Regression: its advice came on lines of their own, which the report's errors drop
  test("names the engine sets that fit on the error's one line", () => {
    expect.assertions(2);
    const run = aaRun({ bun: () => 1.01, node: () => 1.01 });
    const wall = {
      bun: { base: { read: 60_000 }, "base~aa": { read: 60_000 } },
      node: { base: { read: 60_000 }, "base~aa": { read: 60_000 } },
    };
    const input = {
      runs: [{ file: "store/aa.json", run: { ...run, wall } }],
      columns: ["base", "base~aa"],
      engines: ["bun", "node"],
      cases: ".",
      groups: 1,
      pageEngines: 0,
    };
    // 0.4 + 2 × 5 s a round per engine, so 8 rounds fit one in 100 s (6 where * peaks), 4 fit both
    const text = refusalText(input, 100);
    expect(text).not.toContain("\n");
    expect(text).toMatch(/: bun: 10\.4 s, 6 rounds: bun \d+%; node: 10\.4 s, 6 rounds/u);
  });
});

describe("settleRedo", () => {
  test("counts a redo that ran every column without failing", () => {
    expect.assertions(1);
    expect(settleRedo([finished("a"), finished("b")], [finished("a"), finished("b")])).toBe(true);
  });
  test("takes the first pass out of every statistic when the redo counts", () => {
    expect.assertions(1);
    const pass = [finished("a"), finished("b")];
    settleRedo(pass, [finished("a"), finished("b")]);
    expect(pass.map(({ replaced }) => replaced)).toEqual([true, true]);
  });
  // Regression: a redo with a failed column mixed its samples with the first pass's in one cell
  test("keeps the first pass when a redo process failed, the redo's out", () => {
    expect.assertions(1);
    const pass = [finished("a"), finished("b")];
    const redo = [finished("a"), finished("b", { error: "timed out" })];
    const counts = settleRedo(pass, redo);
    expect({
      counts,
      pass: pass.map(({ replaced }) => replaced),
      redo: redo.map((each) => each.replaced),
    }).toEqual({ counts: false, pass: [undefined, undefined], redo: [true, true] });
  });
  test("keeps the first pass when the redo ran fewer columns (a browser dropped)", () => {
    expect.assertions(1);
    expect(settleRedo([finished("a"), finished("b")], [finished("a")])).toBe(false);
  });
  test("marks every redo process as one", () => {
    expect.assertions(1);
    const redo = [finished("a"), finished("b", { error: "exit 1" })];
    settleRedo([finished("a"), finished("b")], redo);
    expect(redo.map((each) => each.redo)).toEqual([true, true]);
  });
});

describe("addSamples", () => {
  test("appends a process's samples to its round", () => {
    expect.assertions(1);
    const cell = { ops: 1, rounds: [[1, 2]] };
    addSamples(cell, 0, [3], false);
    expect(cell.rounds).toEqual([[1, 2, 3]]);
  });
  // Regression guard: a redo's samples appended to the burst-hit ones would keep the burst
  test("puts a counted redo's samples in place of the round's", () => {
    expect.assertions(1);
    const cell = { ops: 1, rounds: [[9, 9]] };
    addSamples(cell, 0, [1, 2], true);
    expect(cell.rounds).toEqual([[1, 2]]);
  });
  test("keeps the samples a redo replaced in `replaced`", () => {
    expect.assertions(1);
    const cell: { ops: number; rounds: number[][]; replaced?: Record<string, number[]> } = {
      ops: 1,
      rounds: [[5], [9, 9]],
    };
    addSamples(cell, 1, [1], true);
    expect(cell.replaced).toEqual({ "1": [9, 9] });
  });
});

describe("redoFits", () => {
  test("fits when the cell again and the round's planned rest stay within the budget", () => {
    expect.assertions(1);
    expect(
      redoFits({ elapsedS: 500, cellS: 10, roundS: 20, extraS: 0, needS: 40, budgetS: 600 }),
    ).toBe(true);
  });
  test("does not fit when the round's planned rest would pass the budget", () => {
    expect.assertions(1);
    expect(
      redoFits({ elapsedS: 575, cellS: 10, roundS: 20, extraS: 0, needS: 40, budgetS: 600 }),
    ).toBe(false);
  });
  // Regression: earlier redos counted as the round's progress, so redos ate the reserved rounds
  test("counts the round's earlier gate waits and redos as time spent, not as its plan done", () => {
    expect.assertions(1);
    // 20 s in, 15 of them gates and redos: 25 s of the planned 30 left; 565 + 10 + 25 = 600 fits
    expect(
      [565, 570].map((elapsedS) =>
        redoFits({ elapsedS, cellS: 10, roundS: 20, extraS: 15, needS: 30, budgetS: 600 }),
      ),
    ).toEqual([true, false]);
  });
});

describe("spareS", () => {
  test("is what the budget leaves after the round's planned rest and the reserved rounds", () => {
    expect.assertions(1);
    // 25 s in, 5 of them outside the plan: 20 of the planned 30 done, 10 left; 600 − 500 − 10
    expect(spareS({ elapsedS: 500, roundS: 25, extraS: 5, needS: 30, budgetS: 600 })).toBe(90);
  });
  test("reserves nothing more for a round already past its plan", () => {
    expect.assertions(1);
    expect(spareS({ elapsedS: 500, roundS: 50, extraS: 0, needS: 30, budgetS: 600 })).toBe(100);
  });
});

describe("waitLimit", () => {
  test("waits at most IDLE_WAIT_S, a stop of the busy machine's", () => {
    expect.assertions(1);
    expect(waitLimit(IDLE_WAIT_S + 50)).toEqual({ maxS: IDLE_WAIT_S, stop: "busy" });
  });
  test("waits at most what the budget leaves when that is shorter, a stop of the budget's", () => {
    expect.assertions(1);
    expect(waitLimit(40)).toEqual({ maxS: 40, stop: "budget" });
  });
  test("waits at most `busyS` when the budget leaves more, a stop of the busy machine's", () => {
    expect.assertions(1);
    expect(waitLimit(100, 40)).toEqual({ maxS: 40, stop: "busy" });
  });
  test("waits at most what the budget leaves under `busyS`, a stop of the budget's", () => {
    expect.assertions(1);
    expect(waitLimit(30, 40)).toEqual({ maxS: 30, stop: "budget" });
  });
  // On 2 CPUs one window over 0.125 cores (two 10-ms ticks of others' work) failed a check that
  // the budget left no time to retry, a stop of a run whose rounds fitted
  test("allows QUIET_MIN_S past the budget, a few windows' retries", () => {
    expect.assertions(1);
    expect([waitLimit(-5), waitLimit(0.3)]).toEqual([
      { maxS: QUIET_MIN_S, stop: "budget" },
      { maxS: QUIET_MIN_S, stop: "budget" },
    ]);
  });
});

describe("cellMode", () => {
  test("gates a timed round's cell", () => {
    expect.assertions(1);
    expect(cellMode({ gated: true, rushed: false, elapsedS: 50, budgetS: 120 })).toBe("gated");
  });
  test("leaves a smoke run's cell ungated", () => {
    expect.assertions(1);
    expect(cellMode({ gated: false, rushed: false, elapsedS: 50, budgetS: 120 })).toBe("ungated");
  });
  // Its reserve is the rest's quiet length: a lasting load runs it past the budget
  test("leaves a cell ungated after a gate ran out of the budget's time, also past the budget", () => {
    expect.assertions(1);
    const elapsedS = 120 + RUSH_GRACE_S - 1;
    expect(cellMode({ gated: true, rushed: true, elapsedS, budgetS: 120 })).toBe("ungated");
  });
  test("cuts a round without gates at a cell that would start RUSH_GRACE_S past the budget", () => {
    expect.assertions(1);
    const elapsedS = 120 + RUSH_GRACE_S;
    expect(cellMode({ gated: true, rushed: true, elapsedS, budgetS: 120 })).toBe("over");
  });
  // A gated round's gates and redos cap themselves at the round's planned rest (spareS)
  test("keeps gating a gated round's cell past the budget", () => {
    expect.assertions(1);
    expect(cellMode({ gated: true, rushed: false, elapsedS: 125, budgetS: 120 })).toBe("gated");
  });
});

describe("truncateRounds", () => {
  test("leaves a round a stop cut out of every result cell", () => {
    expect.assertions(1);
    const cell = { ops: 1, rounds: [[1], [2], [3]] };
    truncateRounds({ bun: { read4: { suite: "read", columns: { base: cell } } } }, 2);
    expect(cell.rounds).toEqual([[1], [2]]);
  });
  test("leaves the samples a cut round's redo replaced out too", () => {
    expect.assertions(1);
    const cell: ResultCell = { ops: 1, rounds: [[1], [2]], replaced: { "0": [9], "1": [9] } };
    truncateRounds({ bun: { read4: { suite: "read", columns: { base: cell, next: null } } } }, 1);
    expect(cell.replaced).toEqual({ "0": [9] });
  });
  test("keeps the cells of finished rounds whole", () => {
    expect.assertions(1);
    const cell = { ops: 1, rounds: [[1], [2]] };
    truncateRounds({ bun: { read4: { suite: "read", columns: { base: cell } } } }, 2);
    expect(cell.rounds).toEqual([[1], [2]]);
  });
});

describe("peakOf (redos)", () => {
  test("leaves out the processes a redo replaced", () => {
    expect.assertions(1);
    expect(peakOf([{ ...proc(0, "a", 3), replaced: true }, proc(0, "a", 0.2)], 0, 1)).toEqual({
      peak: { proc: "bun a read", busy: 0.2 },
      burst: false,
    });
  });
});

/**
 * `weightRun` with --weight `weight` on a fake slice whose weight reads `now` (none: unreadable);
 * the problems and writes.
 */
const weightSlice = ({ weight, now }: { weight?: string; now?: string }) => {
  const seen: { problems: string[]; writes: string[]; now?: string; failed?: string } = {
    problems: [],
    writes: [],
    ...(now !== undefined && { now }),
  };
  const control = weightRun(
    weight,
    {
      log: () => {
        // The log is not under test
      },
      problem: (text) => {
        seen.problems.push(text);
      },
    },
    {
      read: () => seen.now,
      write: (value) => {
        seen.writes.push(value);
        seen.now = value === "" ? "100" : value;
        return seen.failed;
      },
    },
  );
  return { control, seen };
};

describe("weightRun", () => {
  test("sets --weight and resets it at the end", () => {
    expect.assertions(2);
    const { control, seen } = weightSlice({ weight: "200", now: "100" });
    expect(control.set()).toBe(true);
    control.reset();
    expect(seen.writes).toEqual(["200", ""]);
  });
  // Regression: an unreadable weight was logged as "already in effect" and recorded as applied
  test("stops the run when the slice's weight cannot be read back", () => {
    expect.assertions(3);
    const { control, seen } = weightSlice({ weight: "200" });
    expect(control.set()).toBe(false);
    expect(seen.problems).toHaveLength(1);
    expect(seen.writes).toEqual([]);
  });
  test("goes on without --weight when the weight cannot be read", () => {
    expect.assertions(2);
    const { control, seen } = weightSlice({});
    expect(control.set()).toBe(true);
    expect(seen.problems).toEqual([]);
  });
  test("resets a weight a killed run left, without --weight", () => {
    expect.assertions(1);
    const { control, seen } = weightSlice({ now: "200" });
    control.set();
    control.reset();
    expect(seen.writes).toEqual([""]);
  });
  // Regression: a killed run's weight equal to --weight's was taken as in effect and never reset
  test("resets --weight at the end when a killed run had left it in effect", () => {
    expect.assertions(1);
    const { control, seen } = weightSlice({ weight: "200", now: "200" });
    control.set();
    control.reset();
    expect(seen.writes).toEqual([""]);
  });
});

/** A record with only what the noise lines read. */
const noiseRecord = (extra: Partial<RunRecord>): RunRecord => ({
  date: "",
  seconds: 0,
  smoke: false,
  rounds: 2,
  roundsPlanned: 2,
  cases: ".",
  minify: "terser",
  columns: ["a"],
  engines: [],
  versions: {},
  gate: "",
  bundles: {},
  wall: {},
  results: {},
  errors: [],
  ...extra,
});

describe("loadLines", () => {
  test("give the rounds' highest Tctl and clock", () => {
    expect.assertions(1);
    const run = noiseRecord({
      roundsMeta: [
        meta(0, { tctlMaxC: 71, freqMaxMHz: 4100 }),
        meta(1, { tctlMaxC: 83, freqMaxMHz: 3900 }),
      ],
    });
    expect(loadLines(run)[0]).toEndWith("; Tctl max 83 °C; clock max 4100 MHz");
  });
  // Regression: with /sys hidden (a Codex task) the line said 0 °C and 0 MHz
  test("give ? for Tctl and clock when no round read them", () => {
    expect.assertions(1);
    const run = noiseRecord({ roundsMeta: [meta(0, {}), meta(1, {})] });
    expect(loadLines(run)[0]).toEndWith("; Tctl max ?; clock max ?");
  });
});

describe("noiseLines", () => {
  test("say which cells' redos did not count", () => {
    expect.assertions(1);
    const run = noiseRecord({
      redo: "gate",
      procs: [
        finished("a", { round: 1 }),
        finished("a", { round: 1, redo: true, replaced: true, error: "timed out" }),
      ],
    });
    expect(noiseLines(run)).toContain(
      "burst redos (on, after the gate): 1 (round 2 bun read); 1 did not count (a redo process failed: the first pass stands): round 2 bun read",
    );
  });
  test("say a run read in its process tree had no memory cap, with its reads", () => {
    expect.assertions(1);
    // 2, not today's TREE_TRIES: the line gives the record's own
    const reads = { tries: 2, reads: 900, retried: 40, inconsistent: 0, backwards: 0 };
    expect(noiseLines(noiseRecord({ accounting: "tree", treeReads: reads }))).toContain(
      "accounting: the run's process tree (BENCH_ACCOUNTING=tree: no systemd scope, so no memory cap and no CPU pressure); 900 reads, 40 read again, 0 still inconsistent after 2 tries, 0 went backwards",
    );
  });
  test("say where the online CPUs were read when /sys hid them", () => {
    expect.assertions(1);
    expect(noiseLines(noiseRecord({ cpusFrom: "/proc/stat" }))).toContain(
      "online CPUs: from /proc/stat (/sys/devices/system/cpu/online unreadable or empty), the thresholds' CPU count",
    );
  });
  test("give the bench slice's --weight", () => {
    expect.assertions(1);
    expect(noiseLines(noiseRecord({ weight: "200" }))).toContain(
      "--weight: stage1bench.slice CPUWeight 200 while the run held the lock",
    );
  });
  test("list the cells burst redos ran again", () => {
    expect.assertions(1);
    const run = noiseRecord({
      redo: "gate",
      procs: [finished("a", { round: 1, replaced: true }), finished("a", { round: 1, redo: true })],
    });
    expect(noiseLines(run)).toContain("burst redos (on, after the gate): 1 (round 2 bun read)");
  });
  test("leave out the redos of a round the run did not finish", () => {
    expect.assertions(1);
    const run = noiseRecord({
      redo: "gate",
      procs: [finished("a", { round: 2, replaced: true }), finished("a", { round: 2, redo: true })],
    });
    expect(noiseLines(run)).toContain("burst redos (on, after the gate): none");
  });
  test("say when redos were off", () => {
    expect.assertions(1);
    expect(noiseLines(noiseRecord({ redo: "off" }))).toContain("burst redos (off): none");
  });
  test("read an older record's redo flag as at once or off", () => {
    expect.assertions(1);
    expect(
      [true, false].map((redo) =>
        noiseLines(noiseRecord({ redo })).find((line) => line.startsWith("burst redos")),
      ),
    ).toEqual(["burst redos (on, at once): none", "burst redos (off): none"]);
  });
  test("list the preflight's warnings", () => {
    expect.assertions(1);
    const run = noiseRecord({
      preflight: [
        { level: "warn", text: "memory available 8%" },
        { level: "ok", text: "governor performance" },
      ],
    });
    expect(noiseLines(run)).toContain("preflight WARNINGS (1): memory available 8%");
  });
  test("give an older block run's rounds per yield arm, the warm-up apart", () => {
    expect.assertions(1);
    const run = noiseRecord({
      roundsMeta: [
        meta(0, { treatment: "idle", block: 0, warmup: true }),
        meta(1, { treatment: "idle", block: 1, warmup: false }),
        meta(2, { treatment: "off", block: 2, warmup: false }),
      ],
      yield: { arms: ["off", "idle"], blockRounds: 1, blockSeed: 4, settings: {}, problems: [] },
    });
    expect(noiseLines(run).find((line) => line.startsWith("yield:"))).toBe(
      "yield: blocks of 1 rounds (seed 4), rounds per arm off 3; idle 2 (warm-up 1); settings none",
    );
  });
  test("give an older version's reserve rounds and settings as any arm's", () => {
    expect.assertions(1);
    const run = noiseRecord({
      roundsMeta: [
        meta(0, { treatment: "reserve", block: 0, warmup: true }),
        meta(1, { treatment: "reserve", block: 1, warmup: false }),
        meta(2, { treatment: "off", block: 2, warmup: false }),
      ],
      yield: {
        arms: ["off", "reserve"],
        blockRounds: 1,
        blockSeed: 4,
        settings: { reserve: [{ slice: "app.slice", property: "AllowedCPUs", value: "0-5" }] },
        problems: [],
      },
    });
    expect(noiseLines(run).find((line) => line.startsWith("yield:"))).toBe(
      "yield: blocks of 1 rounds (seed 4), rounds per arm off 3; reserve 2 (warm-up 1); settings reserve: app.slice AllowedCPUs=0-5",
    );
  });
  test("flag a frequency change between rounds", () => {
    expect.assertions(1);
    const state = {
      governor: "performance",
      epp: "performance",
      boost: "1 / 1",
      maxKHz: "4830600",
      slices: {},
    };
    const run = noiseRecord({
      roundsMeta: [meta(0, { machine: state }), meta(1, { machine: { ...state, boost: "0 / 0" } })],
    });
    expect(noiseLines(run).find((line) => line.startsWith("machine"))).toContain(
      "CHANGED round 2: boost 1 / 1 -> 0 / 0",
    );
  });
  test("give the slices at round ends only when the run read one", () => {
    expect.assertions(1);
    const lines = [{ "app.slice": { weight: "100" } }, {}].map((slices) => {
      const machine = { governor: "performance", epp: "-", boost: "-", maxKHz: "-", slices };
      return noiseLines(noiseRecord({ roundsMeta: [meta(0, { machine })] })).filter((line) =>
        line.startsWith("slices at round ends"),
      );
    });
    expect(lines).toEqual([
      ["slices at round ends (weight, cpu.idle, CPUs): app.slice w100 i? ?"],
      [],
    ]);
  });
});

describe("covariatesText", () => {
  test("summarises where processes last ran, their wait, huge pages and CPU count", () => {
    expect.assertions(1);
    expect(
      covariatesText([
        finished("a", { cpu: 6, runMs: 90, waitMs: 10, anonKB: 1000, hugeKB: 100, cpus: 16 }),
        finished("b", { cpu: 6, runMs: 99, waitMs: 1, anonKB: 1000, hugeKB: 0, cpus: 16 }),
        finished("c", { cpu: 10, runMs: 95, waitMs: 5, anonKB: 1000, hugeKB: 50, cpus: 16 }),
      ]),
    ).toBe(
      "covariates (3 processes): last CPU cpu6×2 cpu10×1; run-queue wait median 5.0 ms, p90 9.0 ms (5.0% of run + wait); huge pages median 5.0% of anonymous memory; CPU count seen 16×3",
    );
  });
  test("leaves out the processes a redo replaced", () => {
    expect.assertions(1);
    expect(
      covariatesText([finished("a", { cpu: 3, replaced: true }), finished("a", { cpu: 6 })]),
    ).toBe("covariates (1 processes): last CPU cpu6×1");
  });
});

/** A record of bun and node read4 (group read) and bun mem4 (group mem) with `procs`. */
const loudRecord = (procs: ProcRecord[], extra: Partial<RunRecord> = {}): RunRecord => ({
  ...noiseRecord({}),
  engines: ["bun", "node"],
  roundsMeta: [meta(0, {}), meta(1, {})],
  results: {
    bun: {
      read4: { suite: "read", columns: {} },
      mem4: { suite: "mem", columns: {} },
    },
    node: { read4: { suite: "read", columns: {} } },
  },
  busyMax: 0.25,
  procs,
  ...extra,
});
/** A result cell of `rounds` rounds of samples, empty (unclean) in the rounds `holes`. */
const resultCellOf = (rounds: number, holes: number[] = []): ResultCell => ({
  ops: 1,
  rounds: Array.from({ length: rounds }, (_, round) => (holes.includes(round) ? [] : [1, 1, 1])),
});
/** A timed record of 6 rounds: each engine's read4, base and A/A twin both `cell`. */
const resultRecord = (byEngine: Record<string, ResultCell>): RunRecord =>
  noiseRecord({
    rounds: 6,
    columns: ["base", "base~aa"],
    engines: Object.keys(byEngine),
    results: Object.fromEntries(
      Object.entries(byEngine).map(([engine, cell]) => [
        engine,
        { read4: { suite: "read", columns: { base: cell, "base~aa": structuredClone(cell) } } },
      ]),
    ),
  });

describe("endProblems", () => {
  test("names an engine whose checks failed, and in timed runs the engines with no * possible", () => {
    expect.assertions(2);
    const run = resultRecord({ bun: resultCellOf(6), node: resultCellOf(4) });
    run.checks = { bun: { pass: false, problems: ["gate failed"] } as unknown as EngineCheck };
    expect(endProblems(run, { dropped: new Set(), gated: true })).toEqual([
      { engine: "bun", text: "bun: gate failed" },
      { engine: "node", text: "node: geomean needs 6 complete rounds: 4 rounds available" },
    ]);
    expect(endProblems(run, { dropped: new Set(), gated: false })).toEqual([
      { engine: "bun", text: "bun: gate failed" },
    ]);
  });
});

describe("starless", () => {
  test("names a judged engine with fewer than 6 rounds with a clean case", () => {
    expect.assertions(1);
    const run = resultRecord({ bun: resultCellOf(6), node: resultCellOf(6, [2]) });
    expect(starless(run, new Set())).toEqual([
      { engine: "node", text: "node: geomean needs 6 complete rounds: 5 rounds available" },
    ]);
  });
  test("leaves out information engines and dropped engines", () => {
    expect.assertions(1);
    const run = resultRecord({ "chrome-turbolev": resultCellOf(3), chrome: resultCellOf(2) });
    expect(starless(run, new Set(["chrome"]))).toEqual([]);
  });
  test("counts no round a stop cut", () => {
    expect.assertions(1);
    // Rounds 2–7 have samples, the 7th cut: 5 clean of the 6 counted
    const run = resultRecord({ bun: resultCellOf(7, [0]) });
    expect(starless(run, new Set())).toEqual([
      { engine: "bun", text: "bun: geomean needs 6 complete rounds: 5 rounds available" },
    ]);
  });
  test("requires six complete rounds even if another case has six", () => {
    expect.assertions(1);
    const run = resultRecord({ bun: resultCellOf(6, [0]) });
    // Only five rounds include both cases.
    run.results["bun"]["read16"] = {
      suite: "read",
      columns: { base: resultCellOf(6), "base~aa": resultCellOf(6) },
    };
    expect(starless(run, new Set())).toEqual([
      {
        engine: "bun",
        text: "bun: geomean needs 6 complete rounds: 5 rounds available",
      },
    ]);
  });
  // Its stop's own error (shortStopText, a refusal) says so for every engine
  test("names no engine in a run of fewer than 6 rounds", () => {
    expect.assertions(1);
    const run = { ...resultRecord({ bun: resultCellOf(1), node: resultCellOf(1) }), rounds: 1 };
    expect(starless(run, new Set())).toEqual([]);
  });
});

/** The report line of `run` that starts with `start`. */
const lineOf = (run: RunRecord, start: string): string | undefined =>
  render(run, analyse(run))
    .split("\n")
    .find((line) => line.startsWith(start));

describe("header (report)", () => {
  test("names no gates' seconds for a busy stop the gates did not make", () => {
    expect.assertions(1);
    const run: RunRecord = { ...resultRecord({ bun: resultCellOf(1) }), stop: "busy" };
    expect(render(run, analyse(run)).split("\n")[0]).toContain("(stop: busy),");
  });
  test("names the gates' seconds of a run they stopped busy", () => {
    expect.assertions(1);
    const run: RunRecord = {
      ...resultRecord({ bun: resultCellOf(1) }),
      stop: "busy",
      gatesSinceCleanS: 300.2,
    };
    expect(render(run, analyse(run)).split("\n")[0]).toContain(
      "(stop: busy: the gates waited 300.2 s since the last clean timed cell)",
    );
  });
});

describe("engine sections (report)", () => {
  test("state K from 6 paired rounds, none below", () => {
    expect.assertions(2);
    const six = resultRecord({ bun: resultCellOf(6) });
    const three = { ...resultRecord({ bun: resultCellOf(3) }), rounds: 3 };
    expect(lineOf(six, "## bun")).toContain("6 paired rounds in the geomean (K = 6;");
    expect(lineOf(three, "## bun")).toContain("3 paired rounds in the geomean (no K below 6;");
  });
});

describe("unclean cells (report)", () => {
  test("count per engine the cells a process saw more than busyMax in, in a record without cleanMax", () => {
    expect.assertions(1);
    const run = loudRecord([
      finished("a", { busy: 0.1 }),
      finished("b", { busy: 0.3 }),
      finished("a", { round: 1, busy: 0.1 }),
      finished("a", { engine: "node", busy: 0.2 }),
    ]);
    expect(lineOf(run, "unclean cells")).toBe(
      "unclean cells (a process saw > 0.25 cores busy outside the run), left out of every statistic: 1 of 3 (33.3%); per engine bun 1/2, node 0/1",
    );
  });
  test("count a cell whose process read over the record's cleanMax, under its busyMax", () => {
    expect.assertions(1);
    const run = loudRecord([finished("a", { busy: 0.2 })], { cleanMax: 0.125 });
    expect(lineOf(run, "unclean cells")).toMatch(/: 1 of 1 \(100\.0%\)/u);
  });
  test("leave out heap groups, whose mem cases are never masked", () => {
    expect.assertions(1);
    const run = loudRecord([
      finished("a", { busy: 0.1 }),
      finished("a", { group: "mem", busy: 3 }),
    ]);
    expect(lineOf(run, "unclean cells")).toMatch(/: 0 of 1 \(0\.0%\)/u);
  });
  test("leave out a process a redo replaced", () => {
    expect.assertions(1);
    const run = loudRecord([
      finished("a", { busy: 3, replaced: true }),
      finished("a", { busy: 0.1, redo: true }),
    ]);
    expect(lineOf(run, "unclean cells")).toMatch(/: 0 of 1 \(0\.0%\)/u);
  });
  test("name the cells short of the target's clean rounds", () => {
    expect.assertions(1);
    const run = loudRecord(
      [0, 1, 2].flatMap((round) => [
        finished("a", { round, busy: round === 0 ? 2 : 0.1 }),
        finished("a", { round, engine: "node", busy: 0.1 }),
      ]),
      { rounds: 3, roundsPlanned: 3 },
    );
    expect(lineOf(run, "clean rounds")).toBe(
      "clean rounds per engine/group pair, target 3: min 2, median 2.5, of 3 run; short (1): bun read 2",
    );
  });
  // Regression: a run the budget cut at 3 of 9 rounds listed every engine/group pair as short
  test("count clean rounds against the rounds run when the budget cut them", () => {
    expect.assertions(1);
    const run = loudRecord(
      [0, 1, 2].flatMap((round) => [
        finished("a", { round, busy: round === 0 ? 2 : 0.1 }),
        finished("a", { round, engine: "node", busy: 0.1 }),
      ]),
      { rounds: 3, roundsPlanned: 9 },
    );
    expect(lineOf(run, "clean rounds")).toBe(
      "clean rounds per engine/group pair, target 3 (the rounds run, of 9): min 2, median 2.5, of 3 run; short (1): bun read 2",
    );
  });
});

describe("unclean cells (a cut round)", () => {
  // A stop inside a round (a gate at IDLE_WAIT_S, the busy stop, a signal) leaves it uncounted
  test("leave out the processes of a round the run did not finish", () => {
    expect.assertions(1);
    const run = loudRecord([finished("a", { busy: 0.1 }), finished("a", { round: 1, busy: 2 })], {
      rounds: 1,
      roundsPlanned: 9,
    });
    expect(lineOf(run, "unclean cells")).toMatch(/: 0 of 1 \(0\.0%\)/u);
  });
});

/** Two rounds: bun read's redos (clean in round 1, loud in 2), node read quiet; 3 gate waits. */
const gated = (extra: Partial<RunRecord> = {}): RunRecord =>
  loudRecord(
    [
      finished("a", { busy: 2, replaced: true }),
      finished("a", { busy: 0.1, redo: true }),
      finished("a", { round: 1, busy: 2, replaced: true }),
      finished("a", { round: 1, busy: 2, redo: true }),
      finished("a", { engine: "node", busy: 0.1 }),
      finished("a", { engine: "node", round: 1, busy: 0.1 }),
    ],
    {
      gateWindowMs: 100,
      redo: "gate",
      seconds: 100,
      roundsMeta: [
        meta(0, { gates: 1, gateS: 0.4, gateMaxS: 0.4, ms: 40_000 }),
        meta(1, { gates: 2, gateS: 9.6, gateMaxS: 9.3, ms: 60_000 }),
      ],
      ...extra,
    },
  );
describe("gate line (report)", () => {
  test("sums the waits, the redos and the unclean timed cells left out", () => {
    expect.assertions(1);
    expect(lineOf(gated(), "gate:")).toBe(
      "gate: 3 waits, 10 s (10.0% of the rounds' time), longest 9.3 s; redos 2 (50.0% clean); unclean timed cells left out 1 of 4",
    );
  });
  // Regression: it divided the finished rounds' gates by the whole run's time, a cut round's too
  test("gives the gates' share of the finished rounds' time", () => {
    expect.assertions(1);
    expect(lineOf(gated({ seconds: 300 }), "gate:")).toContain("10 s (10.0% of the rounds' time)");
  });
  test("counts a redo whose process read over the record's cleanMax, under its busyMax, as not clean", () => {
    expect.assertions(1);
    const run = loudRecord(
      [finished("a", { busy: 2, replaced: true }), finished("a", { busy: 0.2, redo: true })],
      { gateWindowMs: 100, redo: "gate", cleanMax: 0.125 },
    );
    expect(lineOf(run, "gate:")).toContain("; redos 1 (0.0% clean);");
  });
  test("counts the rounds a gate out of the budget's time finished without gates", () => {
    expect.assertions(1);
    const run = gated({
      roundsMeta: [
        meta(0, { gates: 1, gateS: 0.4, gateMaxS: 0.4, ms: 40_000 }),
        meta(1, { gates: 2, gateS: 9.6, gateMaxS: 9.3, ms: 60_000, rushed: true }),
      ],
    });
    expect(lineOf(run, "gate:")).toMatch(/; rounds finished without gates \(the budget\) 1$/u);
  });
  test("says when redos were off (older records)", () => {
    expect.assertions(1);
    expect(lineOf(gated({ redo: "off" }), "gate:")).toContain("; redos off;");
  });
  test("is not shown for records from before the gate", () => {
    expect.assertions(1);
    const { gateWindowMs: _, ...older } = gated();
    expect(lineOf(older, "gate:")).toBeUndefined();
  });
});

test("regression: plan rejects an empty case selection", () => {
  expect.assertions(2);
  const result = Bun.spawnSync([
    process.execPath,
    `${import.meta.dir}/bench.ts`,
    "plan",
    "store",
    "--cases=^absent$",
  ]);
  expect(result.exitCode).toBe(2);
  expect(result.stderr.toString()).toContain("No case matches");
});

test("an external suite resolves its real directory for provenance", async () => {
  expect.assertions(1);
  const dir = mkdtempSync(`${tmpdir()}/bench-external-`);
  try {
    writeFileSync(`${dir}/suite.ts`, 'export const suite = {name:"external"};');
    const suite = await loadSuite(`${dir}/suite.ts`);
    expect(suite.directory).toBe(dir);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("a labeled twin inherits the variant and source tree of its baseline", () => {
  expect.assertions(1);
  const specs = ["before=signals@/old", "after=signals@/new", "before~aa"];
  expect(parseColumns(store, specs, "/default").sources).toEqual({
    before: { variant: "signals", root: "/old" },
    after: { variant: "signals", root: "/new" },
    "before~aa": { variant: "signals", root: "/old" },
  });
});

test("duplicate column labels fail before bundling", () => {
  expect.assertions(1);
  expect(() => parseColumns(store, ["next=signals@/one", "next=klass@/two"], "/default")).toThrow(
    "listed twice",
  );
});

test("a pass must report every runnable row exactly once", () => {
  expect.assertions(3);
  expect(rowProblem([], ["read"], false, {})).toContain("missing cases: read");
  expect(
    rowProblem(
      [
        ["read", 1, [1]],
        ["read", 1, [1]],
      ],
      ["read"],
      false,
      {},
    ),
  ).toContain("duplicate case read");
  expect(rowProblem([["read", 2, [1]]], ["read"], false, { read: 1 })).toContain(
    "2 ops, expected 1",
  );
});
