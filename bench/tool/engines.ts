// Engines: one registry entry each, data only, and what each engine's checks must show. Every
// V8 engine names its top tier explicitly. Before timing, checks.ts passes every engine through the
// version gate (a check suite cached per engine, version, and flag set); a page engine then gets its
// timed browser, gated again: a Chromium engine's renderers' flag dumps are counted for the whole run,
// and its timed browser runs the Smi-safe gate (at the engine's limit, or within TIMED_GATE_RATIO of
// the version gate's reading, at most TIMED_GATE_MAX_MS); a Firefox or WebKit engine's
// (hosts/browsers.ts) runs its gate page (isolation, timers, the gate, the sink loop, GC, heap,
// scheduling). A failed check drops that engine, not the run. bun and node always start through
// the bench-bun / bench-node symlinks (lock.ts `bins`).

import type { Browser, Page } from "@playwright/test";
import { GATE_MS, GATE_RERUNS, TIMED_GATE_MAX_MS, TIMED_GATE_RATIO, TOOL } from "./config.ts";
import {
  type BrowserName,
  gatePage,
  launchBrowserEngine,
  type Launched,
  openServed,
  type PageFacts,
  pageHead,
  type Selection,
} from "./hosts/browsers.ts";
import { type Chrome, evaluateIn, launchChrome, launchText, open } from "./hosts/chromium.ts";
import { TIER_JS } from "./hosts/tier.ts";
import { bins, type TaskSched, treeSched } from "./lock.ts";

export type Family = "bun" | "node" | "chromium" | "firefox" | "webkit";
/** The top tier a V8 engine reaches: tier caps and the compiler trace check it. */
export type TopTier = "turbofan" | "turbolev" | "maglev" | "sparkplug";

/** Families whose bundles run in a browser page (a timed browser per run), not a host process. */
export const pageFamily = (family: Family): boolean =>
  family === "chromium" || family === "firefox" || family === "webkit";
/** Firefox and WebKit: served pages on a selected path (hosts/browsers.ts), no V8 flags. */
export const browserName = (family: Family): BrowserName | undefined =>
  family === "firefox" || family === "webkit" ? family : undefined;

export interface Engine {
  family: Family;
  label: string;
  /** Judged engines decide; the others are information. */
  role: "judged" | "information";
  /** node: flags before the host script; chromium: --js-flags after --expose-gc. */
  v8Flags: readonly string[];
  /** chromium: keep the field-trial testing config (Turbolev + poly 10 + GC studies). */
  fieldTrials?: boolean;
  /** V8 engines: the top tier and the polymorphic map count every flag dump must show. */
  tier?: TopTier;
  poly?: number;
  /** The Smi-safe gate's limit, ms (default GATE_MS); Infinity = recorded only. */
  gateMs?: number;
  /**
   * Firefox and WebKit: the per-engine size slot the page sets as `benchEngine` (hosts/common.ts
   * `n`). Borrowed, so no bundle differs between engines.
   */
  sizes?: "bun" | "node" | "chromium";
  /** Firefox: its user prefs (launchServer firefoxUserPrefs). */
  prefs?: Readonly<Record<string, boolean | number | string>>;
  /** Firefox and WebKit: the largest performance.now() step the isolated gate page may show, µs. */
  quantumUs?: number;
  /** WebKit: SINK_JS's limit, ms (FTL ~6.3; with FTL off ~31). */
  sinkMs?: number;
  /** false: no heap reading (WebKit's pages); the suite's heapGroups run as n/a rows. */
  heap?: boolean;
}

