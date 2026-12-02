// `bench.ts diag`: why a case runs as it does, in passes of its own, never inside timed
// samples. It bundles the case's group exactly as `run` does (entry, prelude, Bun, second pass;
// checked byte for byte against run's build) plus source maps, then runs the bundle once per pass
// the asked-for pieces need, each in a fresh host process or page of the engine (its flags, the hosts'
// fixed environment and cwd), and maps every bundle position back to a source line:
//   log        V8: tier, deopt, ic   --log-code --log-deopt [--log-ic]: code objects per tier (OSR
//              marked) and what each optimized one inlined, deopts with kind, reason and position,
//              IC state transitions per site
//   inline     V8   --trace-turbo-inlining (+ --log-code to name functions): TurboFan's inlined and
//              dropped call sites with reasons and budgets, and Chrome 158's Turbolev [TLV] lines,
//              which come only with it. V8's default compile concurrency stays: tracing with fewer
//              compile threads, or synchronously, changed what tiered up when (node reactive track4:
//              15.5 ns/op traced as timed, 9.6 on one TurboFan thread, 12.1 synchronous)
//   inline-maglev  V8   --trace-maglev-inlining --trace-opt: Maglev's (and node --turbolev's) decisions,
//              a pass of its own so its main-thread prints do not cut into TurboFan's lines
//   optcode    V8   --print-opt-code (node; Chromium release builds print none), filtered by --fn
//   maps       V8   the suite's `objects` hook, %HasFastProperties / %HaveSameMap
//   jsc        bun  BUN_JSC_*: compiles per tier, OSR exits, inline calls, each function's source
//   jsc-graph  bun  BUN_JSC_dumpGraphAfterParsing alone (Bun 1.4.4 aborts with the reports above):
//              megamorphic nodes per DFG/FTL graph
//   profile    --cpu-prof (bun, node) / the Profiler domain (Chromium)
//   perf       perf stat around the host process (bun, node)
// Every pass reports the case's median ns/op, to compare with the timed run's. The case's code is
// the lines between the first and last line naming it in quotes (a suite names a case in `want("…")`
// and in its row); the text leaves out the code of the group's other cases (the JSON keeps all). A
// pass runs the whole group (shared code shows what every case so far did to it): narrow it with
// --cases, run's option, when the cases before it do not matter.

// A CLI step: passes run one at a time; the JSON copies records for output
// oxlint-disable no-console node/no-sync oxc/no-map-spread oxclippy/similar-names

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import type { CDPSession, Page } from "@playwright/test";
import {
  bunBundle,
  bunBundleMapped,
  type Minify,
  secondPass,
  secondPassMapped,
  sha,
} from "./bundle.ts";
import { verify } from "./checks.ts";
import { HOST_CWD, HOST_ENV, RECORDS, SCRATCH, TREE } from "./config.ts";
import {
  atOffset,
  type Compiler,
  type CpuProfile,
  type Decision,
  type Deopt,
  IC_STATES,
  type IcSite,
  type JscFn,
  locateSource,
  type OptCode,
  parseInlining,
  parseJsc,
  parseOptCode,
  parsePerf,
  parseV8Log,
  places,
  type ProfileRow,
  type ProfileSummary,
  profileSummary,
  stripAnsi,
  TIERS,
  tokensOf,
  untag,
  type V8Fn,
  type V8Log,
  type Where,
} from "./diagparse.ts";
import {
  type Engine,
  type EngineCheck,
  ENGINES,
  type Family,
  HOST_BUN,
  HOST_NODE,
} from "./engines.ts";
import { git } from "./env.ts";
import { launchChrome, open, PAGE_HEAD, PAGE_URL } from "./hosts/chromium.ts";
import type { BenchGlobals, Row } from "./hosts/globals.ts";
import { bins } from "./lock.ts";
import { entryOf, type Suite, withPrelude } from "./suite.ts";

export const WHATS = [
  "tier",
  "deopt",
  "inline",
  "ic",
  "maps",
  "optcode",
  "jsc",
  "profile",
  "perf",
] as const;
export type What = (typeof WHATS)[number];
export type DiagnosticPass =
  | "log"
  | "inline"
  | "inline-maglev"
  | "optcode"
  | "maps"
  | "jsc"
  | "jsc-graph"
  | "profile"
  | "perf";

/** The families diag reads (Firefox and WebKit: not in the tool yet). */
export type DiagFamily = Exclude<Family, "firefox" | "webkit">;
/** Why diag cannot run on an engine of `family`, if it cannot. */
export const diagUnsupported = (family: Family): string | undefined =>
  family === "firefox" || family === "webkit"
    ? `diag: bun, node and chromium arms only (no ${family} logs or traces in the tool yet)`
    : undefined;

/** What diag shows when --what is not given. */
export const DEFAULT_WHAT: Readonly<Record<DiagFamily, What[]>> = {
  bun: ["jsc"],
  node: ["tier", "deopt", "inline", "ic"],
  chromium: ["tier", "deopt", "inline", "ic"],
};

/** The passes one piece needs on an engine family, or why the family cannot give it. */
const piecePasses = (family: DiagFamily, piece: What): DiagnosticPass[] | string => {
  if (piece === "profile") return ["profile"];
  if (piece === "perf") return family === "chromium" ? "perf: bun and node hosts only" : ["perf"];
  // JSC's reports answer tier (compiles), deopt (OSR exits), inline and ic (megamorphic nodes)
  if (family === "bun")
    return piece === "maps" || piece === "optcode"
      ? `${piece}: V8 arms only`
      : ["jsc", "jsc-graph"];
  if (piece === "jsc") return "jsc: bun only";
  if (piece === "inline") return ["inline", "inline-maglev"];
  return [piece === "tier" || piece === "deopt" || piece === "ic" ? "log" : piece];
};

