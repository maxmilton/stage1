// stage1's bench tool (bench/README.md): one CLI over suites/<name>/suite.ts.
//   bun bench/tool/bench.ts run <suite> [column…] --mode=smoke|screen|confirm [--engines=…]
//       [--cases=<regex>] [--rounds=N] [--budget=20m] [--minify=terser|swc|bun] [--timeout=300]
//       [--no-aa] [--name=<run>] [--keep] [--root=<stage1 tree>] [--mem=6G] [--weight=N] [--pin=<cpus>]
//       [--seed=N]   (the column shuffle's, from a record's `seed`: repeats its order)
//       [--no-prelude]   (bundles without the suite's app-state prelude)
//       [--perf]   (hosts' clock, energy per round)
//       [--capped]   (a frequency cap or boost off, declared)
//       [--per-round=median|min]   (a process's per-round value, recorded: README "Reading a report")
//   bun bench/tool/bench.ts plan <suite> [column…] [--engines=…] [--cases=…] [--target=geo:2%|case:5%[@p75]]
//       [--budget=20m] [--from=<record or dir>…] [--no-aa]   (plans the A/A twin `run` adds)
//   bun bench/tool/bench.ts report <run.json> [--base=<column>] [--pick=create:create4,…] [--cases]
//   bun bench/tool/bench.ts compare <new.json> <old.json> [--engines=chrome:chromium,bun,…]
//       cells and ratios of two records (new:old engine pairs; default the engines both ran)
//   bun bench/tool/bench.ts size <suite> [variant…] [--json=<file>] [--root=<stage1 tree>]
//   bun bench/tool/bench.ts engines [engine…] [--recheck]   version gate (cached checks; --recheck
//       runs them again), timed gates, scheduling; chrome-turbofan = chrome, node-turbofan = node
//   bun bench/tool/bench.ts env [--json]
//   bun bench/tool/bench.ts diag <suite> <column> --case=<name> --engine=<arm>
//       [--what=tier,deopt,inline,ic,maps,optcode,jsc,profile,perf] [--fn=<regex>] [--cases=<regex>]
//       [--minify=…] [--root=…] [--no-prelude] [--keep] [--name=…] [--timeout=300]
//       JIT diagnostics in passes of their own: defaults V8 tier,deopt,inline,ic; bun jsc
// run, size, engines and diag take the shared lock (lock.ts) and re-execute themselves under it.

// A CLI: it exits with its command's code; engine checks run one at a time
// oxlint-disable no-console node/no-top-level-await node/no-sync unicorn/no-process-exit no-await-in-loop
// oxlint-disable oxclippy/similar-names

import { readFileSync } from "node:fs";
import { MINIFY, type Minify } from "./bundle.ts";
import { verify } from "./checks.ts";
import { compare } from "./compare.ts";
import {
  ACCOUNTING,
  BUDGET_S,
  BUSY_MAX,
  BY_TREE,
  IDLE_WAIT_S,
  KILL_AFTER_S,
  MAX_BUDGET_S,
  PROCESS_TIMEOUT_S,
} from "./config.ts";
import { DEFAULT_WHAT, diag, diagUnsupported, type What, WHATS } from "./diag.ts";
import {
  ALIASES,
  canonical,
  DEFAULT_ENGINES,
  ENGINES,
  launchTimed,
  pageFamily,
} from "./engines.ts";
import { env, envLine } from "./env.ts";
import { stopPageServer, sweep } from "./hosts/browsers.ts";
import {
  describeIdle,
  held,
  idleCheck,
  resetSched,
  schedOf,
  stopLeftovers,
  underLock,
  waitQuiet,
} from "./lock.ts";
import { loadRecords, parseTarget, planText, suiteRecords } from "./plan.ts";
import type { Mode, RunRecord } from "./record.ts";
import { analyse, checkLine, render } from "./report.ts";
import { run } from "./run.ts";
import { size } from "./size.ts";
import { MIN_ROUNDS, type PerRound } from "./stats.ts";
import { loadSuite, type Suite, variantOf } from "./suite.ts";
import { subreaper } from "./tree.ts";