export const ENGINES: Readonly<Record<string, Engine>> = {
  bun: { family: "bun", label: "bun (JSC)", role: "judged", v8Flags: [] },
  node: {
    family: "node",
    label: "node (V8 TurboFan)",
    role: "judged",
    v8Flags: [],
    tier: "turbofan",
    poly: 4,
  },
  "node-turbolev": {
    family: "node",
    label: "node --turbolev (V8 14.6 Turbolev)",
    role: "information",
    v8Flags: ["--turbolev"],
    tier: "turbolev",
    poly: 4,
  },
  chrome: {
    family: "chromium",
    label: "chrome (TurboFan: field trials off + --no-turbolev, like ~98% of stable Chrome)",
    role: "judged",
    v8Flags: ["--no-turbolev"],
    tier: "turbofan",
    poly: 4,
  },
  // Many real apps' code never gets past Maglev (js-framework-benchmark): judged with chrome
  "chrome-maglev": {
    family: "chromium",
    label: "chrome-maglev (Maglev top tier: field trials off + --no-turbolev --max-opt=2)",
    role: "judged",
    v8Flags: ["--no-turbolev", "--max-opt=2"],
    tier: "maglev",
    poly: 4,
    // Maglev runs the Smi-safe gate in ~7 ms, Sparkplug ~66 (TF tier ~4.3): 20 ms tells them apart
    gateMs: 20,
  },
  "chrome-turbolev": {
    family: "chromium",
    label: "chrome-turbolev (Turbolev: field trials off + --turbolev, the pre-stable arm)",
    role: "information",
    v8Flags: ["--turbolev"],
    tier: "turbolev",
    poly: 4,
  },
  "chrome-sparkplug": {
    family: "chromium",
    label: "chrome-sparkplug (Sparkplug top tier: field trials off + --no-turbolev --max-opt=1)",
    role: "information",
    v8Flags: ["--no-turbolev", "--max-opt=1"],
    tier: "sparkplug",
    poly: 4,
    gateMs: Infinity,
  },
  "chrome-fieldtrial": {
    family: "chromium",
    label:
      "chrome-fieldtrial (field-trial testing config: Turbolev + poly 10; old `chromium` records)",
    role: "information",
    v8Flags: [],
    fieldTrials: true,
    tier: "turbolev",
    poly: 10,
  },
  // Not Safari and not a stock Firefox: Playwright's own builds at the client's pinned revisions
  firefox: {
    family: "firefox",
    label: "firefox (SpiderMonkey: Playwright's Firefox, unclamped timers, TestUtils GC)",
    role: "information",
    v8Flags: [],
    sizes: "bun",
    prefs: {
      "dom.testing.testutils.enabled": true,
      "privacy.reduceTimerPrecision": false,
      "privacy.reduceTimerPrecision.unconditional": false,
      "dom.enable_memory_stats": true,
    },
    quantumUs: 1,
  },
  webkit: {
    family: "webkit",
    label: "webkit (JSC in WPE: Playwright's WebKit, 20 µs timers, no forced GC)",
    role: "information",
    v8Flags: [],
    sizes: "bun",
    quantumUs: 20,
    sinkMs: 12,
    heap: false,
  },
};

/** Other names of an engine; records store the canonical one. */
export const ALIASES: Readonly<Record<string, string>> = {
  "chrome-turbofan": "chrome",
  "node-turbofan": "node",
};
export const canonical = (name: string): string => ALIASES[name] ?? name;

/** The engines a run uses when neither the suite nor --engines says otherwise. */
export const DEFAULT_ENGINES = ["bun", "node", "chrome", "chrome-maglev"];

export const HOST_BUN = `${TOOL}/hosts/bun-host.ts`;
export const HOST_NODE = `${TOOL}/hosts/node-host.mjs`;

/** The command that runs `bundle` in a process engine. */
export const hostArgv = (name: string, bundle: string): string[] => {
  const engine = ENGINES[name];
  if (engine.family === "bun") return [bins().bun, HOST_BUN, bundle];
  if (engine.family === "node")
    return [bins().node, "--expose-gc", ...engine.v8Flags, HOST_NODE, bundle];
  throw new Error(`${name}: a page engine, no host process`);
};

/** tier.js's result. */
export interface TierProbeResult {
  quantumUs?: number;
  loopMs: number;
  callsMs: number;
  /** The call-tiered overflowing `| 0` loop (best of 5): a compiler witness, never a gate. */
  wrapMs?: number;
  efficiency?: boolean;
  dfg?: number;
  /** Old records: the gate function's status (not a tier check: tiered without yields). */
  status?: number;
}

/** caps.js's result: the tier `stage1Work` reached by calls (V8 natives launch). */
export interface CapsProbeResult {
  status?: number;
  active?: string;
}