/** The passes the pieces need on an engine family, and the pieces it cannot give. */
export const passesFor = (
  family: DiagFamily,
  what: readonly What[],
): { passes: DiagnosticPass[]; problems: string[] } => {
  const passes = new Set<DiagnosticPass>();
  const problems: string[] = [];
  for (const piece of what) {
    const needs = piecePasses(family, piece);
    if (typeof needs === "string") problems.push(needs);
    else for (const pass of needs) passes.add(pass);
  }
  return { passes: [...passes], problems };
};

export interface DiagOptions {
  suite: Suite;
  column: string;
  caseName: string;
  engine: string;
  what: What[];
  /** run's --cases: which of the group's cases the bundle runs. */
  cases: string;
  root: string;
  variant: string;
  minify: Minify;
  prelude: boolean;
  /** optcode: a regex over the function's label (source line) or minified name. */
  fn?: string;
  keep: boolean;
  name: string;
  timeoutS: number;
}

const PERF_EVENTS = [
  "task-clock",
  "cycles",
  "instructions",
  "branches",
  "branch-misses",
  "cache-misses",
  "L1-dcache-load-misses",
];
/** V8 passes log code creation to name functions: one log per isolate, in the pass's directory. */
const LOG = ["--log-code", "--logfile=<dir>/v8.log"];
const JSC_ENV = {
  BUN_JSC_reportCompileTimes: "1",
  BUN_JSC_printEachOSRExit: "1",
  BUN_JSC_printEachDFGFTLInlineCall: "1",
  BUN_JSC_dumpSourceAtDFGTime: "1",
};
const JSC_GRAPH_ENV = { BUN_JSC_dumpGraphAfterParsing: "1" };

/**
 * maps: the checks appended to the suite's objects entry (natives in strings: the bundler parses
 * JS).
 */
const MAPS_CHECK = String.raw`
const fast = new Function("o", "return %HasFastProperties(o)");
const same = new Function("a", "b", "return %HaveSameMap(a, b)");
globalThis.benchReport(Object.entries(globalThis.benchObjects).map(([label, list]) => [label, list.length, [
  list.filter((o) => fast(o)).length,
  list.filter((o) => same(o, list[0])).length,
  list.filter((o) => fast(Object.getPrototypeOf(o))).length,
]]));`;

// ── Launching ──

export interface Ran {
  stdout: string;
  stderr: string;
  rows: Row[];
  error?: string;
  profile?: CpuProfile;
}

/** The host's report: the last `{"rows":…}` line of its stdout (traces may surround it). */
const hostRows = (stdout: string): Row[] => {
  const at = stdout.lastIndexOf('{"rows":');
  if (at === -1) return [];
  try {
    return (JSON.parse(stdout.slice(at).split("\n")[0]) as { rows: Row[] }).rows;
  } catch {
    return [];
  }
};

