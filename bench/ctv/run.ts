// Standalone CTV collect runner. Reuses the normal bundler, lock, accounting and row validation;
// no modern Playwright control protocol or V8 gate is used on the legacy engines.
// oxlint-disable no-console, node/no-top-level-await, no-await-in-loop, node/no-sync -- serial measurements and CLI output

import { mkdtempDisposableSync } from "node:fs";
import { copyFile, mkdir, realpath, rename } from "node:fs/promises";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import type { Case } from "../suites/collect/fixtures.ts";
import { suite } from "../suites/collect/suite.ts";
import { bunBundle, secondPass, sha } from "../tool/bundle.ts";
import {
  ACCOUNTING,
  BENCH_SLICE,
  BUDGET_S,
  busyMaxFor,
  cleanMaxFor,
  HOST_ENV,
  LOCK,
  LOCK_VAR,
  MEMORY_MAX,
  RECORDS,
  TOOL,
  TREE,
} from "../tool/config.ts";
import { codeHash, env, envEnd, git } from "../tool/env.ts";
import { sweep } from "../tool/hosts/browsers.ts";
import {
  bins,
  held,
  loadSince,
  mark,
  ownerTag,
  resetSched,
  stopLeftovers,
  waitQuiet,
} from "../tool/lock.ts";
import { outputName } from "../tool/output.ts";
import type { ProcRecord, RunRecord } from "../tool/record.ts";
import { median } from "../tool/stats.ts";
import { type Browser, containerArgv, localImage, prepare } from "./browser.ts";
import { parseOptions, SNAPSHOTS } from "./config.ts";
import {
  BENCH_PAGE,
  GATE_PAGE,
  gateProblem,
  identityProblem,
  type Payload,
  timingRows,
} from "./page.ts";