const USAGE = readFileSync(import.meta.path, "utf8")
  .split("\n")
  .filter((line) => line.startsWith("//   "))
  .map((line) => line.slice(3))
  .join("\n");

const [command = "", ...args] = Bun.argv.slice(2);
const KNOWN: Record<string, string[]> = {
  run: [
    "mode",
    "engines",
    "cases",
    "rounds",
    "budget",
    "minify",
    "timeout",
    "no-aa",
    "name",
    "keep",
    "root",
    "mem",
    "weight",
    "pin",
    "seed",
    "no-prelude",
    "perf",
    "capped",
    "per-round",
  ],
  plan: ["engines", "cases", "target", "budget", "from", "no-aa"],
  report: ["base", "pick", "cases"],
  compare: ["engines"],
  size: ["json", "root"],
  engines: ["recheck"],
  env: ["json"],
  diag: [
    "case",
    "engine",
    "what",
    "fn",
    "cases",
    "minify",
    "root",
    "no-prelude",
    "keep",
    "name",
    "timeout",
  ],
};
const fail = (message: string): never => {
  console.error(`${message}\n\n${USAGE}`);
  process.exit(2);
};
const known = Object.hasOwn(KNOWN, command)
  ? KNOWN[command]
  : fail(command === "" ? "No command" : `Unknown command ${command}`);
for (const arg of args)
  if (arg.startsWith("--") && !known.includes(arg.slice(2).split("=")[0]))
    fail(`Unknown option ${arg} for ${command}`);
const option = (name: string): string | undefined =>
  args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const flag = (name: string): boolean => args.includes(`--${name}`);
if (ACCOUNTING !== "systemd" && ACCOUNTING !== "tree")
  fail(`BENCH_ACCOUNTING=${ACCOUNTING}: systemd (the default) or tree`);
// Tree accounting has no scope to cap, pin or weigh
const scoped = ["mem", "pin", "weight"].filter((name) => option(name) !== undefined);
if (BY_TREE && scoped.length > 0)
  fail(
    `${scoped.map((name) => `--${name}`).join(", ")}: BENCH_ACCOUNTING=tree has no systemd scope (README "Tree accounting")`,
  );
// Under the lock, first: tree accounting's run adopts its descendants' orphans (tree.ts)
if (held() && BY_TREE)
  try {
    subreaper();
  } catch (error) {
    console.error(`${(error as Error).message} (README "Tree accounting")`);
    process.exit(1);
  }
/** Under the lock: this process's scheduling reset (resetSched), "nice/policy before -> after". */
const schedStart = held() ? resetSched() : "";
// Under the lock, a killed command's leftovers go first (a run stops them itself, into its record)
if (held() && command !== "run") for (const line of stopLeftovers()) console.error(line);
const positional = args.filter((arg) => !arg.startsWith("--"));

const seconds = (text: string): number => {
  const match = /^(?<value>\d+(?:\.\d+)?)(?<unit>[sm]?)$/u.exec(text);
  const groups = match?.groups ?? fail(`Not a duration: ${text} (e.g. 20m, 90s)`);
  return Number(groups["value"]) * (groups["unit"] === "m" ? 60 : 1);
};
/** Engine names checked, aliases resolved (records store the canonical names). */
const canonicalList = (list: string[]): string[] => {
  const names = list.map((name) => canonical(name));
  for (const engine of names)
    if (!(engine in ENGINES))
      fail(
        `Unknown engine ${engine} (${[...Object.keys(ENGINES), ...Object.keys(ALIASES)].join(", ")})`,
      );
  if (new Set(names).size !== names.length) fail("An engine is listed twice");
  return names;
};
const engineList = (fallback: string[]): string[] =>
  canonicalList(option("engines")?.split(",") ?? fallback);