/** Compiler trace lines about the witness `stage1Leaf` / `stage1Work` (the trace launch). */
export interface TierTraceCounts {
  turbofan: number;
  turbolev: number;
  maglev: number;
}

/** What the check suite gathered, before any verdict. */
export interface EngineCheckData {
  /** TIER_LINE flag-dump lines and how often (bun: none). */
  flags: Record<string, number>;
  /** Flags the engine reported unknown, the probe included when reported (V8 engines). */
  unknown?: string[];
  tier: TierProbeResult;
  caps?: CapsProbeResult;
  trace?: TierTraceCounts;
  /** Chromium engines with --no-turbolev: the TIER_LINE dump of one launch without it. */
  unflagged?: Record<string, number>;
  /** Firefox and WebKit: the gate page's facts. */
  page?: PageFacts;
}

/** The version gate's result (checks.ts), cached when it passes; no raw data when the suite threw. */
export interface VersionCheck extends Partial<EngineCheckData> {
  engine: string;
  version: string;
  /** Hash of the engine, the full version, the executable and the check code (the cache key). */
  hash: string;
  date: string;
  /** The launches the suite made. */
  launches: string[];
  pass: boolean;
  problems: string[];
  notes: string[];
  /** Set when read: the cache file, and whether it was read (true) or the suite ran now (false). */
  file?: string;
  cached?: boolean;
}

export interface EngineCheck {
  label: string;
  role: Engine["role"];
  version: string;
  /** How the timed processes or browser start (exact argv prefix or switches). */
  launch: string;
  /** The version gate. Old records: absent. */
  suite?: VersionCheck;
  /** Tier flag lines seen and how often (chromium: the timed renderers', every round). */
  flags: Record<string, number>;
  /** Old records: the per-run natives launch's tier check. */
  tier?: TierProbeResult;
  /** chromium: the timed browser's Smi-safe gate (no natives); Firefox and WebKit: its gate page's. */
  gate?: TierProbeResult;
  /** Firefox and WebKit: where the engine runs (hosts/browsers.ts selectPath). */
  browser?: Selection;
  /** Firefox and WebKit: the timed browser's gate page. */
  timed?: PageFacts;
  pass: boolean;
  problems: string[];
  /** What the checks saw that does not fail the engine. */
  notes: string[];
}

/** The unknown flag the suite passes last, to prove the engine reports unknown flags at all. */
export const PROBE_FLAG = "--stage1-bench-unknown-flag";

/** Pages: Playwright parenthesises a string that starts with `function`, so it starts with `0;`. */
export const PAGE_TIER = `0;${TIER_JS};tier()`;

/** Turbolev runs the overflowing `| 0` loop ~2 ms, Chrome 158's TurboFan ~36. */
const WRAP_TURBOLEV_MS = 10;

const on = (name: string, value: boolean): string => `--${value ? "" : "no-"}${name}`;
const nameOf = (line: string): string => line.replace(/^--(?:no-)?/u, "").split("=")[0];

/**
 * The flag-dump lines a V8 engine must show: --expose-gc, its own flags, and its tier's and poly's
 * values (V8 15.8: --max-opt=2 implies --no-turbofan, =1 also --no-maglev).
 */
export const wantedFlags = ({ tier, v8Flags, poly = 4 }: Engine): string[] =>
  tier === undefined
    ? []
    : [
        ...new Set([
          "--expose-gc",
          ...v8Flags,
          on("turbolev", tier === "turbolev"),
          on("turbofan", tier === "turbofan" || tier === "turbolev"),
          on("maglev", tier !== "sparkplug"),
          `--max-valid-polymorphic-map-count=${poly}`,
        ]),
      ];

/** Flag-dump lines a field-trial engine tolerates: feature-free renderers dump V8's defaults. */
const FEATURE_FREE = new Set(["--no-turbolev", "--max-valid-polymorphic-map-count=4"]);