const USAGE = "Usage: bun bench/ctv/run.ts collect --mode=smoke|confirm [--engines=69,94,chrome]";
const args = Bun.argv.slice(2);
// The CLI state machine keeps the same lock, deadline, records and signal state throughout.
// oxlint-disable-next-line complexity
async function run(): Promise<void> {
  const options = parseOptions(args);
  const smoke = options.mode === "smoke";
  const budget = BUDGET_S[options.mode];
  const target = smoke ? 1 : 9;
  const busyMax = busyMaxFor(availableParallelism());
  const cleanMax = cleanMaxFor(busyMax);
  const schedStart = resetSched();
  // Only this scope may own the shared lock; remove leftovers of dead benchmark owners.
  stopLeftovers();
  sweep(console.log);
  const quiet = async () => {
    const result = await waitQuiet(cleanMax, 0, true);
    return result.quiet;
  };
  if (!(await quiet())) throw new Error("Machine busy after acquiring lock; retry when idle");
  const { podman } = bins();
  if (!podman) throw new Error("CTV requires Podman");
  const image = localImage(podman);
  const bun = await realpath(process.execPath);
  const owner = ownerTag();
  using extraction = mkdtempDisposableSync(join(tmpdir(), "stage1-ctv-"));
  const selected: Browser[] = [];
  for (const engine of options.engines) selected.push(await prepare(engine, extraction.path));

  const dir = join(RECORDS, "collect");
  await mkdir(dir, { recursive: true });
  const [stamp] = new Date().toISOString().replace(/[-:]/gu, "").split(".");
  const name = outputName(dir, `ctv-${options.mode}-${stamp}`, false, [".json"]);
  const path = join(dir, `${name}.json`);
  // Generated code is kept with its record, in a dot directory excluded from the typechecker.
  const artifacts = join(dir, `.${name}-artifacts`);
  await mkdir(artifacts);
  const meta = await suite.load("collect");
  const cases = [...suite.groups["walk"]];
  const expected = Object.fromEntries(
    (meta.meta as { cases: Case[] }).cases.map((item) => [item.name, item.count * item.repeats]),
  );
  const entry = join(artifacts, "collect.entry.js");
  await Bun.write(entry, suite.entry("collect", meta, "walk", ".", []));
  // M69's 100 us timer can round shortened smoke samples to zero.
  const js = await secondPass(
    await bunBundle({ entry, root: TREE, define: { BENCH_SMOKE: "false" } }),
    "terser",
  );
  await Bun.write(join(artifacts, "collect.js"), js);
  await Bun.write(join(artifacts, "page-gate.html"), GATE_PAGE);
  await Bun.write(join(artifacts, "page-bench.html"), BENCH_PAGE);
  await copyFile(join(import.meta.dir, "container.ts"), join(artifacts, "container.ts"));

  const gates: Record<string, unknown> = {};
  const procs: ProcRecord[] = [];
  const record: RunRecord & {
    ctv: { image: string; artifacts: string; gates: typeof gates; snapshots: typeof SNAPSHOTS };
  } = {
    schema: 1,
    suite: "collect",
    name,
    mode: options.mode,
    stop: "interrupted",
    date: new Date().toISOString(),
    root: TREE,
    git: { root: git(TREE), tool: git(TREE) },
    env: env(),
    schedStart,
    code: {
      tool: codeHash([import.meta.dir, TOOL]),
      suite: codeHash([join(TREE, "bench/suites/collect")]),
    },
    smoke,
    rounds: 0,
    roundsPlanned: target,
    selectedCases: cases,
    cases: ".",
    columns: ["collect"],
    metas: { collect: meta.meta },
    engines: selected.map((browser) => browser.name),
    versions: Object.fromEntries(selected.map((browser) => [browser.name, browser.version])),
    gate: "CTV native optimization status, timer and GC check",
    ctv: { image, artifacts, gates, snapshots: SNAPSHOTS },
    budgetS: budget,
    seconds: 0,
    minify: "terser",
    bundles: { "collect/walk": { bytes: Buffer.byteLength(js), sha: sha(js) } },
    procs,
    results: Object.fromEntries(
      selected.map((browser) => [
        browser.name,
        Object.fromEntries(
          cases.map((each) => [each, { suite: "walk", columns: { collect: null } }]),
        ),
      ]),
    ),
    wall: {},
    errors: [],
    busyMax,
    cleanMax,
    accounting: "systemd",
  };
  const start = performance.now();
  const remaining = () => (budget * 1000 - performance.now() + start) / 1000;
  const save = async () => {
    record.seconds = (performance.now() - start) / 1000;
    await Bun.write(`${path}.part`, JSON.stringify(record, null, 2));
    await rename(`${path}.part`, path);
  };
  let active: ReturnType<typeof Bun.spawn> | undefined;
  const signal = { interrupted: false };
  const interrupted = () => signal.interrupted;
  const stop = () => {
    signal.interrupted = true;
    active?.kill("SIGTERM");
  };
  const cell = async (browser: Browser, checking: boolean) => {
    const argv = containerArgv({ podman, image, owner, browser, artifacts, bun, gate: checking });
    const limit = Math.min(checking ? 50 : 330, Math.floor(remaining()) - 5);
    if (limit <= 0) throw new Error("Run budget exhausted");
    const before = mark();
    const child = Bun.spawn(["timeout", "-k", "5", String(limit), ...argv], {
      env: HOST_ENV,
      stdout: "pipe",
      stderr: "pipe",
    });
    active = child;
    const [stdout, stderr, exit] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    active = undefined;
    const load = loadSince(before);
    const ms = performance.now() - before.at;
    const encoded = stdout
      .split("\n")
      .find((line) => line.startsWith("CTV_RESULT:"))
      ?.slice("CTV_RESULT:".length);
    if (exit !== 0 || !encoded) {
      await Bun.write(join(artifacts, `${browser.name}-failure.log`), `${stderr}\n${stdout}`);
      throw new Error(`${browser.name} exit ${exit}; no result (see failure log)`);
    }
    const { version, payload } = JSON.parse(encoded) as { version: string; payload: Payload };
    if (payload.error) throw new Error(`${browser.name}: ${payload.error}`);
    const problem = identityProblem(version, browser.version, payload);
    if (problem) throw new Error(`${browser.name}: ${problem}`);
    return { version, payload, stdout, stderr, argv, load, ms };
  };
  console.log(`Record: ${path}; bundle ${sha(js)}; scheduling ${schedStart}`);
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    const eligible: Browser[] = [];
    for (const browser of selected) {
      if (interrupted()) break;
      if (!(await quiet())) {
        record.stop = "busy";
        break;
      }
      try {
        const result = await cell(browser, true);
        await Bun.write(
          join(artifacts, `${browser.name}-gate.log`),
          `${result.stdout}\n${result.stderr}`,
        );
        const problem = gateProblem(browser.major, result.payload);
        if (problem) throw new Error(problem);
        gates[browser.name] = { version: result.version, ...result.payload, argv: result.argv };
        record.versions[browser.name] = result.version;
        eligible.push(browser);
        console.log(
          `Gate ${browser.name}: ${result.version}; timer ${result.payload.quantumUs} us; status ${result.payload.initial} -> ${result.payload.optimized}`,
        );
      } catch (error) {
        record.errors.push(`${browser.name}: ${String(error)}`);
        console.error(record.errors.at(-1));
      }
      await save();
    }

    const counts = Object.fromEntries(eligible.map((browser) => [browser.name, 0]));
    const complete = () => selected.every((browser) => counts[browser.name] >= target);
    for (
      let round = 0;
      round < (smoke ? 1 : 17) && !complete() && record.stop === "interrupted" && !interrupted();
      round++
    ) {
      for (let offset = 0; offset < eligible.length; offset++) {
        const browser = eligible[(round + offset) % eligible.length];
        // oxlint-disable-next-line no-continue -- an engine already has its target of clean cells
        if (counts[browser.name] >= target) continue;
        if (interrupted()) break;
        if (remaining() < 5) {
          record.stop = "budget";
          break;
        }
        if (!(await quiet())) {
          record.stop = "busy";
          break;
        }
        const result = await cell(browser, false);
        const entries = record.results[browser.name];
        const rows = timingRows(result.payload.rows, cases, expected);
        if (result.load.busy === undefined || !Number.isFinite(result.load.busy))
          throw new Error(`${browser.name}: missing CPU accounting`);
        for (const [each, ops, samples] of rows) {
          entries[each].columns["collect"] ??= { ops, rounds: [] };
          const value = entries[each].columns["collect"];
          // oxlint-disable-next-line max-depth -- fill gaps of skipped or unclean rounds
          while (value.rounds.length < round) value.rounds.push([]);
          value.rounds[round] = samples;
        }
        const processRecord: ProcRecord = {
          round,
          engine: browser.name,
          column: "collect",
          group: "walk",
          ms: result.ms,
          ...result.load,
          ...(result.payload.cpus ? { cpus: result.payload.cpus } : {}),
        };
        procs.push(processRecord);
        record.wall[browser.name] ??= { collect: { walk: 0 } };
        const wall = record.wall[browser.name];
        wall["collect"]["walk"] += result.ms;
        if (result.load.busy <= cleanMax) counts[browser.name]++;
        const shortest = Math.min(...rows.map((item) => median(item[2])));
        console.log(
          `round ${round + 1} ${browser.name}: clean ${counts[browser.name]}/${target}, ${(result.ms / 1000).toFixed(1)} s, outside ${result.load.busy}, shortest median ${shortest.toFixed(3)} ms`,
        );
        record.rounds = round + 1;
        await save();
      }
      if (eligible.every((each) => counts[each.name] >= target)) break;
    }
    if (record.stop === "interrupted" && !interrupted())
      record.stop = complete() ? "rounds" : "cap";
    if (!complete()) process.exitCode = 1;
  } catch (error) {
    record.errors.push(String(error));
    console.error(error);
    if (remaining() <= 5) record.stop = "budget";
    process.exitCode = 1;
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    record.envEnd = envEnd();
    await save();
    console.log(`Saved ${path}: ${record.stop}, ${record.seconds.toFixed(1)} s`);
  }
}