const stamp = (): string =>
  new Date().toISOString().slice(0, 16).replaceAll(/[-:]/gu, "").replace("T", "-");
/** The lock's scope options --mem/--pin (--weight goes on the bench's slice: run.ts). */
const scopeOptions = (): { mem?: string; pin?: string } => {
  const out: { mem?: string; pin?: string } = {};
  for (const name of ["mem", "pin"] as const) {
    const value = option(name);
    if (value !== undefined) out[name] = value;
  }
  return out;
};

/** Timed runs add the base's A/A twin unless --no-aa or a twin is listed; `plan` plans the same. */
const withTwin = (columns: string[]): string[] => {
  const [base] = columns;
  return flag("no-aa") || columns.some((column) => column.startsWith(`${base}~`))
    ? columns
    : [...columns, `${base}~aa`];
};

const report = (): void => {
  const file = positional[0] ?? fail("report: which record?");
  const record = JSON.parse(readFileSync(file, "utf8")) as RunRecord;
  record.name ??= (file.split("/").at(-1) ?? file).replace(/\.json$/u, "");
  const pick = option("pick");
  const analysis = analyse(record, option("base"));
  console.log(
    render(record, analysis, { cases: flag("cases"), ...(pick !== undefined && { pick }) }),
  );
};

const compareCommand = (): void => {
  const [newer, older] = [0, 1].map((index) => {
    const file = positional[index] ?? fail("compare: which two records?");
    return JSON.parse(readFileSync(file, "utf8")) as RunRecord;
  });
  const pairs =
    option("engines")
      ?.split(",")
      .map((pair): [string, string] => {
        const [left, right = left] = pair.split(":");
        return [canonical(left), right];
      })
    ?? newer.engines
      .filter((engine) => older.engines.includes(engine))
      .map((engine): [string, string] => [engine, engine]);
  console.log(compare(newer, older, pairs));
};

/** Under the lock: waits up to IDLE_WAIT_S for a quiet machine (`what` the caller then does). */
const idleFirst = async (what: string): Promise<boolean> => {
  const first = await idleCheck(3);
  if (first.idle) return true;
  console.error(`not idle: ${describeIdle(first)}; waiting up to ${IDLE_WAIT_S} s …`);
  const quiet = await waitQuiet(BUSY_MAX, IDLE_WAIT_S, true);
  if (!quiet.quiet)
    console.error(
      `still not quiet (${describeIdle({ busyOthers: quiet.busy, foreign: quiet.foreign })}): not ${what}; wait and try again`,
    );
  return quiet.quiet;
};

/**
 * Each engine's checks, as a run makes them (the version gate, then a page arm's timed browser),
 * plus the scheduling of the processes they start. The check suite times the Smi-safe gate, so it
 * waits for an idle machine first, as a timed run does (after removing containers a killed run
 * left, whose browsers would read as another benchmark).
 */
const engines = async (): Promise<number> => {
  const names = canonicalList(positional.length > 0 ? positional : Object.keys(ENGINES));
  sweep((text) => {
    console.error(text);
  });
  if (!(await idleFirst("checking"))) return 3;
  let failed = 0;
  for (const name of names) {
    const check = await verify(name, { recheck: flag("recheck") });
    const timed =
      check.pass && pageFamily(ENGINES[name].family) ? await launchTimed(name, check) : undefined;
    const sched = schedOf(timed === undefined ? {} : { [name]: timed.roots });
    await timed?.close();
    if (!check.pass) failed++;
    console.log(
      [
        checkLine(name, check),
        `  cache: ${check.suite?.file ?? "none (no usable path: nothing checked)"}`,
        `  launch: ${check.launch}`,
        ...(check.suite?.launches ?? []).map((text) => `  check launch: ${text}`),
        `  this command's processes (comm nice/policy): ${sched.summary} (reset at start: ${schedStart})`,
      ].join("\n"),
    );
  }
  await stopPageServer();
  return failed === 0 ? 0 : 1;
};

