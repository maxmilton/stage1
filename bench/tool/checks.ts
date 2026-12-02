// The version gate. Before any timing, each engine looks up CHECKS/<engine>-<version>-<hash>.json,
// where the hash covers the engine (flags, field trials, tier, effective gate limit), the full version
// (bun revision, V8, Playwright), the executable, the hosts' fixed environment and cwd (config.ts
// HOST_ENV, HOST_CWD: every launch here gets them too), and this check code. When it is absent (an
// unseen version, flag set, environment or check code), the check suite runs; a passing result is
// cached:
// - flag availability: the engine reports unknown flags at all (PROBE_FLAG, passed last; Chrome 158's
//   V8 reports one on stderr and parses on, node exits with "bad option") and names none of the
//   engine's, and every engine flag shows in the dump;
// - the effective flag dump (--print-flag-values; Chromium: every renderer's, read from launchServer's
//   stdout) against engines.ts wantedFlags;
// - tier caps (CAPS_JS) and the Smi-safe gate with the call-tiered `| 0` witness (TIER_JS), in one
//   natives launch;
// - the compiler proof, in a separate trace launch: --trace-turbo-inlining names the witness only
//   under TurboFan, --print-turbolev-inline-functions only under Turbolev.
// bun: the gate and a DFG compile. Chromium engines with --no-turbolev also record, from one more
// launch's flag dumps, which compiler the same Chrome runs without it (a note). Firefox and WebKit
// (hosts/browsers.ts): the identity is the selected path (host build, or image Id) at the client's
// pinned revision, and the suite is one launch on that path and its gate page (engines.ts
// pageProblems); with no usable path the engine is unsupported. A suite that fails on the gate's time
// alone runs again, up to config.ts GATE_RERUNS times (engines.ts judgeRuns: host contention passes
// in seconds and only adds time, and the limits stay absolute), each earlier reading kept as a
// note. A failing suite is not cached (load or efficiency mode can be transient): the run drops the
// engine as unsupported and the next run checks it again.

// oxlint-disable node/no-sync -- one-off reads at run start

import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { sha } from "./bundle.ts";
import { CHECKS, GATE_MS, HOST_CWD, HOST_ENV, TOOL } from "./config.ts";
import {
  browserName,
  type CapsProbeResult,
  type Engine,
  type EngineCheck,
  type EngineCheckData,
  engineNotes,
  ENGINES,
  hostArgv,
  judgeRuns,
  pageFamily,
  PROBE_FLAG,
  type TierProbeResult,
  type TierTraceCounts,
  type VersionCheck,
} from "./engines.ts";
import {
  type BrowserName,
  gatePage,
  identityOf,
  launchBrowserEngine,
  type Selection,
  selectPath,
} from "./hosts/browsers.ts";
import {
  type Chrome,
  chromiumNotes,
  chromiumPath,
  evaluateIn,
  isShell,
  launchChrome,
  launchText,
  tierLines,
} from "./hosts/chromium.ts";
import { CAPS_JS, TIER_JS } from "./hosts/tier.ts";
import { bins } from "./lock.ts";

const TRACE_FLAGS = ["--trace-turbo-inlining", "--print-turbolev-inline-functions"];
/** Trace lines naming the witness, per compiler (Chrome 158 and Node 26 formats). */
const TRACE_LINES: Readonly<Record<keyof TierTraceCounts, RegExp>> = {
  turbofan: /(?:Considering|Inlining) .*<SharedFunctionInfo stage1Leaf>/u,
  turbolev: /Functions inlined into .*<SharedFunctionInfo stage1Work>/u,
  maglev: /compiling method stage1Work using Maglev/u,
};
/** The code whose change invalidates every cached check. */
const CODE = [
  "checks.ts",
  "engines.ts",
  // bins (the renamed launches) and taskSched (the scheduling verdict)
  "lock.ts",
  "hosts/tier.ts",
  "hosts/chromium.ts",
  "hosts/browsers.ts",
  "hosts/pw-server.mjs",
];