/** What the flag dumps say against the engine's wanted lines. */
export const flagProblems = (engine: Engine, flags: Record<string, number>): string[] => {
  const problems: string[] = [];
  for (const want of wantedFlags(engine)) {
    const same = Object.keys(flags).filter((line) => nameOf(line) === nameOf(want));
    if (!same.includes(want)) problems.push(`no flag dump shows ${want}`);
    for (const line of same) {
      // With field trials, some renderers (about one per page) ignore feature-driven V8 flags
      // (--disallow-v8-feature-flag-overrides) and dump the defaults: the engine then needs its own
      // values in some dump (flagNotes counts the rest)
      const featureFree = (engine.fieldTrials ?? false) && FEATURE_FREE.has(line);
      if (line !== want && !featureFree)
        problems.push(`${flags[line]} dump(s) show ${line}, expected ${want}`);
    }
  }
  return problems;
};

/** Field-trial engines: how many dumps were feature-free (not a failure; see flagProblems). */
export const flagNotes = (engine: Engine, flags: Record<string, number>): string[] =>
  (engine.fieldTrials ?? false)
    ? [...FEATURE_FREE]
        .filter((line) => line in flags)
        .map((line) => `${flags[line]} feature-free renderer dump(s) show ${line}`)
    : [];

/** Unknown flags: only the probe may be reported, and it must be (else nothing proves the rest). */
export const unknownProblems = (unknown: readonly string[]): string[] => {
  const others = [...new Set(unknown.filter((flag) => flag !== PROBE_FLAG))];
  return [
    ...(unknown.includes(PROBE_FLAG)
      ? []
      : [`the unknown probe ${PROBE_FLAG} was not reported: flag availability unproven`]),
    ...(others.length > 0 ? [`unknown flag(s): ${others.join(" ")}`] : []),
  ];
};

/** The tier `%ActiveTierIs*` names for each top tier (Turbolev code is Turbofan code). */
const ACTIVE: Readonly<Record<TopTier, string>> = {
  turbofan: "turbofan",
  turbolev: "turbofan",
  maglev: "maglev",
  sparkplug: "sparkplug",
};

/** The tier cap: the call-tiered witness must run exactly the engine's top tier. */
export const capsProblems = (tier: TopTier, caps?: CapsProbeResult): string[] =>
  caps?.active === ACTIVE[tier]
    ? []
    : [
        `tier cap: stage1Work runs ${caps?.active ?? "an unknown tier (no %ActiveTierIs* natives)"} after 200k calls (status ${caps?.status ?? "-"}), expected ${ACTIVE[tier]}`,
      ];

/** The compiler proof: TurboFan's inlining trace only under TurboFan, Turbolev's only under it. */
export const traceProblems = (tier: TopTier, trace?: TierTraceCounts): string[] => {
  if (trace === undefined) return ["no compiler trace"];
  const problems: string[] = [];
  for (const compiler of ["turbofan", "turbolev"] as const) {
    const want = tier === compiler;
    if (trace[compiler] > 0 !== want)
      problems.push(
        `compiler trace: ${trace[compiler]} ${compiler} inlining line(s) on stage1Work, expected ${want ? "some" : "none"}`,
      );
  }
  return problems;
};

/**
 * The Smi-safe gate against the engine's limit (recorded only when the limit is Infinity), or,
 * given the version gate's reading on this host (`checked`: a Chromium timed browser), against
 * TIMED_GATE_RATIO times that reading, at most TIMED_GATE_MAX_MS, where this is higher.
 */
export const gateProblems = (
  engine: Engine,
  tier: TierProbeResult,
  checked?: TierProbeResult,
): string[] => {
  const limit = engine.gateMs ?? GATE_MS;
  const reading = checked === undefined ? 0 : Math.max(checked.loopMs, checked.callsMs);
  const ratio = Math.round(TIMED_GATE_RATIO * reading * 100) / 100;
  const scaled = Math.min(ratio, TIMED_GATE_MAX_MS);
  if (Math.max(tier.loopMs, tier.callsMs) <= Math.max(limit, scaled)) return [];
  const bound =
    scaled > limit
      ? `${scaled} (${TIMED_GATE_RATIO}× the version gate's ${reading}${ratio > scaled ? ", capped" : ""})`
      : limit;
  return [`gate loop ${tier.loopMs} / calls ${tier.callsMs} ms > ${bound}`];
};