if (args.includes("--help")) {
  console.log(USAGE);
} else {
  const options = parseOptions(args);
  const busyMax = busyMaxFor(availableParallelism());
  const cleanMax = cleanMaxFor(busyMax);
  const budget = BUDGET_S[options.mode];
  if (ACCOUNTING !== "systemd") throw new Error("CTV needs systemd accounting");
  if (held()) {
    const scope = await Bun.file("/proc/self/cgroup").text();
    if (!scope.includes(`/${BENCH_SLICE}/`)) throw new Error("CTV needs its locked systemd scope");
    await run();
  } else {
    const initial = await waitQuiet(cleanMax, 0, true);
    if (!initial.quiet) throw new Error("Machine busy; retry when idle");
    const child = Bun.spawn(
      [
        "flock",
        "-n",
        "-F",
        LOCK,
        "systemd-run",
        "--user",
        "--scope",
        "-q",
        `--slice=${BENCH_SLICE}`,
        "-p",
        `MemoryMax=${MEMORY_MAX}`,
        "-p",
        "MemorySwapMax=0",
        "--",
        "timeout",
        "-k",
        "10",
        String(budget),
        bins().bun,
        import.meta.path,
        ...args,
      ],
      // oxlint-disable-next-line node/no-process-env -- pass the lock marker to the scoped child
      { env: { ...process.env, [LOCK_VAR]: LOCK }, stdio: ["inherit", "inherit", "inherit"] },
    );
    const stop = () => {
      child.kill("SIGTERM");
    };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
    process.exitCode = await child.exited;
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}