export const traceOf = (text: string): TierTraceCounts => {
  const lines = text.split("\n");
  const count = (pattern: RegExp): number => lines.filter((line) => pattern.test(line)).length;
  return {
    turbofan: count(TRACE_LINES.turbofan),
    turbolev: count(TRACE_LINES.turbolev),
    maglev: count(TRACE_LINES.maglev),
  };
};

/** The flags V8 ("unrecognized flag", Chromium's stderr) or node ("bad option") rejected. */
export const unknownIn = (text: string): string[] =>
  [...text.matchAll(/(?:unrecognized flag|bad option:) (?<flag>--\S+)/gu)].map(
    (match) => match.groups?.["flag"] ?? "",
  );

/** A launch in the hosts' environment and cwd: what the check sees, the timed hosts get. */
const spawn = (argv: string[]): { stdout: string; stderr: string; code: number } => {
  const out = Bun.spawnSync(argv, { stderr: "pipe", env: HOST_ENV, cwd: HOST_CWD });
  return { stdout: out.stdout.toString(), stderr: out.stderr.toString(), code: out.exitCode };
};
const spawnText = (argv: string[]): string => {
  const { stdout, stderr, code } = spawn(argv);
  if (code !== 0)
    throw new Error(
      `${basename(argv[0])} exit ${code}: ${stderr.trim().split("\n").slice(-3).join(" | ")}`,
    );
  return stdout.trim();
};

export const playwrightVersion = (): string => {
  try {
    const file = Bun.resolveSync("@playwright/test/package.json", TOOL);
    return (JSON.parse(readFileSync(file, "utf8")) as { version: string }).version;
  } catch {
    return "?";
  }
};

/**
 * The engine's full version and executable; Firefox and WebKit: of the path selected now, which the
 * run's timed browser uses too; Chrome's headless shell: marked `headless shell`.
 */
const identity = async (
  engine: Engine,
): Promise<{ version: string; exe: string; browser?: Selection }> => {
  const name = browserName(engine.family);
  if (name !== undefined) {
    const browser = await selectPath(name, engine.prefs);
    return { ...identityOf(name, browser), browser };
  }
  const { bun, node } = bins();
  if (engine.family === "bun")
    return {
      version: `${spawnText([bun, "--version"])} (${spawnText([bun, "--revision"])})`,
      exe: realpathSync(bun),
    };
  if (engine.family === "node")
    return {
      version: spawnText([node, "-p", "process.version + ' (V8 ' + process.versions.v8 + ')'"]),
      exe: realpathSync(node),
    };
  const exe = chromiumPath();
  const shell = isShell(exe) ? " headless shell" : "";
  return {
    version: `${spawnText([exe, "--version"])}${shell} (Playwright ${playwrightVersion()})`,
    exe,
  };
};

/** The cache file of an engine's check: <engine>-<numeric version>-<hash>.json. */
export const cacheFile = (name: string, version: string, hash: string): string =>
  `${CHECKS}/${name}-${/\d+(?:\.\d+)+/u.exec(version)?.[0] ?? "unknown"}-${hash}.json`;

/**
 * The cache key. It holds the engine's effective gate limit: an engine relying on config.ts GATE_MS
 * kept its cached pass when GATE_MS changed.
 */
export const hashOf = (engine: Engine, version: string, exe: string): string =>
  sha(
    JSON.stringify({
      engine: { ...engine, gateMs: engine.gateMs ?? GATE_MS },
      version,
      exe,
      env: HOST_ENV,
      cwd: HOST_CWD,
      code: CODE.map((file) => readFileSync(`${TOOL}/${file}`, "utf8")),
    }),
  );

interface GatheredEngineCheckData extends EngineCheckData {
  launches: string[];
  /** The full flag dumps (the run's .flags.txt). */
  dump: string;
}

const PRINT_TIER = `${TIER_JS};process.stdout.write(JSON.stringify(tier()))`;
const NODE_NATIVES = `${TIER_JS};${CAPS_JS};const measured = tier();caps().then((caps) => process.stdout.write(JSON.stringify({ ...measured, caps })))`;
const PAGE_NATIVES = `0;${TIER_JS};${CAPS_JS};(async () => ({ ...tier(), caps: await caps() }))()`;
const RUN_CAPS = `0;${CAPS_JS};caps().then(() => 0)`;