/** A Chromium timed browser's verdict: the checked build, and its gate against the version gate's. */
export const timedProblems = (
  engine: Engine,
  check: EngineCheck,
  gate: TierProbeResult,
  version: string,
): string[] => [
  ...gateProblems(engine, gate, check.suite?.tier),
  ...(check.version.includes(version) ? [] : [`version ${version}, gate checked ${check.version}`]),
];

/**
 * The `| 0` witness, read for Chromium's optimizing engines only (V8 15.8's TurboFan is slow
 * there).
 */
export const tierNotes = (engine: Engine, tier: TierProbeResult | undefined): string[] => {
  if (
    tier?.wrapMs === undefined
    || engine.family !== "chromium"
    || (engine.tier !== "turbofan" && engine.tier !== "turbolev")
  )
    return [];
  const looks = tier.wrapMs < WRAP_TURBOLEV_MS ? "turbolev" : "turbofan";
  return [
    `| 0 loop ${tier.wrapMs} ms: looks like ${looks}${looks === engine.tier ? "" : ` (expected ${engine.tier})`}`,
  ];
};

/** The note every WebKit check line carries (its page's gc() is a no-op). */
export const NO_GC_NOTE = "no forced GC between samples: samples include setup garbage";

/**
 * The notes every check of `engine` carries, whatever its gate showed or whether it ran: WebKit's
 * NO_GC_NOTE.
 */
export const engineNotes = (engine: Engine): string[] =>
  engine.family === "webkit" ? [NO_GC_NOTE] : [];

/** Firefox's gate gc() calls: majorGCCount rose by 2, the WeakRef cleared, no call missed. */
const gcProblems = (gc: PageFacts["gc"]): string[] => {
  if (gc === undefined) return ["gc: no majorGCCount reading over two gc() calls, expected 2"];
  return [
    ...(gc.majors < 2
      ? [`gc: majorGCCount rose ${gc.majors} over two gc() calls, expected 2`]
      : []),
    ...(gc.cleared ? [] : ["gc: a WeakRef's target survived gc()"]),
    ...(gc.missed > 0 ? [`gc: ${gc.missed} call(s) missed`] : []),
  ];
};

/** A Firefox or WebKit engine's threads read while a page ran: none (its processes not found). */
export const NO_THREADS = "no thread of the arm's processes read";

/**
 * A Firefox or WebKit gate page's verdict: the version the client pins, cross-origin isolation, the
 * timer step, the Smi-safe gate, WebKit's sink loop, Firefox's GC (two gc() calls raise
 * majorGCCount by 2 and clear a WeakRef from an earlier task), the heap reading, and the engine's
 * threads (lock.ts taskSched: SCHED_IDLE or a positive nice fails it, and so does reading none,
 * which would pass every scheduling check on nothing).
 */
export const pageProblems = (engine: Engine, page: PageFacts): string[] => {
  const problems: string[] = [];
  if (page.version !== page.target)
    problems.push(`version ${page.version}, the client's Playwright pins ${page.target}`);
  if (!page.isolated) problems.push("the page is not cross-origin isolated");
  const quantum = engine.quantumUs ?? 1;
  if (!(page.quantumUs <= quantum)) problems.push(`timer step ${page.quantumUs} µs > ${quantum}`);
  problems.push(...gateProblems(engine, page.tier));
  if (engine.sinkMs !== undefined && !(page.sinkMs <= engine.sinkMs))
    problems.push(`sink loop ${page.sinkMs} ms > ${engine.sinkMs} (no FTL?)`);
  if (engine.family === "firefox") problems.push(...gcProblems(page.gc));
  if ((engine.heap ?? true) && !page.heap) problems.push("benchHeap() read no number");
  if (page.sched.summary === "") problems.push(NO_THREADS);
  if (page.sched.bad.length > 0)
    problems.push(`threads SCHED_IDLE or at nice > 0: ${page.sched.bad.join(", ")}`);
  return problems;
};

