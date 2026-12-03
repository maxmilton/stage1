// Stage1 benchmark CLI. See bench/README.md for the measurement walkthrough.

// A CLI: it exits with its command's code; engine checks run one at a time
// oxlint-disable no-console node/no-top-level-await node/no-sync unicorn/no-process-exit no-await-in-loop
// oxlint-disable oxclippy/similar-names

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { MINIFY, type Minify } from "./bundle.ts";
import { verify } from "./checks.ts";
import { commands } from "./commands.ts";
import { compare } from "./compare.ts";
import {
  ACCOUNTING,
  BUDGET_S,
  BUSY_MAX,
  BY_TREE,
  IDLE_WAIT_S,
  INFRA,
  KILL_AFTER_S,
  MAX_BUDGET_S,
  PROCESS_TIMEOUT_S,
  RECORDS,
  SCRATCH,
  TREE,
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
import { columnProvenance, env, envLine } from "./env.ts";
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
import { outputName } from "./output.ts";
import { loadRecords, parseTarget, plan, suiteRecords } from "./plan.ts";
import type { Mode, RunRecord } from "./record.ts";
import { analyse, checkLine, render } from "./report.ts";
import { run } from "./run.ts";
import { size } from "./size.ts";
import { MIN_ROUNDS } from "./stats.ts";
import {
  type ColumnSources,
  loadSuite,
  parseColumns,
  selectedCases,
  type Suite,
  variantOf,
} from "./suite.ts";
import { subreaper } from "./tree.ts";

function selectionText(groups: Readonly<Record<string, readonly string[]>>): string {
  return Object.entries(groups)
    .map(([group, names]) => `${group}: ${names.join(" ")}`)
    .join("\n");
}

const [command = "", ...args] = Bun.argv.slice(2);
const fail = (message: string): never => {
  console.error(message);
  process.exit(2);
};
if (command === "" || command === "--help") {
  console.log("Usage: bun run bench <command> [arguments]\n");
  for (const [name, { purpose }] of Object.entries(commands))
    console.log(`  ${name.padEnd(8)} ${purpose}`);
  console.log("\nUse <command> --help for options and an example.");
  process.exit(0);
}
const spec = Object.hasOwn(commands, command)
  ? commands[command]
  : fail(`Unknown command ${command}`);
const options = spec.options.split(" ");
if (args.includes("--help")) {
  console.log(
    [
      spec.purpose,
      `Usage: bun run bench ${command} ${spec.args}`.trimEnd(),
      ...options.map((opt) => `  --${opt}`),
      `Example: bun run bench ${spec.example}`,
    ].join("\n"),
  );
  process.exit(0);
}
for (const arg of args.filter((each) => each.startsWith("--"))) {
  const [name] = arg.slice(2).split("=");
  const hasEquals = arg.includes("=");
  const form = options.find((opt) => opt === name || opt.startsWith(`${name}=`));
  if (form === undefined) fail(`Unknown option ${arg} for ${command}`);
  else if (form === name ? hasEquals : !hasEquals || arg === `--${name}=`)
    fail(`${command}: use --${form}`);
}
const option = (name: string): string | undefined =>
  args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const flag = (name: string): boolean => args.includes(`--${name}`);
const positional = args.filter((arg) => !arg.startsWith("--"));
if (
  (command === "plan" || command === "run")
  && option("case") !== undefined
  && option("cases") !== undefined
)
  fail(`${command}: choose --case=<name> or --cases=<regex>`);
if (command === "list") {
  if (positional.length > 1) fail("list: supply at most one suite");
  const arg = positional.at(0);
  if (arg === undefined) {
    const dir = `${INFRA}/suites`;
    const names = readdirSync(dir)
      .filter((name) => /^[\w-]+$/u.test(name) && existsSync(`${dir}/${name}/suite.ts`))
      .toSorted();
    console.log(flag("json") ? JSON.stringify(names) : names.join("\n"));
  } else {
    const suite = await loadSuite(arg);
    const variants = suite.variants();
    const defaults = {
      columns: suite.defaults.columns,
      engines: suite.defaults.engines ?? DEFAULT_ENGINES,
    };
    console.log(
      flag("json")
        ? JSON.stringify({ name: suite.name, variants, defaults, groups: suite.groups })
        : [
            suite.name,
            `Variants: ${variants.join(" ")}`,
            `Default columns: ${defaults.columns.join(" ")}`,
            `Default engines: ${defaults.engines.join(",")}`,
            selectionText(suite.groups),
          ].join("\n"),
    );
  }
  process.exit(0);
}
if (ACCOUNTING !== "systemd" && ACCOUNTING !== "tree")
  fail(`BENCH_ACCOUNTING=${ACCOUNTING}: systemd (the default) or tree`);
// Tree accounting has no scope to cap, pin or weigh
const scoped = ["mem", "pin", "weight"].filter((name) => option(name) !== undefined);
if (BY_TREE && scoped.length > 0)
  fail(
    `${scoped.map((name) => `--${name}`).join(", ")}: BENCH_ACCOUNTING=tree has no systemd scope (bench/METHODOLOGY.md "Tree accounting")`,
  );
// Under the lock, first: tree accounting's run adopts its descendants' orphans (tree.ts)
if (held() && BY_TREE)
  try {
    subreaper();
  } catch (error) {
    console.error(`${(error as Error).message} (bench/METHODOLOGY.md "Tree accounting")`);
    process.exit(1);
  }
/** Under the lock: this process's scheduling reset (resetSched), "nice/policy before -> after". */
const schedStart = held() ? resetSched() : "";
// Under the lock, a killed command's leftovers go first (a run stops them itself, into its record)
if (held() && command !== "run") for (const line of stopLeftovers()) console.error(line);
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
 * Each engine's checks, as a run makes them (the version gate, then a page engine's timed browser),
 * plus the scheduling of the processes they start. The version check times the Smi-safe gate, so it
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