const planCommand = (suite: Suite, columns: string[], cases: string): number => {
  const engineNames = engineList(suite.defaults.engines ?? DEFAULT_ENGINES);
  const filter = new RegExp(cases, "u");
  const from = args.filter((arg) => arg.startsWith("--from=")).map((arg) => arg.slice(7));
  const input = {
    runs: from.length > 0 ? loadRecords(from) : suiteRecords(suite.name, suite.history),
    columns: withTwin(columns.length > 0 ? columns : suite.defaults.columns),
    engines: engineNames,
    cases,
    groups: Object.values(suite.groups).filter((list) => list.some((kase) => filter.test(kase)))
      .length,
    pageEngines: engineNames.filter((engine) => pageFamily(ENGINES[engine].family)).length,
  };
  const text = planText(
    input,
    parseTarget(option("target") ?? "geo:2%"),
    seconds(option("budget") ?? "20m"),
  );
  console.log(
    `plan ${suite.name} ${input.columns.join(" ")} (${input.runs.length} records)\n${text}`,
  );
  return 0;
};

/** A seed option (0 … 2^32 − 1), random when not given. */
const seedOption = (name: string): number => {
  const seed = Number(option(name) ?? crypto.getRandomValues(new Uint32Array(1))[0]);
  if (!Number.isInteger(seed) || seed < 0 || seed >= 2 ** 32)
    fail(`--${name}: an integer 0 … 2^32 − 1`);
  return seed;
};

/** run's mode, budget, minifier, rounds, seed and per-round value, checked. */
const runSettings = (): {
  mode: Mode;
  budgetS: number;
  minify: Minify;
  rounds: number;
  seed: number;
  perRound: PerRound;
} => {
  const mode = option("mode");
  if (mode !== "smoke" && mode !== "screen" && mode !== "confirm")
    return fail(
      "run: --mode=smoke|screen|confirm (smoke checks the harness; screen and confirm are timed)",
    );
  const budget = option("budget");
  const budgetS = budget === undefined ? BUDGET_S[mode] : seconds(budget);
  if (budgetS > MAX_BUDGET_S)
    fail(`--budget over ${MAX_BUDGET_S / 60} min, the longest one run may hold the shared lock`);
  const minify = option("minify") ?? "terser";
  if (!(MINIFY as readonly string[]).includes(minify)) fail(`Unknown --minify=${minify}`);
  // Without --rounds: 1 (smoke) or 9 (a count where `*` peaks: stats.ts `isGood`; 10 catches less)
  const rounds = Number(option("rounds") ?? (mode === "smoke" ? 1 : 9));
  if (!Number.isInteger(rounds) || rounds < 1) fail("--rounds: a positive integer");
  if (mode !== "smoke" && rounds < MIN_ROUNDS)
    fail(`--rounds: at least ${MIN_ROUNDS} in a timed run, the fewest for any \`*\``);
  const perRound = option("per-round") ?? "median";
  if (perRound !== "median" && perRound !== "min") fail("--per-round: median or min");
  return {
    mode,
    budgetS,
    minify: minify as Minify,
    rounds,
    seed: seedOption("seed"),
    perRound: perRound as PerRound,
  };
};