/** What a Firefox or WebKit gate page saw that does not fail the engine. */
export const pageNotes = (engine: Engine, page: PageFacts): string[] => [
  ...(page.heap && engine.family === "firefox"
    ? ["heap: gcBytes + mallocBytes, a rough heap reading"]
    : []),
  ...(page.messageInGc
    ? ["a MessageChannel message posted before gc() was delivered inside it"]
    : []),
  ...(page.sched.notes.length > 0 ? [`threads: ${page.sched.notes.join(", ")}`] : []),
];

/**
 * Chromium engines with --no-turbolev: which compiler the same Chrome runs without the flag (one
 * launch's renderer dumps), recorded, never judged: the engine stays TurboFan's.
 */
export const unflaggedNote = (flags: Record<string, number>): string => {
  const turbolev = "--turbolev" in flags;
  if (turbolev === "--no-turbolev" in flags)
    return `unflagged default: unclear (${turbolev ? "both" : "neither"} turbolev lines)`;
  return `unflagged default: ${turbolev ? "turbolev" : "turbofan"}`;
};

/** The check suite's verdict on what it gathered. */
export const judge = (
  engine: Engine,
  raw: EngineCheckData,
): { problems: string[]; notes: string[] } => {
  const { tier, page } = raw;
  const problems = page === undefined ? gateProblems(engine, tier) : pageProblems(engine, page);
  if (engine.family === "bun" && !(tier.dfg !== undefined && tier.dfg > 0))
    problems.push(`no DFG/FTL compile of the gate function (dfg ${tier.dfg})`);
  if (engine.tier !== undefined) {
    problems.push(
      ...flagProblems(engine, raw.flags),
      ...unknownProblems(raw.unknown ?? []),
      ...capsProblems(engine.tier, raw.caps),
      ...traceProblems(engine.tier, raw.trace),
    );
    // V8 defers TurboFan ×3 in efficiency mode; unknown = no natives
    if (tier.efficiency ?? true) problems.push(`efficiency mode ${tier.efficiency ?? "unknown"}`);
  }
  return {
    problems,
    notes: [
      ...tierNotes(engine, tier),
      ...flagNotes(engine, raw.flags),
      ...(raw.unflagged === undefined ? [] : [unflaggedNote(raw.unflagged)]),
      ...(page === undefined ? [] : pageNotes(engine, page)),
      ...(Number.isFinite(engine.gateMs ?? GATE_MS)
        ? []
        : [`gate ${tier.loopMs}/${tier.callsMs} ms: recorded only`]),
    ],
  };
};

/**
 * The check suite's verdict, the suite run again (`run`) up to GATE_RERUNS times while it fails on
 * the gate's time alone (every other check passed). Each earlier reading stays as a note.
 */
export const judgeRuns = async <T extends EngineCheckData>(
  engine: Engine,
  run: () => Promise<T> | T,
): Promise<{ raw: T; problems: string[]; notes: string[] }> => {
  const earlier: string[] = [];
  for (;;) {
    // oxlint-disable-next-line no-await-in-loop -- one suite at a time, after the last one failed
    const raw = await run();
    const { problems, notes } = judge(engine, raw);
    const gate = gateProblems(engine, raw.tier);
    if (
      earlier.length === GATE_RERUNS
      || gate.length === 0
      || problems.some((text) => !gate.includes(text))
    )
      return { raw, problems, notes: [...earlier, ...notes] };
    earlier.push(`suite re-run after ${gate[0]} (| 0: ${raw.tier.wrapMs ?? "-"})`);
  }
};

/** A page engine's timed browser for the whole run. */
export interface TimedBrowser {
  browser: Browser;
  /** A fresh page running `js` (a bundle) after the family's page head. */
  open: (js: string) => Promise<Page>;
  close: () => Promise<void>;
  /** Chromium: each tier line its renderers dumped so far. */
  flagCounts?: () => Record<string, number>;
  /** Firefox and WebKit: the engine's threads now. */
  sched?: () => TaskSched;
  /**
   * The engine's process roots: its browser's pid, or its container server's (lock.ts schedOf gives
   * their trees to the engine: a container's processes are no descendant of the run).
   */
  roots: number[];
  /** Settles when the browser is gone (exited or disconnected): run.ts drops the engine. */
  closed: Promise<true>;
}