/** bun: the gate; node engines: probe, flag dump, natives (gate + caps), trace (separate spawns). */
const processSuite = (engine: Engine): GatheredEngineCheckData => {
  const { bun, node } = bins();
  if (engine.family === "bun") {
    return {
      flags: {},
      tier: JSON.parse(spawnText([bun, "-e", PRINT_TIER])) as TierProbeResult,
      launches: [`${bun} -e <tier.js>`],
      dump: "bun: no flags (the hosts' fixed environment has no BUN_JSC_* options)",
    };
  }
  const base = [node, "--expose-gc", ...engine.v8Flags];
  const probe = spawn([node, PROBE_FLAG, "-e", "0"]);
  const dump = spawn([...base, "--print-flag-values", "-e", "0"]);
  const traced = spawn([...base, ...TRACE_FLAGS, "-e", RUN_CAPS]);
  const { caps, ...tier } = JSON.parse(
    spawnText([...base, "--allow-natives-syntax", "-e", NODE_NATIVES]),
  ) as TierProbeResult & { caps: CapsProbeResult };
  return {
    flags: tierLines(dump.stdout),
    unknown: [
      ...new Set([
        ...unknownIn(probe.stderr),
        ...unknownIn(dump.stderr),
        ...unknownIn(traced.stderr),
      ]),
    ],
    tier,
    caps,
    trace: traceOf(traced.stdout),
    launches: [
      `${base.join(" ")} --print-flag-values -e 0`,
      `${base.join(" ")} --allow-natives-syntax -e <tier.js + caps.js>`,
      `${base.join(" ")} ${TRACE_FLAGS.join(" ")} -e <caps.js>`,
    ],
    dump: dump.stdout,
  };
};

/** Chromium engines: one natives launch (flags, probe, gate, caps), then one trace launch. */
const pageSuite = async (engine: Engine): Promise<GatheredEngineCheckData> => {
  const fieldTrials = engine.fieldTrials ?? false;
  const natives = await launchChrome({
    fieldTrials,
    jsFlags: [...engine.v8Flags, "--allow-natives-syntax"],
    last: [PROBE_FLAG],
    keep: true,
  });
  let measured: TierProbeResult & { caps: CapsProbeResult };
  try {
    measured = await evaluateIn<TierProbeResult & { caps: CapsProbeResult }>(
      natives.browser,
      PAGE_NATIVES,
    );
  } finally {
    await natives.close();
  }
  const traced = await launchChrome({
    fieldTrials,
    jsFlags: [...engine.v8Flags, ...TRACE_FLAGS],
    keep: true,
  });
  try {
    await evaluateIn(traced.browser, RUN_CAPS);
  } finally {
    await traced.close();
  }
  const { caps, ...tier } = measured;
  // The same Chrome without --no-turbolev (field trials as the engine has them): its compiler
  let plain: Chrome | undefined;
  if (engine.v8Flags.includes("--no-turbolev")) {
    plain = await launchChrome({
      fieldTrials,
      jsFlags: engine.v8Flags.filter((flag) => flag !== "--no-turbolev"),
      keep: true,
    });
    try {
      await evaluateIn(plain.browser, "0");
    } finally {
      await plain.close();
    }
  }
  return {
    flags: natives.flagCounts(),
    ...(plain !== undefined && { unflagged: plain.flagCounts() }),
    // One line per V8-initialising process: each flag once
    unknown: [...new Set([...unknownIn(natives.stderr()), ...unknownIn(traced.stderr())])],
    tier,
    caps,
    trace: traceOf(traced.stdout()),
    launches: [
      natives.args.join(" "),
      traced.args.join(" "),
      ...(plain === undefined ? [] : [`${plain.args.join(" ")} (the unflagged default)`]),
    ],
    dump:
      plain === undefined
        ? natives.stdout()
        : `${natives.stdout()}\n## without --no-turbolev (the unflagged default)\n${plain.stdout()}`,
  };
};