const spawnHost = async (
  argv: string[],
  env: Record<string, string>,
  timeoutS: number,
): Promise<Ran> => {
  const child = Bun.spawn(argv, {
    env: { ...HOST_ENV, ...env },
    cwd: HOST_CWD,
    stdout: "pipe",
    stderr: "pipe",
    timeout: timeoutS * 1000,
    killSignal: "SIGKILL",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  const rows = hostRows(stdout);
  const last = stderr.trim().split("\n").slice(-3).join(" | ");
  return {
    stdout,
    stderr,
    rows,
    ...((code !== 0 || rows.length === 0) && {
      error: `exit ${code}${child.signalCode === null ? "" : ` (${child.signalCode})`}: ${last}`,
    }),
  };
};

/**
 * A crashed host process runs again, at most RETRIES times: Bun 1.4.4 segfaults now and then with
 * BUN_JSC_dumpSourceAtDFGTime (1–3 runs in 10 on one store-suite read bundle, none without it).
 */
const RETRIES = 2;
const CRASH = /\((?:SIGSEGV|SIGABRT|SIGBUS)\)/u;

/** spawnHost, run again while the process crashed; how many runs crashed. */
export const spawnRetried = async (
  argv: string[],
  env: Record<string, string>,
  timeoutS: number,
): Promise<{ result: Ran; crashes: number }> => {
  let result = await spawnHost(argv, env, timeoutS);
  let crashes = 0;
  while (CRASH.test(result.error ?? "") && crashes < RETRIES) {
    crashes++;
    // oxlint-disable-next-line no-await-in-loop -- the same process again, after it crashed
    result = await spawnHost(argv, env, timeoutS);
  }
  return { result, crashes };
};

/** CDP's Profiler, started on a fresh page before it loads. */
const startProfiler = async (page: Page): Promise<CDPSession> => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.setSamplingInterval", { interval: 1000 });
  await cdp.send("Profiler.start");
  return cdp;
};

/** One page of a fresh browser of the engine; `profile` records it with the Profiler domain. */
const runPage = async (
  engine: Engine,
  flags: string[],
  js: string,
  timeoutS: number,
  profile: boolean,
): Promise<Ran> => {
  const chrome = await launchChrome({
    fieldTrials: engine.fieldTrials ?? false,
    jsFlags: [...engine.v8Flags, ...flags],
    keep: true,
  });
  const ran: Ran = { stdout: "", stderr: "", rows: [] };
  try {
    let cdp: CDPSession | undefined;
    const page = await open(
      chrome.browser,
      js,
      profile
        ? async (fresh) => {
            cdp = await startProfiler(fresh);
          }
        : undefined,
    );
    try {
      await page.waitForFunction(() => (globalThis as unknown as BenchGlobals).benchResult, null, {
        timeout: timeoutS * 1000,
        polling: 100,
      });
      const [rows, error] = await page.evaluate((): [Row[], string | undefined] => {
        const host = globalThis as unknown as BenchGlobals;
        return [host.benchResult ?? [], host.benchError];
      });
      ran.rows = rows;
      if (error !== undefined) ran.error = error;
    } catch (error) {
      [ran.error] = String(error).split("\n");
    }
    if (cdp !== undefined) {
      const stopped = await cdp.send("Profiler.stop");
      ran.profile = stopped.profile as CpuProfile;
    }
    await page.close();
  } finally {
    await chrome.close();
    ran.stdout = chrome.stdout();
    ran.stderr = chrome.stderr();
  }
  return ran;
};

/** The V8 log in `dir` that holds the bundle's script (Chromium: one log per renderer). */
const v8Log = (dir: string, url: string): string => {
  for (const file of readdirSync(dir).filter((name) => name.endsWith("v8.log"))) {
    const text = readFileSync(`${dir}/${file}`, "utf8");
    if (text.includes(url)) return text;
  }
  return "";
};

/** The .cpuprofile bun or node wrote into `dir`. */
const cpuProfile = (dir: string): CpuProfile | undefined => {
  const file = readdirSync(dir).find((name) => name.endsWith(".cpuprofile"));
  return file === undefined
    ? undefined
    : (JSON.parse(readFileSync(`${dir}/${file}`, "utf8")) as CpuProfile);
};

/** The case's median ns per op in a pass's rows. */
const nsPerOp = (rows: Row[], caseName: string): number | undefined => {
  const row = rows.find(([name]) => name === caseName);
  const samples = row?.[2]?.toSorted((left, right) => left - right);
  if (row === undefined || samples === undefined || samples.length === 0) return undefined;
  return Math.round((samples[Math.floor(samples.length / 2)] / row[1]) * 1e8) / 100;
};

// ── Text ──

const tail = (file: string): string => file.split("/").slice(-2).join("/");
const label = (where: Where): string =>
  where.file === undefined
    ? `bundle ${where.at}`
    : `${tail(where.file)}:${where.line} \`${where.text}\``;
const place = (where: Where): string =>
  where.file === undefined ? `bundle ${where.at}` : `${tail(where.file)}:${where.line}`;
const mark = (where: Where): string => (where.inCase ? "case " : "     ");
const counted = (counts: Record<string, number>, limit = 6): string =>
  Object.entries(counts)
    .toSorted((left, right) => right[1] - left[1])
    .slice(0, limit)
    .map(([key, count]) => (count === 1 ? key : `${key} ×${count}`))
    .join(", ");
const sum = (counts: Record<string, number>): number =>
  Object.values(counts).reduce((total, count) => total + count, 0);
const tally = (counts: Record<string, number>, key: string, count = 1): void => {
  counts[key] = (counts[key] ?? 0) + count;
};
/** Other cases' code left out; the case's code first, then by weight. */
const byCase = <T>(rows: T[], where: (row: T) => Where, weight: (row: T) => number): T[] =>
  rows
    .filter((row) => !where(row).otherCase)
    .toSorted(
      (left, right) =>
        Number(where(right).inCase) - Number(where(left).inCase) || weight(right) - weight(left),
    );

/** "sparkplug 1, maglev 2 (OSR 1), turbofan 1": code objects per tier past Ignition. */
const tierText = (fn: V8Fn, top: string): string =>
  ["^", "+", "*"]
    .flatMap((marker) => {
      const osr = fn.codes[`o${marker}`] ?? 0;
      const all = (fn.codes[marker] ?? 0) + osr;
      const name = marker === "*" ? top : TIERS[marker];
      return all === 0 ? [] : [`${name} ${all}${osr > 0 ? ` (OSR ${osr})` : ""}`];
    })
    .join(", ");

type At = (at: string) => Where;

const tierLines = (where: At, log: V8Log, top: string): string[] => {
  const hot = Object.values(log.fns).filter((fn) =>
    Object.keys(fn.codes).some((marker) => marker !== "~"),
  );
  return [
    `tier (V8 log: code objects per tier, OSR in brackets; what optimized code inlined): ${hot.length} functions past Ignition`,
    ...byCase(
      hot,
      (fn) => where(fn.at),
      (fn) => sum(fn.codes),
    )
      .slice(0, 25)
      .map((fn) => {
        const inlined: Record<string, number> = {};
        for (const [at, count] of Object.entries(fn.inlined))
          tally(inlined, place(where(at)), count);
        const out = log.deopts.filter((deopt) => deopt.fn === fn.at).length;
        return `  ${mark(where(fn.at))}${label(where(fn.at))}: ${tierText(fn, top)}${out > 0 ? `; ${out} deopts` : ""}${Object.keys(inlined).length > 0 ? `; inlines ${counted(inlined, 4)}` : ""}`;
      }),
  ];
};

const deoptLines = (where: At, log: V8Log, top: string): string[] => {
  const groups = new Map<string, { deopt: Deopt; count: number }>();
  for (const deopt of log.deopts) {
    const key = `${deopt.fn} ${deopt.at} ${deopt.kind} ${deopt.reason}`;
    const entry = groups.get(key) ?? { deopt, count: 0 };
    entry.count++;
    groups.set(key, entry);
  }
  const tier = (marker: string): string => {
    const base = marker.replace("o", "");
    return base === "*" ? top : (TIERS[base] ?? marker);
  };
  return [
    `deopt (V8 log: code-deopt events): ${log.deopts.length}`,
    ...byCase(
      [...groups.values()],
      ({ deopt }) => where(deopt.fn),
      ({ count }) => count,
    )
      .slice(0, 20)
      .map(
        ({ deopt, count }) =>
          `  ${mark(where(deopt.fn))}${count}× ${deopt.kind} "${deopt.reason}" at ${label(where(deopt.at))} in ${place(where(deopt.fn))} (${tier(deopt.marker)} code)`,
      ),
  ];
};

const finalState = (site: IcSite): string => site.states.at(-1) ?? "";

const icLines = (where: At, log: V8Log): string[] => {
  const states: Record<string, number> = {};
  for (const site of log.ics) tally(states, IC_STATES[finalState(site)] ?? finalState(site));
  const odd = log.ics.filter((site) => ["P", "N", "G"].includes(finalState(site)));
  return [
    `ic (V8 log: --log-ic, the bundle's IC sites by final state): ${counted(states, 8)}`,
    ...byCase(
      odd,
      (site) => where(site.at),
      (site) => site.states.length,
    )
      .slice(0, 20)
      .map(
        (site) =>
          `  ${mark(where(site.at))}${site.type} ${IC_STATES[finalState(site)]} at ${label(where(site.at))}: ${["0", ...site.states].join("→")}, ${site.maps} maps${site.keys.length > 0 ? `, keys ${site.keys.slice(0, 6).join(" ")}` : ""}`,
      ),
  ];
};

/**
 * A callee or compiled function: by SharedFunctionInfo, else by its name if one function has it
 * (the log may prefix a minified variable: "R.Object.defineProperties…" for the trace's
 * "Object.defineProperties…").
 */
export const resolver = (
  log: V8Log,
): ((sfi: string | undefined, name: string) => string | undefined) => {
  const fns = Object.values(log.fns);
  return (sfi, name) => {
    const at = sfi === undefined ? undefined : log.sfis[untag(sfi)];
    if (at !== undefined || name === "") return at;
    const named = fns.filter((fn) => fn.name === name || fn.name.endsWith(`.${name}`));
    return named.length === 1 ? named[0].at : undefined;
  };
};

interface InlineGroup {
  decision: Decision;
  callee?: string;
  into?: string;
  count: number;
  used: number[];
}

const inlineText = (where: At, group: InlineGroup): string => {
  const { decision } = group;
  const callee =
    group.callee === undefined
      ? `${decision.name || "(anonymous)"} (unresolved)`
      : label(where(group.callee));
  const into = group.into === undefined ? "" : ` into ${place(where(group.into))}`;
  const used =
    group.used.length === 0
      ? ""
      : [...new Set([Math.min(...group.used), Math.max(...group.used)])].join("–");
  const reason = decision.reason.replace("…", used);
  return `  ${decision.compiler} ${decision.inlined ? "inlined" : "NOT inlined"} ×${group.count} ${callee}${into}${reason ? `: ${reason}` : ""}`;
};

/** Counts a decision with the others of its compiler, verdict, callee, function and reason. */
const addGroup = (
  groups: Map<string, InlineGroup>,
  decision: Decision,
  callee?: string,
  into?: string,
): void => {
  const used = /at (?<used>\d+)\//u.exec(decision.reason)?.groups?.["used"];
  const reason = decision.reason.replace(/at \d+\//u, "at …/");
  const key = `${decision.compiler} ${decision.inlined} ${callee ?? decision.name} ${into ?? ""} ${reason}`;
  const group = groups.get(key) ?? {
    decision: { ...decision, reason },
    ...(callee !== undefined && { callee }),
    ...(into !== undefined && { into }),
    count: 0,
    used: [],
  };
  group.count++;
  if (used !== undefined) group.used.push(Number(used));
  groups.set(key, group);
};

/** A decision with its callee and compiled function placed in the bundle, when the log names them. */
interface Resolved {
  decision: Decision;
  callee?: string;
  into?: string;
}

const inlineLines = (where: At, resolved: Resolved[]): string[] => {
  const groups = new Map<string, InlineGroup>();
  for (const { decision, callee, into } of resolved) {
    const other =
      (callee !== undefined && where(callee).otherCase)
      || (into !== undefined && where(into).otherCase);
    if (!other) addGroup(groups, decision, callee, into);
  }
  const all = [...groups.values()].toSorted((left, right) => right.count - left.count);
  const compilers: Record<string, number> = {};
  for (const { decision } of resolved) tally(compilers, decision.compiler);
  return [
    `inline (traces; decisions ${counted(compilers) || "none"}): not inlined first`,
    ...all
      .filter((group) => !group.decision.inlined)
      .slice(0, 20)
      .map((group) => inlineText(where, group)),
    ...all
      .filter((group) => group.decision.inlined)
      .slice(0, 15)
      .map((group) => inlineText(where, group)),
  ];
};

/**
 * Where JSC's functions are: its printed source matched against the bundle's tokens. Functions with
 * the same source share name#hash (read4's and read4_after's loops): instance k is the k-th copy in
 * the bundle when the counts agree (cases run in source order, so their copies compile in it),
 * else every copy is listed.
 */
const jscPlaces = (where: At, fns: JscFn[], bundle: string): Map<JscFn, Where[]> => {
  const tokens = tokensOf(bundle);
  const copies = new Map<string, Where[]>();
  const instances = new Map<string, number>();
  for (const fn of fns) {
    instances.set(fn.id, Math.max(instances.get(fn.id) ?? 0, fn.instance));
    if (fn.source !== undefined && !copies.has(fn.id)) {
      const offsets = locateSource(fn.source, tokens);
      copies.set(
        fn.id,
        offsets.map((offset) => where(atOffset(bundle, offset))),
      );
    }
  }
  return new Map(
    fns.map((fn) => {
      const all = copies.get(fn.id) ?? [];
      return [fn, all.length === instances.get(fn.id) ? [all[fn.instance - 1]] : all];
    }),
  );
};

/** One Where standing for a JSC function's copies: in the case if any copy is. */
const jscWhere = (fn: JscFn, copies: Where[]): Where =>
  copies.length === 0
    ? { at: fn.id, text: fn.source?.split("\n")[0] ?? "", inCase: false, otherCase: false }
    : {
        ...copies[0],
        inCase: copies.some((copy) => copy.inCase),
        otherCase: copies.every((copy) => copy.otherCase),
      };

const jscText = (fn: JscFn, copies: Where[], named: (id: string) => string): string => {
  const where = jscWhere(fn, copies);
  const id = fn.instance > 1 || copies.length > 1 ? `${fn.id} #${fn.instance}` : fn.id;
  const text =
    copies.length === 0
      ? `${fn.id} \`${where.text}\``
      : `${[label(copies[0]), ...copies.slice(1).map((copy) => place(copy))].join(" = ")} [${id}]`;
  const inlines: Record<string, number> = {};
  for (const [key, count] of Object.entries(fn.inlines)) {
    const [tier, callee] = key.split(" ");
    tally(inlines, `${tier} ${named(callee)}`, count);
  }
  return [
    `  ${mark(where)}${text}: ${counted(fn.compiles)}`,
    ...(fn.graphs > 0
      ? [
          `        last of ${fn.graphs} graphs: ${counted(fn.nodes, 8) || "no access or call nodes"}`,
        ]
      : []),
    ...(Object.keys(fn.exits).length > 0 ? [`        OSR exits: ${counted(fn.exits, 5)}`] : []),
    ...(Object.keys(inlines).length > 0 ? [`        inlines: ${counted(inlines, 5)}`] : []),
  ].join("\n");
};

const jscLines = (located: Map<JscFn, Where[]>, fns: JscFn[]): string[] => {
  const named = (id: string): string => {
    const fn = fns.find((each) => each.id === id);
    const first = (fn && located.get(fn))?.at(0);
    return first === undefined ? id : `${place(first)} ${id}`;
  };
  const hot = fns.filter(
    (fn) =>
      Object.keys(fn.compiles).some((tier) => tier !== "Baseline")
      || Object.keys(fn.exits).length > 0
      || fn.graphs > 0,
  );
  return [
    `jsc (BUN_JSC_*: compiles per tier; the access and call nodes of each function's last DFG graph after parsing; OSR exits; inlined functions): ${hot.length} functions past Baseline`,
    ...byCase(
      hot,
      (fn) => jscWhere(fn, located.get(fn) ?? []),
      (fn) => sum(fn.compiles),
    )
      .slice(0, 25)
      .map((fn) => jscText(fn, located.get(fn) ?? [], named)),
  ];
};

const profileLines = (where: At, summary: ProfileSummary | undefined): string[] => {
  if (summary === undefined) return ["profile: no profile written"];
  const pct = (count: number): string =>
    `${((count / Math.max(1, summary.samples)) * 100).toFixed(1).padStart(5)}%`;
  const row = (entry: ProfileRow): string =>
    entry.at === undefined
      ? `${entry.name || "(anonymous)"}${entry.url ? ` ${tail(entry.url)}` : ""}`
      : label(where(entry.at));
  return [
    `profile (${summary.samples} samples over ${summary.ms.toFixed(0)} ms; self time):`,
    ...summary.rows.slice(0, 12).map((entry) => `  ${pct(entry.self)} ${row(entry)}`),
    `  the case's code is on the stack in ${pct(summary.inCase).trim()} of samples; their self time:`,
    ...summary.caseRows.slice(0, 8).map((entry) => `  ${pct(entry.self)} ${row(entry)}`),
  ];
};

const ratio = (part: number, whole: number, scale = 1): string =>
  whole > 0 ? ((part / whole) * scale).toFixed(2) : "-";

const perfLines = (csv: string): string[] => {
  const counts = parsePerf(csv);
  const value = (event: string): number => (event in counts ? counts[event].value : Number.NaN);
  const low = Math.min(...Object.values(counts).map((count) => count.pct));
  return [
    `perf stat (the whole host process; counters scheduled ≥ ${low.toFixed(0)}% of the run, scaled):`,
    `  ${Object.entries(counts)
      .map(([event, count]) => `${event} ${count.value.toLocaleString("en")}`)
      .join(", ")}`,
    `  IPC ${ratio(value("instructions"), value("cycles"))}, branch misses ${ratio(value("branch-misses"), value("branches"), 100)}%, per 1k instructions: cache misses ${ratio(value("cache-misses"), value("instructions"), 1000)}, L1d load misses ${ratio(value("L1-dcache-load-misses"), value("instructions"), 1000)}`,
  ];
};

/** --print-opt-code's blocks; `source_position` is the function's offset in its script. */
const optcodeLines = (
  where: At,
  {
    blocks,
    picked,
    bundle,
    fn,
  }: { blocks: OptCode[]; picked: OptCode[]; bundle: string; fn?: string },
): string[] => [
  `optcode (--print-opt-code): ${blocks.length} optimized code objects${blocks.length === 0 ? " (none printed: Chromium release builds have no disassembler)" : ""}${fn === undefined ? "" : `, ${picked.length} match --fn=${fn}`}`,
  ...picked
    .slice(0, 20)
    .map(
      (block) =>
        `  ${block.compiler} ${block.kind} ${block.size} B ${label(where(atOffset(bundle, block.position)))} [${block.name}]${Object.keys(block.calls).length > 0 ? `: calls ${counted(block.calls, 6)}` : ""}`,
    ),
];

// ── The command ──

/** The bundle as run builds it, and where its positions come from. */
interface Prepared {
  js: string;
  file: string;
  /** Bundles another entry the same way (maps), checked against run's build too. */
  build: (stem: string, source: string) => Promise<string>;
  group: string;
  check: EngineCheck;
  where: At;
  span?: { file: string; from: number; to: number };
  url: string;
  offset: number;
}

const prepare = async (options: DiagOptions, dir: string): Promise<Prepared | string> => {
  const { suite, column, caseName } = options;
  const group = Object.keys(suite.groups).find((name) => suite.groups[name].includes(caseName));
  if (group === undefined) return `No case ${caseName} in suite ${suite.name}`;
  const filter = new RegExp(options.cases, "u");
  if (!filter.test(caseName)) return `--cases=${options.cases} leaves out ${caseName}`;
  const loaded = await suite.load(options.variant);
  if (loaded.na.has(caseName)) return `${column} cannot run ${caseName}`;
  const check = await verify(options.engine);
  if (!check.pass) return `${options.engine}: ${check.problems.join("; ")}`;
  const mapsOf: Record<string, string[]> = {};
  const build = async (stem: string, source: string): Promise<string> => {
    const entry = `${dir}/${stem}.entry.js`;
    await Bun.write(entry, source);
    const input = { entry, root: options.root, define: { BENCH_SMOKE: "false" } };
    const plain = await secondPass(await bunBundle(input), options.minify);
    const bun = await bunBundleMapped(input);
    const second = await secondPassMapped(bun.code, options.minify);
    if (second.code !== plain)
      throw new Error(`${stem}: the source-mapped build differs from run's`);
    mapsOf[stem] = [...(second.map === undefined ? [] : [second.map]), bun.map];
    return plain;
  };
  const na = suite.groups[group].filter((name) => filter.test(name) && loaded.na.has(name));
  const js = await build(
    "case",
    entryOf(suite, options.prelude, options.variant, loaded, group, options.cases, na),
  );
  const file = `${dir}/case.mjs`;
  await Bun.write(file, js);
  const page = ENGINES[options.engine].family === "chromium";
  const spots = places({
    maps: mapsOf["case"],
    bases: [process.cwd(), dir],
    roots: [options.root, TREE],
    caseName,
    cases: suite.groups[group],
  });
  return {
    js,
    file,
    build,
    group,
    check,
    where: spots.where,
    ...(spots.span !== undefined && { span: spots.span }),
    url: page ? PAGE_URL : pathToFileURL(file).href,
    offset: page ? PAGE_HEAD.length : 0,
  };
};

interface PassInfo {
  seconds: number;
  flags: string[];
  env?: Record<string, string>;
  nsPerOp?: number;
  /** Host processes that crashed and were run again (RETRIES). */
  crashes?: number;
  error?: string;
}

interface Context {
  sourceTree: ReturnType<typeof git>;
  options: DiagOptions;
  prepared: Prepared;
  dir: string;
  /** records/<suite>/diag/<name> */
  out: string;
  info: Record<string, PassInfo>;
}

/** One pass in a fresh process or page; its outputs stay in <dir>/<pass>/. */
const runPass = async (
  { options, prepared, dir, info }: Context,
  pass: DiagnosticPass,
  flags: string[],
  env: Record<string, string> = {},
  bundle = prepared.js,
): Promise<Ran> => {
  const engine = ENGINES[options.engine];
  const passDir = `${dir}/${pass}`;
  mkdirSync(passDir);
  const resolved = flags.map((flag) => flag.replace("<dir>", passDir));
  const started = performance.now();
  const file = bundle === prepared.js ? prepared.file : `${passDir}/bundle.mjs`;
  if (bundle !== prepared.js) await Bun.write(file, bundle);
  let result: Ran;
  let crashes = 0;
  if (engine.family === "chromium") {
    result = await runPage(engine, resolved, bundle, options.timeoutS, pass === "profile");
  } else {
    const host =
      engine.family === "bun"
        ? [bins().bun, ...resolved, HOST_BUN, file]
        : [bins().node, "--expose-gc", ...engine.v8Flags, ...resolved, HOST_NODE, file];
    const perf = ["perf", "stat", "-x,", "-o", `${passDir}/perf.csv`];
    const argv = pass === "perf" ? [...perf, "-e", PERF_EVENTS.join(","), "--", ...host] : host;
    ({ result, crashes } = await spawnRetried(argv, env, options.timeoutS));
    const profile = pass === "profile" ? cpuProfile(passDir) : undefined;
    if (profile !== undefined) result.profile = profile;
  }
  if (options.keep) {
    await Bun.write(`${passDir}/stdout.txt`, result.stdout);
    await Bun.write(`${passDir}/stderr.txt`, result.stderr);
  }
  const ns = nsPerOp(result.rows, options.caseName);
  info[pass] = {
    seconds: Math.round((performance.now() - started) / 100) / 10,
    flags: resolved,
    ...(Object.keys(env).length > 0 && { env }),
    ...(ns !== undefined && { nsPerOp: ns }),
    ...(crashes > 0 && { crashes }),
    ...(result.error !== undefined && { error: result.error.slice(0, 500) }),
  };
  const error = result.error === undefined ? "" : `; error: ${result.error.slice(0, 300)}`;
  console.error(
    `${pass}: ${info[pass].seconds} s${ns === undefined ? "" : `, ${options.caseName} ${ns} ns/op`}${error}`,
  );
  return result;
};

type Run = (
  pass: DiagnosticPass,
  flags: string[],
  env?: Record<string, string>,
  bundle?: string,
) => Promise<Ran>;
interface Out {
  lines: string[][];
  json: Record<string, unknown>;
}

/** tier, deopt and ic from one log pass. */
const logPieces = async (
  { options, prepared, dir }: Context,
  run: Run,
  out: Out,
): Promise<void> => {
  const { where, url, offset } = prepared;
  const what = new Set(options.what);
  const top = ENGINES[options.engine].tier === "turbolev" ? "turbolev" : "turbofan";
  await run("log", [...LOG, "--log-deopt", ...(what.has("ic") ? ["--log-ic"] : [])]);
  const log = parseV8Log(v8Log(`${dir}/log`, url), url, offset);
  if (what.has("tier")) out.lines.push(tierLines(where, log, top));
  if (what.has("deopt")) out.lines.push(deoptLines(where, log, top));
  if (what.has("ic")) out.lines.push(icLines(where, log));
  out.json["functions"] = Object.values(log.fns).map((fn) => ({ ...fn, where: where(fn.at) }));
  out.json["deopts"] = log.deopts.map((deopt) => ({
    ...deopt,
    where: where(deopt.at),
    fnWhere: where(deopt.fn),
  }));
  out.json["ics"] = log.ics.map((site) => ({ ...site, where: where(site.at) }));
};

/**
 * Two passes: TurboFan's trace (and Chrome 158's Turbolev [TLV] lines, which come with it) apart
 * from Maglev's (with --trace-opt, which tells node's Maglev-format lines' compiles). Main-thread
 * prints cut into TurboFan's background lines: together, node klass track4's trace read 133
 * within-budget drops to 53 over the budget; TurboFan's alone, 2 to 35. Each pass's decisions are
 * placed with its own log (another process, other addresses).
 */
const inlinePieces = async (
  { options, prepared, dir }: Context,
  run: Run,
  out: Out,
): Promise<void> => {
  const { where, url, offset } = prepared;
  const engine = ENGINES[options.engine];
  const top: Compiler = engine.tier === "turbolev" ? "turbolev" : "turbofan";
  const resolved: Resolved[] = [];
  const passes: [DiagnosticPass, string[]][] = [
    // Chrome 158: the tree names the function each [TLV] compile inlined into
    [
      "inline",
      [
        "--trace-turbo-inlining",
        ...(engine.family === "chromium" ? ["--print-turbolev-inline-functions"] : []),
      ],
    ],
    ["inline-maglev", ["--trace-opt", "--trace-maglev-inlining"]],
  ];
  for (const [pass, flags] of passes) {
    // oxlint-disable-next-line no-await-in-loop -- passes run one at a time
    const traced = await run(pass, [...flags, ...LOG]);
    const resolve = resolver(parseV8Log(v8Log(`${dir}/${pass}`, url), url, offset));
    for (const decision of parseInlining(`${traced.stdout}\n${traced.stderr}`, top)) {
      const callee = resolve(decision.sfi, decision.name);
      const into = decision.into === undefined ? undefined : resolve(decision.into, "");
      resolved.push({
        decision,
        ...(callee !== undefined && { callee }),
        ...(into !== undefined && { into }),
      });
    }
  }
  out.lines.push(inlineLines(where, resolved));
  out.json["inline"] = resolved.map(({ decision, callee, into }) => ({
    ...decision,
    ...(callee !== undefined && { calleeWhere: where(callee) }),
    ...(into !== undefined && { intoWhere: where(into) }),
  }));
};

const optcodePieces = async (
  { options, prepared, out: file }: Context,
  run: Run,
  out: Out,
): Promise<void> => {
  const { where, js } = prepared;
  const printed = await run("optcode", ["--print-opt-code"]);
  const blocks = parseOptCode(stripAnsi(printed.stdout));
  const filter = options.fn === undefined ? undefined : new RegExp(options.fn, "u");
  const picked = blocks.filter((block) => {
    const at = where(atOffset(js, block.position));
    return filter?.test(`${block.name} ${label(at)}`) ?? true;
  });
  out.lines.push(
    optcodeLines(where, {
      blocks,
      picked,
      bundle: js,
      ...(options.fn !== undefined && { fn: options.fn }),
    }),
  );
  out.json["optcode"] = picked.map((block) => ({
    name: block.name,
    kind: block.kind,
    compiler: block.compiler,
    size: block.size,
    calls: block.calls,
    where: where(atOffset(js, block.position)),
  }));
  if (options.fn !== undefined)
    await Bun.write(`${file}.optcode.txt`, picked.map((block) => block.text).join("\n"));
};

const mapsPieces = async ({ options, prepared }: Context, run: Run, out: Out): Promise<void> => {
  const { suite } = options;
  if (suite.objects === undefined) {
    out.lines.push([`maps: suite ${suite.name} has no objects hook`]);
    return;
  }
  const loaded = await suite.load(options.variant);
  const source = `${suite.objects(options.variant, loaded)}\n${MAPS_CHECK}`;
  const bundle = await prepared.build("maps", withPrelude(suite, options.prelude, source));
  const { rows } = await run("maps", ["--allow-natives-syntax"], {}, bundle);
  out.lines.push([
    "maps (%HasFastProperties; %HaveSameMap with the label's first object; prototypes fast):",
    ...rows.map(
      ([name, count, checks]) =>
        `  ${name}: fast ${checks?.[0]}/${count}, one map ${checks?.[1]}/${count}, prototype fast ${checks?.[2]}/${count}`,
    ),
  ]);
  out.json["maps"] = rows.map(([name, count, checks]) => ({
    label: name,
    count,
    fast: checks?.[0],
    sameMap: checks?.[1],
    protoFast: checks?.[2],
  }));
};

const jscPieces = async ({ prepared }: Context, run: Run, out: Out): Promise<void> => {
  const reports = await run("jsc", [], JSC_ENV);
  // Bun 1.4.4 aborts when the graph dump runs with the reports: a pass of its own, merged by JSC's
  // name#hash (a hash of the function's source) and instance (the order functions first compile)
  const graphs = await run("jsc-graph", [], JSC_GRAPH_ENV);
  const fns = parseJsc(reports.stderr);
  for (const graph of parseJsc(graphs.stderr)) {
    const fn = fns.find(({ id, instance }) => id === graph.id && instance === graph.instance);
    if (fn === undefined) fns.push({ ...graph, compiles: {}, exits: {}, inlines: {} });
    else Object.assign(fn, { graphs: graph.graphs, nodes: graph.nodes });
  }
  const located = jscPlaces(prepared.where, fns, prepared.js);
  out.lines.push(jscLines(located, fns));
  out.json["jsc"] = fns.map((fn) => ({ ...fn, copies: located.get(fn) ?? [] }));
};

const profilePieces = async ({ options, prepared }: Context, run: Run, out: Out): Promise<void> => {
  const { where, url, offset } = prepared;
  const page = ENGINES[options.engine].family === "chromium";
  const result = await run("profile", page ? [] : ["--cpu-prof", "--cpu-prof-dir=<dir>"]);
  const summary =
    result.profile && profileSummary(result.profile, url, offset, (at) => where(at).inCase);
  out.lines.push(profileLines(where, summary));
  if (summary !== undefined) out.json["profile"] = summary;
};

const perfPieces = async ({ dir }: Context, run: Run, out: Out): Promise<void> => {
  await run("perf", []);
  const file = `${dir}/perf/perf.csv`;
  const csv = existsSync(file) ? readFileSync(file, "utf8") : "";
  out.lines.push(perfLines(csv));
  out.json["perf"] = parsePerf(csv);
};

const PIECES: Readonly<
  Record<Exclude<DiagnosticPass, "jsc-graph" | "inline-maglev">, typeof jscPieces>
> = {
  log: logPieces,
  inline: inlinePieces,
  optcode: optcodePieces,
  maps: mapsPieces,
  jsc: jscPieces,
  profile: profilePieces,
  perf: perfPieces,
};

const header = ({ options, prepared, info, sourceTree }: Context, problems: string[]): string[] => {
  const { suite, column, caseName } = options;
  const { js, span, group, check } = prepared;
  const prelude = options.prelude && suite.prelude !== undefined;
  const passes = Object.entries(info).map(
    ([pass, { seconds, nsPerOp: ns, crashes, error }]) =>
      `${pass} ${seconds} s${ns === undefined ? "" : ` (${caseName} ${ns} ns/op)`}${crashes === undefined ? "" : ` (the host crashed ${crashes}×: run again)`}${error === undefined ? "" : " ERROR"}`,
  );
  return [
    `diag ${suite.name} ${column} ${caseName} on ${options.engine} [${ENGINES[options.engine].role}]: ${check.version}`,
    `variant ${options.variant} from ${options.root} (${sourceTree.sha ?? "unknown commit"})`,
    `bundle ${column}/${group} (--cases=${options.cases}, prelude ${prelude ? "on" : "off"}, ${options.minify}): ${js.length} B, sha ${sha(js)}, the same as run's build`,
    span === undefined
      ? `case code: not found (no line names "${caseName}" in quotes): nothing marked "case"`
      : `case code ("case" below): ${span.file} lines ${span.from}–${span.to}; other cases' code left out`,
    `passes: ${passes.join(", ")}`,
    ...problems.map((problem) => `not available here: ${problem}`),
  ];
};

/** Runs the passes and writes records/<suite>/diag/<name>.{txt,json}; resolves to the exit code. */
export const diag = async (options: DiagOptions): Promise<number> => {
  const { suite } = options;
  const { family } = ENGINES[options.engine];
  if (family === "firefox" || family === "webkit") {
    console.error(diagUnsupported(family));
    return 2;
  }
  const { passes, problems } = passesFor(family, options.what);
  for (const problem of problems) console.error(`not available on ${options.engine}: ${problem}`);
  if (passes.length === 0) return 2;
  mkdirSync(SCRATCH, { recursive: true });
  const dir = mkdtempSync(`${SCRATCH}/diag-`);
  const out = `${RECORDS}/${suite.name}/diag/${options.name}`;
  mkdirSync(dirname(out), { recursive: true });
  try {
    const prepared = await prepare(options, dir);
    if (typeof prepared === "string") {
      console.error(prepared);
      return 1;
    }
    const context: Context = {
      options,
      prepared,
      dir,
      out,
      info: {},
      sourceTree: git(options.root),
    };
    const run: Run = (pass, flags, env, bundle) => runPass(context, pass, flags, env, bundle);
    const result: Out = { lines: [], json: {} };
    // jsc-graph and inline-maglev run inside their pieces
    const pieces = passes.filter((pass): pass is keyof typeof PIECES =>
      Object.hasOwn(PIECES, pass),
    );
    for (const pass of pieces) {
      // oxlint-disable-next-line no-await-in-loop -- passes run one at a time
      await PIECES[pass](context, run, result);
    }
    const text = [header(context, problems), ...result.lines]
      .map((lines) => lines.join("\n"))
      .join("\n\n");
    const { js, span, group, check } = prepared;
    await Bun.write(`${out}.txt`, `${text}\n`);
    await Bun.write(
      `${out}.json`,
      JSON.stringify({
        schema: 1,
        suite: suite.name,
        column: options.column,
        variant: options.variant,
        root: context.sourceTree,
        case: options.caseName,
        engine: options.engine,
        version: check.version,
        what: options.what,
        bundle: {
          group,
          cases: options.cases,
          prelude: options.prelude && suite.prelude !== undefined,
          minify: options.minify,
          bytes: js.length,
          sha: sha(js),
        },
        span,
        passes: context.info,
        date: new Date().toISOString(),
        ...result.json,
      }),
    );
    console.log(`${text}\n\n-> ${out}.{txt,json}`);
    return Object.values(context.info).some(({ error }) => error !== undefined) ? 1 : 0;
  } finally {
    if (options.keep) {
      // Beside the run's bundles, not the records: config.ts SCRATCH (bench's tsc skips dot-directories)
      const raw = `${SCRATCH}/${options.name}.raw`;
      renameSync(dir, raw);
      console.log(`raw outputs (bundles, logs, traces, stdout/stderr per pass): ${raw}`);
    } else rmSync(dir, { recursive: true, force: true });
  }
};