const fail = (check: EngineCheck, problems: string[]): void => {
  check.problems.push(...problems.map((text) => `timed browser: ${text}`));
  check.pass = false;
};

/** Chromium: the Smi-safe tier.js times (no natives), the gate's version (`timedProblems`). */
const launchTimedChrome = async (
  engine: Engine,
  check: EngineCheck,
): Promise<TimedBrowser | undefined> => {
  let chrome: Chrome;
  try {
    chrome = await launchChrome({
      fieldTrials: engine.fieldTrials ?? false,
      jsFlags: engine.v8Flags,
    });
  } catch (error) {
    fail(check, [`start: ${launchText(error)}`]);
    return undefined;
  }
  check.launch = chrome.args.join(" ");
  const gate = await evaluateIn<TierProbeResult>(chrome.browser, PAGE_TIER);
  check.gate = gate;
  check.notes.push(...tierNotes(engine, gate).map((text) => `timed browser: ${text}`));
  const problems = timedProblems(engine, check, gate, chrome.browser.version());
  if (problems.length > 0) {
    await chrome.close();
    fail(check, problems);
    return undefined;
  }
  return {
    browser: chrome.browser,
    open: (js) => open(chrome.browser, js),
    close: chrome.close,
    flagCounts: chrome.flagCounts,
    roots: chrome.pid === undefined ? [] : [chrome.pid],
    closed: chrome.closed,
  };
};

/** Firefox and WebKit: the version gate's path, its gate page judged again (pageProblems). */
const launchTimedServed = async (
  name: BrowserName,
  engine: Engine,
  check: EngineCheck,
): Promise<TimedBrowser | undefined> => {
  const selection = check.browser;
  if (selection?.path === undefined) {
    fail(check, ["no path selected"]);
    return undefined;
  }
  let launched: Launched;
  try {
    launched = await launchBrowserEngine(name, selection, engine.prefs);
  } catch (error) {
    fail(check, [`start: ${String(error).split("\n")[0]}`]);
    return undefined;
  }
  check.launch = launched.launch;
  const sizes = engine.sizes ?? "bun";
  let page: PageFacts;
  try {
    page = await gatePage(launched, name, sizes, selection);
  } catch (error) {
    await launched.close();
    fail(check, [String(error).split("\n")[0]]);
    return undefined;
  }
  check.timed = page;
  check.gate = page.tier;
  if (page.sched.notes.length > 0)
    check.notes.push(`timed browser: threads: ${page.sched.notes.join(", ")}`);
  const problems = pageProblems(engine, page);
  if (problems.length > 0) {
    await launched.close();
    fail(check, problems);
    return undefined;
  }
  const head = pageHead(name, sizes);
  return {
    browser: launched.browser,
    open: (js) => openServed(launched.browser, head, js),
    close: launched.close,
    sched: () => treeSched(launched.roots),
    roots: launched.roots,
    closed: launched.closed,
  };
};

/** A page engine's timed browser, gated; undefined (and the check failed) when it fails. */
export const launchTimed = (
  name: string,
  check: EngineCheck,
): Promise<TimedBrowser | undefined> => {
  const engine = ENGINES[name];
  const browser = browserName(engine.family);
  return browser === undefined
    ? launchTimedChrome(engine, check)
    : launchTimedServed(browser, engine, check);
};

/**
 * Re-checks a Chromium timed browser's renderers' flag dumps (every page so far) against the
 * engine.
 */
export const recheckFlags = (name: string, timed: TimedBrowser, check: EngineCheck): void => {
  if (timed.flagCounts === undefined) return;
  const counts = timed.flagCounts();
  check.flags = counts;
  const prefix = "timed renderers: ";
  const problems = flagProblems(ENGINES[name], counts).map((text) => prefix + text);
  check.problems = [...check.problems.filter((text) => !text.startsWith(prefix)), ...problems];
  check.notes = [
    ...check.notes.filter((text) => !text.startsWith(prefix)),
    ...flagNotes(ENGINES[name], counts).map((text) => prefix + text),
  ];
  if (problems.length > 0) check.pass = false;
};