const shellArg = (arg: string): string =>
  /^[\w@%+=:,./-]+$/u.test(arg) ? arg : `'${arg.replaceAll("'", String.raw`'\''`)}'`;

const planCommand = async (
  suite: Suite,
  specs: string[],
  { columns, sources }: ReturnType<typeof parseColumns>,
  cases: string,
  groups: Record<string, string[]>,
): Promise<number> => {
  const engineNames = engineList(suite.defaults.engines ?? DEFAULT_ENGINES);
  const target = parseTarget(option("target") ?? "geo:2%");
  const eligible = Object.entries(groups)
    .filter(([group]) => !suite.heapGroups?.includes(group))
    .flatMap(([, names]) => names)
    .filter((name) => target.kind === "case" || !suite.excludeFromAggregate?.includes(name));
  if (columns.length < 2) {
    console.log(
      `${selectionText(groups)}\nNo confirmation command: the target requires two comparable columns.`,
    );
    return 0;
  }
  const baseline = await suite.load(sources[columns[0]].variant);
  for (const column of columns) {
    const { variant } = sources[column];
    const loaded = variant === sources[columns[0]].variant ? baseline : await suite.load(variant);
    if (!eligible.some((name) => !loaded.na.has(name) && !baseline.na.has(name))) {
      console.log(
        `${selectionText(groups)}\nNo confirmation command: ${column} has no comparable timing case for the ${target.kind} target.`,
      );
      return 0;
    }
  }

  const from = args.filter((arg) => arg.startsWith("--from=")).map((arg) => arg.slice(7));
  const input = {
    runs: from.length > 0 ? loadRecords(from) : suiteRecords(suite.name, suite.history),
    columns,
    sources,
    engines: engineNames,
    cases,
    groups: Object.keys(groups).length,
    pageEngines: engineNames.filter((engine) => pageFamily(ENGINES[engine].family)).length,
  };
  const result = plan(input, target, seconds(option("budget") ?? "20m"));
  console.log(`plan ${suite.name} ${columns.join(" ")} (${input.runs.length} records)`);
  for (const [label, source] of Object.entries(columnProvenance(sources)))
    console.log(
      `  ${label}: ${source.variant} from ${source.root} (${source.git.sha ?? "no commit"})`,
    );
  console.log(`${selectionText(groups)}\n${result.text}`);
  if (typeof result.recommendation === "number") {
    const shared = args.filter(
      (arg) =>
        arg.startsWith("--")
        && !["from", "budget", "engines", "target"].includes(arg.slice(2).split("=")[0]),
    );
    const prefix =
      process.cwd() === TREE && INFRA === `${TREE}/bench`
        ? ["bun", "run", "bench"]
        : ["bun", import.meta.path];
    const next = [
      ...prefix,
      "run",
      positional[0],
      ...specs,
      ...shared,
      `--engines=${engineNames.join(",")}`,
      "--mode=confirm",
      `--target=${option("target") ?? "geo:2%"}`,
      `--rounds=${result.recommendation}`,
      `--budget=${option("budget") ?? "20m"}`,
    ];
    console.log(next.map((arg) => shellArg(arg)).join(" "));
  } else console.log(`No confirmation command: ${result.recommendation}.`);
  return 0;
};

/** A seed option (0 … 2^32 − 1), random when not given. */
const seedOption = (name: string): number => {
  const seed = Number(option(name) ?? crypto.getRandomValues(new Uint32Array(1))[0]);
  if (!Number.isInteger(seed) || seed < 0 || seed >= 2 ** 32)
    fail(`--${name}: an integer 0 … 2^32 − 1`);
  return seed;
};

/** run's mode, budget, minifier, rounds, and seed, checked. */
const runSettings = (): {
  mode: Mode;
  budgetS: number;
  minify: Minify;
  rounds: number;
  seed: number;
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
  return {
    mode,
    budgetS,
    minify: minify as Minify,
    rounds,
    seed: seedOption("seed"),
  };
};