/** Firefox and WebKit: one launch on the selected path and its gate page. */
const browserSuite = async (
  name: BrowserName,
  engine: Engine,
  browser: Selection,
): Promise<GatheredEngineCheckData> => {
  const launched = await launchBrowserEngine(name, browser, engine.prefs);
  try {
    const page = await gatePage(launched, name, engine.sizes ?? "bun", browser);
    return {
      flags: {},
      tier: page.tier,
      page,
      launches: [launched.launch],
      dump: `${name}: ${page.version}, ${page.ua}; no V8 flags (path ${page.path})`,
    };
  } finally {
    await launched.close();
  }
};

/** The suite of an engine's family. */
const gather = (
  engine: Engine,
  browser: Selection | undefined,
): Promise<GatheredEngineCheckData> | GatheredEngineCheckData => {
  const name = browserName(engine.family);
  if (name === undefined)
    return engine.family === "chromium" ? pageSuite(engine) : processSuite(engine);
  if (browser === undefined) throw new Error("no path selected");
  return browserSuite(name, engine, browser);
};

/** The engine's version check: the cached one, or the suite run now (cached when it passes). */
export const versionGate = async (
  name: string,
  recheck = false,
): Promise<{ check: VersionCheck; dump: string; browser?: Selection }> => {
  const engine = ENGINES[name];
  const { version, exe, browser } = await identity(engine);
  const hash = hashOf(engine, version, exe);
  const file = cacheFile(name, version, hash);
  const base = { engine: name, version, hash, date: new Date().toISOString() };
  if (browser !== undefined && browser.path === undefined) {
    const problems = [`no usable ${name}: ${browser.skipped.join("; ")}`];
    return {
      check: { ...base, launches: [], pass: false, problems, notes: [] },
      dump: "",
      browser,
    };
  }
  const dumpFile = file.replace(/\.json$/u, ".flags.txt");
  if (!recheck && existsSync(file)) {
    const check = JSON.parse(readFileSync(file, "utf8")) as VersionCheck;
    const dump = existsSync(dumpFile) ? readFileSync(dumpFile, "utf8") : "(dump not kept)";
    return { check: { ...check, file, cached: true }, dump, ...(browser && { browser }) };
  }
  let check: VersionCheck;
  let dump = "";
  try {
    const {
      raw: { launches, dump: text, ...raw },
      problems,
      notes,
    } = await judgeRuns(engine, () => gather(engine, browser));
    dump = text;
    check = { ...base, ...raw, launches, pass: problems.length === 0, problems, notes };
  } catch (error) {
    const problems = [`check suite failed: ${launchText(error)}`];
    check = { ...base, launches: [], pass: false, problems, notes: [] };
  }
  if (check.pass) {
    mkdirSync(CHECKS, { recursive: true });
    writeFileSync(file, `${JSON.stringify(check, null, 2)}\n`);
    writeFileSync(dumpFile, dump);
  }
  return { check: { ...check, file, cached: false }, dump, ...(browser && { browser }) };
};

/**
 * The engine's check before timing: its version gate (an engine that fails it is unsupported); a
 * page engine's timed browser is checked later (engines.ts launchTimed, recheckFlags).
 */
export const verify = async (
  name: string,
  options: { recheck?: boolean; dump?: (text: string) => void } = {},
): Promise<EngineCheck> => {
  const engine = ENGINES[name];
  const { check: suite, dump, browser } = await versionGate(name, options.recheck);
  options.dump?.(dump);
  return {
    label: engine.label,
    role: engine.role,
    version: suite.version,
    launch: pageFamily(engine.family) ? "" : hostArgv(name, "<bundle>").join(" "),
    suite,
    flags: suite.flags ?? {},
    ...(browser !== undefined && { browser }),
    pass: suite.pass,
    problems: suite.problems.map((text) => `unsupported: ${text}`),
    notes: [
      ...(browser?.path === undefined ? [] : browser.skipped.map((text) => `skipped ${text}`)),
      ...engineNotes(engine),
      ...(engine.family === "chromium" ? chromiumNotes() : []),
      ...suite.notes,
    ],
  };
};