const runCommand = (
  suite: Suite,
  given: string[],
  cases: string,
  root: string,
): Promise<number> => {
  const weight = option("weight");
  const { mode, budgetS, minify, rounds, seed, perRound } = runSettings();
  const listed = given.length > 0 ? [...given] : [...suite.defaults.columns];
  const [base] = listed;
  if (variantOf(base) !== base) fail(`The base column ${base} has a ~tag`);
  const columns = mode === "smoke" ? listed : withTwin(listed);
  if (new Set(columns).size !== columns.length) fail("A column is listed twice");
  const engineNames = engineList(suite.defaults.engines ?? DEFAULT_ENGINES);
  if (!held())
    return underLock(["run", ...args], { limitS: budgetS + KILL_AFTER_S, ...scopeOptions() });
  return run({
    suite,
    columns,
    engines: engineNames,
    cases,
    rounds,
    budgetS,
    mode,
    minify,
    timeoutS: Number(option("timeout") ?? PROCESS_TIMEOUT_S),
    name: option("name") ?? `${mode}-${stamp()}`,
    keep: flag("keep"),
    root,
    schedStart,
    seed,
    perRound,
    prelude: !flag("no-prelude"),
    ...scopeOptions(),
    ...(weight !== undefined && { weight }),
    perf: flag("perf"),
    capped: flag("capped"),
  });
};

/**
 * JIT diagnostics for one case on one arm (diag.ts). Tier-up and the version gate's timing depend
 * on the machine's load, so it waits for an idle machine, as `engines` does.
 */
const diagCommand = async (
  suite: Suite,
  given: string[],
  cases: string,
  root: string,
): Promise<number> => {
  if (given.length !== 1) fail("diag: one column");
  const [column] = given;
  const kase = option("case") ?? fail("diag: --case=<name>");
  const [engine] = canonicalList([option("engine") ?? fail("diag: --engine=<arm>")]);
  const { family } = ENGINES[engine];
  if (family === "firefox" || family === "webkit") return fail(diagUnsupported(family) ?? "");
  const what = (option("what")?.split(",") ?? DEFAULT_WHAT[family]) as What[];
  for (const piece of what)
    if (!WHATS.includes(piece)) fail(`Unknown --what=${piece} (${WHATS.join(",")})`);
  const minify = option("minify") ?? "terser";
  if (!(MINIFY as readonly string[]).includes(minify)) fail(`Unknown --minify=${minify}`);
  if (!held()) return underLock(["diag", ...args], { limitS: 900 });
  if (!(await idleFirst("diagnosing"))) return 3;
  const fn = option("fn");
  return diag({
    suite,
    column,
    kase,
    engine,
    what,
    cases,
    root,
    minify: minify as Minify,
    prelude: !flag("no-prelude"),
    ...(fn !== undefined && { fn }),
    keep: flag("keep"),
    name: option("name") ?? `${column.replace("~", "_")}-${kase}-${engine}-${stamp()}`,
    timeoutS: Number(option("timeout") ?? PROCESS_TIMEOUT_S),
  });
};

const suiteCommand = async (): Promise<number> => {
  const suite = await loadSuite(positional[0] ?? fail(`${command}: which suite?`));
  const variants = new Set(suite.variants());
  const given = positional.slice(1);
  for (const column of given)
    if (!variants.has(variantOf(column)))
      fail(`No variant ${variantOf(column)} in suite ${suite.name}`);
  const root = option("root") ?? suite.root;
  const cases = option("cases") ?? ".";
  if (command === "plan") return planCommand(suite, given, cases);
  if (command === "run") return runCommand(suite, given, cases, root);
  if (command === "diag") return diagCommand(suite, given, cases, root);
  if (!held()) return underLock(["size", ...args], { limitS: 600, mem: "3G" });
  return size(suite, given, root, option("json"));
};

if (command === "env") {
  const snapshot = env();
  console.log(flag("json") ? JSON.stringify(snapshot, null, 2) : envLine(snapshot));
} else if (command === "report") {
  report();
} else if (command === "compare") {
  compareCommand();
} else if (command === "engines") {
  // The hard limit covers the idle wait and a cold check suite of every arm (26 s; 300 s spare)
  const limitS = IDLE_WAIT_S + 300;
  process.exit(held() ? await engines() : await underLock(["engines", ...args], { limitS }));
} else {
  process.exit(await suiteCommand());
}