const runCommand = (
  suite: Suite,
  columns: string[],
  cases: string,
  sources: ColumnSources,
  groups: Record<string, string[]>,
): Promise<number> => {
  const target = option("target");
  const measurementTarget = target === undefined ? undefined : parseTarget(target);
  const weight = option("weight");
  const { mode, budgetS, minify, rounds, seed } = runSettings();
  const engineNames = engineList(suite.defaults.engines ?? DEFAULT_ENGINES);
  if (!held())
    return underLock(["run", ...args], { limitS: budgetS + KILL_AFTER_S, ...scopeOptions() });
  console.error(selectionText(groups));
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
    sources,
    selected: groups,
    ...(measurementTarget !== undefined && { target: measurementTarget }),
    name: outputName(
      `${RECORDS}/${suite.name}`,
      option("name") ?? `${mode}-${stamp()}`,
      option("name") !== undefined,
      [".log", ".flags.txt", ".json", ".txt"],
    ),
    keep: flag("keep"),
    root: sources[columns[0]].root,
    schedStart,
    seed,
    prelude: !flag("no-prelude"),
    ...scopeOptions(),
    ...(weight !== undefined && { weight }),
    perf: flag("perf"),
    capped: flag("capped"),
  });
};

/**
 * JIT diagnostics for one case on one engine (diag.ts). Tier-up and the version gate's timing
 * depend on the machine's load, so it waits for an idle machine, as `engines` does.
 */
const diagCommand = async (
  suite: Suite,
  variant: string,
  column: string,
  cases: string,
  root: string,
): Promise<number> => {
  const caseName = option("case") ?? fail("diag: --case=<name>");
  const [engine] = canonicalList([option("engine") ?? fail("diag: --engine=<engine>")]);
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
    variant,
    column,
    caseName,
    engine,
    what,
    cases,
    root,
    minify: minify as Minify,
    prelude: !flag("no-prelude"),
    ...(fn !== undefined && { fn }),
    keep: flag("keep"),
    name: outputName(
      `${RECORDS}/${suite.name}/diag`,
      option("name") ?? `${column.replace("~", "_")}-${caseName}-${engine}-${stamp()}`,
      option("name") !== undefined,
      [".txt", ".json", ".optcode.txt"],
      flag("keep") ? SCRATCH : undefined,
    ),
    timeoutS: Number(option("timeout") ?? PROCESS_TIMEOUT_S),
  });
};

const addTwin = (columns: string[], sources: ColumnSources): void => {
  const [base] = columns;
  if (columns.length === 0) fail("No columns selected");
  if (variantOf(base) !== base) fail(`The base column ${base} has a ~tag`);
  if (
    (command === "plan" || option("mode") !== "smoke")
    && !flag("no-aa")
    && !columns.some((label) => label.startsWith(`${base}~`))
  ) {
    const twin = `${base}~aa`;
    columns.push(twin);
    sources[twin] = sources[base];
  }
};

const suiteCommand = async (): Promise<number> => {
  const suite = await loadSuite(positional[0] ?? fail(`${command}: which suite?`));
  const root = option("root") ?? suite.root;
  const exact = command === "run" || command === "plan" ? option("case") : undefined;
  const cases =
    exact === undefined
      ? (option("cases") ?? ".")
      : `^${exact.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`)}$`;
  let specs = positional.slice(1);
  if (specs.length === 0 && command !== "diag")
    specs = command === "size" ? suite.variants() : suite.defaults.columns;
  let parsed;
  try {
    parsed = parseColumns(suite, specs, root);
  } catch (error) {
    return fail((error as Error).message);
  }
  const { columns, sources } = parsed;
  if (command === "run" || command === "plan") {
    addTwin(columns, sources);
    let groups;
    try {
      groups = selectedCases(suite, cases);
    } catch (error) {
      return fail((error as Error).message);
    }
    if (command === "plan") return planCommand(suite, specs, parsed, cases, groups);
    return runCommand(suite, columns, cases, sources, groups);
  }
  if (command === "diag") {
    if (columns.length !== 1) fail("diag: one column");
    const source = sources[columns[0]];
    return diagCommand(suite, source.variant, columns[0], cases, source.root);
  }
  if (!held()) return underLock(["size", ...args], { limitS: 600, mem: "3G" });
  return size(suite, columns, sources, option("json"));
};

if (command === "env") {
  const snapshot = env();
  console.log(flag("json") ? JSON.stringify(snapshot, null, 2) : envLine(snapshot));
} else if (command === "report") {
  report();
} else if (command === "compare") {
  compareCommand();
} else if (command === "engines") {
  // The hard limit covers the idle wait and a cold version check of every engine (26 s; 300 s spare)
  const limitS = IDLE_WAIT_S + 300;
  process.exit(held() ? await engines() : await underLock(["engines", ...args], { limitS }));
} else {
  process.exit(await suiteCommand());
}
