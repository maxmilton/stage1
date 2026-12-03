// The engines and the version gate's verdicts (engines.ts, checks.ts), on recorded engine
// output: nothing launches. Run under the lock: bun test counts as benchmark-like load.
//   cd bench && flock ~/.cache/stage1-bench.lock bun test tool

import { describe, expect, test } from "bun:test";
import { cacheFile, hashOf, traceOf, unknownIn } from "./checks.ts";
import { CHECKS, GATE_MS } from "./config.ts";
import {
  canonical,
  capsProblems,
  type CheckData,
  DEFAULT_ENGINES,
  type Engine,
  type EngineCheck,
  engineNotes,
  ENGINES,
  flagProblems,
  gateProblems,
  judge,
  judgeRuns,
  NO_GC_NOTE,
  NO_THREADS,
  pageProblems,
  PROBE_FLAG,
  type TierProbe,
  timedProblems,
  traceProblems,
  unflaggedNote,
  unknownProblems,
  wantedFlags,
} from "./engines.ts";
import type { PageFacts } from "./hosts/browsers.ts";
import { taskSched } from "./lock.ts";

/** Chrome 158's three renderer dumps for chrome-maglev (a smoke run), TIER_LINE lines only. */
const MAGLEV_DUMPS = {
  "--maglev": 3,
  "--max-opt=2": 3,
  "--sparkplug": 3,
  "--concurrent-recompilation": 3,
  "--no-turbofan": 3,
  "--no-turbolev": 3,
  "--expose-gc": 3,
  "--max-valid-polymorphic-map-count=4": 3,
  "--print-flag-values": 3,
};

describe("engines", () => {
  test("resolve chrome-turbofan to chrome", () => {
    expect.assertions(1);
    expect(canonical("chrome-turbofan")).toBe("chrome");
  });
  test("resolve node-turbofan to node", () => {
    expect.assertions(1);
    expect(canonical("node-turbofan")).toBe("node");
  });
  test("judge bun, node, chrome, and chrome-maglev only", () => {
    expect.assertions(1);
    const judged = Object.keys(ENGINES).filter((name) => ENGINES[name].role === "judged");
    expect(judged).toEqual(["bun", "node", "chrome", "chrome-maglev"]);
  });
  test("default to bun, node, chrome, and chrome-maglev", () => {
    expect.assertions(1);
    expect(DEFAULT_ENGINES).toEqual(["bun", "node", "chrome", "chrome-maglev"]);
  });
  test("run firefox and webkit as information engines", () => {
    expect.assertions(1);
    expect([ENGINES["firefox"].role, ENGINES["webkit"].role]).toEqual([
      "information",
      "information",
    ]);
  });
  test("size firefox and webkit by bun's slot, so no bundle differs", () => {
    expect.assertions(1);
    expect([ENGINES["firefox"].sizes, ENGINES["webkit"].sizes]).toEqual(["bun", "bun"]);
  });
});

/** Host Firefox 1572's recorded gate facts (Playwright 1.65.1, its prefs, a served isolated page). */
const FIREFOX: PageFacts = {
  path: "host",
  version: "159.0",
  target: "159.0",
  ua: "Mozilla/5.0 (X11; Linux x86_64; rv:159.0) Gecko/20100101 Firefox/159.0",
  isolated: true,
  quantumUs: 0.03,
  tier: { loopMs: 4.3, callsMs: 6.45, wrapMs: 6.45 },
  sinkMs: 6.4,
  gcHow: "testutils+xhr",
  gc: { majors: 2, cleared: true, ms: 3.5, missed: 0 },
  messageInGc: true,
  heapHow: "gcBytes + mallocBytes",
  heap: true,
  sched: taskSched([
    ...Array.from({ length: 88 }, () => ({ comm: "firefox", nice: -4, policy: 0 })),
    { comm: "AudioIP~allback", nice: -4, policy: 2 },
  ]),
};
/** Container WebKit 2388's recorded gate facts (the v1.65.1-resolute image). */
const WEBKIT: PageFacts = {
  path: "container",
  version: "27.2",
  target: "27.2",
  ua: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15",
  isolated: true,
  quantumUs: 20,
  tier: { loopMs: 4.22, callsMs: 4.22, wrapMs: 2.68 },
  sinkMs: 6.34,
  gcHow: "none",
  messageInGc: false,
  heapHow: "n/a",
  heap: false,
  sched: taskSched([
    ...Array.from({ length: 45 }, () => ({ comm: "WPEWebProcess", nice: 0, policy: 0 })),
    { comm: "WPEWebP:disk$0", nice: 19, policy: 3 },
  ]),
};

describe("pageProblems", () => {
  test("passes host Firefox's recorded page", () => {
    expect.assertions(1);
    expect(pageProblems(ENGINES["firefox"], FIREFOX)).toEqual([]);
  });
  test("passes container WebKit's recorded page", () => {
    expect.assertions(1);
    expect(pageProblems(ENGINES["webkit"], WEBKIT)).toEqual([]);
  });
  test("fails a page that is not cross-origin isolated", () => {
    expect.assertions(1);
    expect(pageProblems(ENGINES["firefox"], { ...FIREFOX, isolated: false })).toEqual([
      "the page is not cross-origin isolated",
    ]);
  });
  // Firefox's isolated pages without privacy.reduceTimerPrecision off: 20 µs steps
  test("fails Firefox at 20 µs timer steps (its prefs did not reach the page)", () => {
    expect.assertions(1);
    expect(pageProblems(ENGINES["firefox"], { ...FIREFOX, quantumUs: 20 })).toEqual([
      "timer step 20 µs > 1",
    ]);
  });
  test("fails a Firefox gc() that raised majorGCCount by 0", () => {
    expect.assertions(1);
    const gc = { majors: 0, cleared: true, ms: 0.04, missed: 0 };
    expect(pageProblems(ENGINES["firefox"], { ...FIREFOX, gc })).toEqual([
      "gc: majorGCCount rose 0 over two gc() calls, expected 2",
    ]);
  });
  test("fails a Firefox gc() that left a WeakRef's target alive", () => {
    expect.assertions(1);
    const gc = { majors: 2, cleared: false, ms: 3.5, missed: 0 };
    expect(pageProblems(ENGINES["firefox"], { ...FIREFOX, gc })).toEqual([
      "gc: a WeakRef's target survived gc()",
    ]);
  });
  test("fails a Firefox page with one missed gc() call", () => {
    expect.assertions(1);
    const gc = { majors: 2, cleared: true, ms: 3.5, missed: 1 };
    expect(pageProblems(ENGINES["firefox"], { ...FIREFOX, gc })).toEqual(["gc: 1 call(s) missed"]);
  });
  test("fails a Firefox page whose benchHeap() read no number", () => {
    expect.assertions(1);
    expect(pageProblems(ENGINES["firefox"], { ...FIREFOX, heap: false })).toEqual([
      "benchHeap() read no number",
    ]);
  });
  // Recorded with JSC_useFTLJIT=false: the Smi-safe loop still passes the gate
  test("fails WebKit's sink loop without FTL", () => {
    expect.assertions(1);
    const tier = { loopMs: 4.3, callsMs: 4.3, wrapMs: 4.36 };
    expect(pageProblems(ENGINES["webkit"], { ...WEBKIT, tier, sinkMs: 30.94 })).toEqual([
      "sink loop 30.94 ms > 12 (no FTL?)",
    ]);
  });
  // Recorded with JSC_useDFGJIT=false
  test("fails WebKit without DFG at the gate and the sink loop", () => {
    expect.assertions(1);
    const tier = { loopMs: 10.84, callsMs: 13.04, wrapMs: 15.16 };
    expect(pageProblems(ENGINES["webkit"], { ...WEBKIT, tier, sinkMs: 130.28 })).toEqual([
      `gate loop 10.84 / calls 13.04 ms > ${GATE_MS}`,
      "sink loop 130.28 ms > 12 (no FTL?)",
    ]);
  });
  test("fails a browser that reports another version than the client pins", () => {
    expect.assertions(1);
    expect(pageProblems(ENGINES["firefox"], { ...FIREFOX, version: "158.0" })).toEqual([
      "version 158.0, the client's Playwright pins 159.0",
    ]);
  });
  // Recorded: container Firefox under the image's plain node inherited ananicy-cpp's SCHED_IDLE
  test("fails threads on SCHED_IDLE", () => {
    expect.assertions(1);
    const sched = taskSched(
      Array.from({ length: 98 }, () => ({ comm: "firefox", nice: -4, policy: 5 })),
    );
    expect(pageProblems(ENGINES["firefox"], { ...FIREFOX, sched })).toEqual([
      "threads SCHED_IDLE or at nice > 0: -4/5×98 (firefox)",
    ]);
  });
  // The engine's processes not found: every scheduling check would pass on nothing
  test("fails a page whose engine showed no thread", () => {
    expect.assertions(1);
    expect(pageProblems(ENGINES["webkit"], { ...WEBKIT, sched: taskSched([]) })).toEqual([
      NO_THREADS,
    ]);
  });
});

describe("engineNotes", () => {
  // Its version check may never reach the gate page (no usable path, a failed launch)
  test("notes on every WebKit check, gated or not, that samples include setup garbage", () => {
    expect.assertions(1);
    expect(engineNotes(ENGINES["webkit"])).toContain(NO_GC_NOTE);
  });
  test("adds no note to a Firefox check", () => {
    expect.assertions(1);
    expect(engineNotes(ENGINES["firefox"])).toEqual([]);
  });
});

describe("unflaggedNote", () => {
  test("names TurboFan when the unflagged dumps show --no-turbolev", () => {
    expect.assertions(1);
    expect(unflaggedNote({ "--no-turbolev": 3, "--turbofan": 3 })).toBe(
      "unflagged default: turbofan",
    );
  });
  test("names Turbolev when the unflagged dumps show --turbolev", () => {
    expect.assertions(1);
    expect(unflaggedNote({ "--turbolev": 3, "--turbofan": 3 })).toBe("unflagged default: turbolev");
  });
});

describe("wantedFlags", () => {
  // Characterization (V8 15.8): --max-opt=2 dumps --no-turbofan, --max-opt=1 also --no-maglev
  test("wants Maglev's cap and its implied --no-turbofan of chrome-maglev", () => {
    expect.assertions(1);
    expect(wantedFlags(ENGINES["chrome-maglev"])).toEqual([
      "--expose-gc",
      "--no-turbolev",
      "--max-opt=2",
      "--no-turbofan",
      "--maglev",
      "--max-valid-polymorphic-map-count=4",
    ]);
  });
  test("wants --no-maglev of chrome-sparkplug", () => {
    expect.assertions(1);
    expect(wantedFlags(ENGINES["chrome-sparkplug"])).toContain("--no-maglev");
  });
  test("wants nothing of bun", () => {
    expect.assertions(1);
    expect(wantedFlags(ENGINES["bun"])).toEqual([]);
  });
});

describe("flagProblems", () => {
  test("passes Chrome 158's chrome-maglev dumps", () => {
    expect.assertions(1);
    expect(flagProblems(ENGINES["chrome-maglev"], MAGLEV_DUMPS)).toEqual([]);
  });
  test("fails dumps that show an uncapped TurboFan on chrome-maglev", () => {
    expect.assertions(1);
    const { "--no-turbofan": _, ...rest } = MAGLEV_DUMPS;
    expect(flagProblems(ENGINES["chrome-maglev"], { ...rest, "--turbofan": 3 })).toContain(
      "3 dump(s) show --turbofan, expected --no-turbofan",
    );
  });
  test("fails when no dump shows an engine flag", () => {
    expect.assertions(1);
    const { "--max-opt=2": _, ...rest } = MAGLEV_DUMPS;
    expect(flagProblems(ENGINES["chrome-maglev"], rest)).toEqual([
      "no flag dump shows --max-opt=2",
    ]);
  });
  test("tolerates a feature-free renderer's defaults under field trials", () => {
    expect.assertions(1);
    const dumps = {
      "--expose-gc": 3,
      "--turbofan": 3,
      "--maglev": 3,
      "--turbolev": 2,
      "--no-turbolev": 1,
      "--max-valid-polymorphic-map-count=10": 2,
      "--max-valid-polymorphic-map-count=4": 1,
    };
    expect(flagProblems(ENGINES["chrome-fieldtrial"], dumps)).toEqual([]);
  });
  test("fails a renderer's defaults without field trials", () => {
    expect.assertions(1);
    const dumps = { "--expose-gc": 3, "--turbofan": 3, "--maglev": 3, "--turbolev": 2 };
    const poly = { "--max-valid-polymorphic-map-count=4": 3 };
    expect(
      flagProblems(ENGINES["chrome-turbolev"], { ...dumps, ...poly, "--no-turbolev": 1 }),
    ).toEqual(["1 dump(s) show --no-turbolev, expected --turbolev"]);
  });
});

describe("unknownProblems", () => {
  test("passes when only the probe is reported", () => {
    expect.assertions(1);
    expect(unknownProblems([PROBE_FLAG])).toEqual([]);
  });
  test("fails when the probe passes silently", () => {
    expect.assertions(1);
    expect(unknownProblems([])).toEqual([
      `the unknown probe ${PROBE_FLAG} was not reported: flag availability unproven`,
    ]);
  });
  test("names an unknown engine flag", () => {
    expect.assertions(1);
    expect(unknownProblems([PROBE_FLAG, "--max-opt=2"])).toEqual(["unknown flag(s): --max-opt=2"]);
  });
});

describe("capsProblems", () => {
  test("accepts Turbolev code as Turbofan code", () => {
    expect.assertions(1);
    expect(capsProblems("turbolev", { status: 41, active: "turbofan" })).toEqual([]);
  });
  test("fails a Maglev cap that reached TurboFan", () => {
    expect.assertions(1);
    expect(capsProblems("maglev", { status: 41, active: "turbofan" })).toEqual([
      "tier cap: stage1Work runs turbofan after 200k calls (status 41), expected maglev",
    ]);
  });
  test("fails without %ActiveTierIs* natives", () => {
    expect.assertions(1);
    expect(capsProblems("sparkplug", {})).toHaveLength(1);
  });
});

describe("traceProblems", () => {
  test("accepts TurboFan's inlining trace alone on a TurboFan engine", () => {
    expect.assertions(1);
    expect(traceProblems("turbofan", { turbofan: 2, turbolev: 0, maglev: 2 })).toEqual([]);
  });
  test("fails Turbolev's trace on a TurboFan engine", () => {
    expect.assertions(1);
    expect(traceProblems("turbofan", { turbofan: 0, turbolev: 1, maglev: 2 })).toEqual([
      "compiler trace: 0 turbofan inlining line(s) on stage1Work, expected some",
      "compiler trace: 1 turbolev inlining line(s) on stage1Work, expected none",
    ]);
  });
  test("accepts no optimizing-compiler trace on a Maglev engine", () => {
    expect.assertions(1);
    expect(traceProblems("maglev", { turbofan: 0, turbolev: 0, maglev: 2 })).toEqual([]);
  });
  test("fails without a trace", () => {
    expect.assertions(1);
    expect(traceProblems("maglev")).toEqual(["no compiler trace"]);
  });
});

describe("gateProblems", () => {
  test("passes Maglev's ~7 ms on chrome-maglev", () => {
    expect.assertions(1);
    expect(gateProblems(ENGINES["chrome-maglev"], { loopMs: 6.8, callsMs: 7.1 })).toEqual([]);
  });
  test("fails chrome-maglev past its 20 ms", () => {
    expect.assertions(1);
    expect(gateProblems(ENGINES["chrome-maglev"], { loopMs: 21, callsMs: 7 })).toHaveLength(1);
  });
  test("fails chrome past 10 ms", () => {
    expect.assertions(1);
    expect(gateProblems(ENGINES["chrome"], { loopMs: 4.2, callsMs: 11 })).toHaveLength(1);
  });
  test("records Sparkplug's ~40 ms without a limit", () => {
    expect.assertions(1);
    expect(gateProblems(ENGINES["chrome-sparkplug"], { loopMs: 39, callsMs: 41 })).toEqual([]);
  });
  // Regression: a Codex task (Xeon Platinum 8573C, Chrome 159's headless shell, 2026-11-29). The
  // version gate read 6.7/6.8 ms, the timed browser seconds later 11.5/10.4 (its `| 0` loop 56.6
  // then 103.7: every loop ×1.5–1.8, so TurboFan slowed by host contention, not another tier), and
  // chrome was dropped at 10 ms
  test("passes a timed TurboFan reading within 2.5× its version gate's on a slower host", () => {
    expect.assertions(1);
    const checked = { loopMs: 6.7, callsMs: 6.8 };
    expect(gateProblems(ENGINES["chrome"], { loopMs: 11.5, callsMs: 10.4 }, checked)).toEqual([]);
  });
  test("passes a timed reading of exactly 2.5× its version gate's", () => {
    expect.assertions(1);
    const checked = { loopMs: 6.7, callsMs: 6.8 };
    expect(gateProblems(ENGINES["chrome"], { loopMs: 17, callsMs: 17 }, checked)).toEqual([]);
  });
  test("fails a timed reading past 2.5× its version gate's, naming that bound", () => {
    expect.assertions(1);
    const checked = { loopMs: 6.7, callsMs: 6.8 };
    expect(gateProblems(ENGINES["chrome"], { loopMs: 17.01, callsMs: 10.4 }, checked)).toEqual([
      "gate loop 17.01 / calls 10.4 ms > 17 (2.5× the version gate's 6.8)",
    ]);
  });
  // This desktop's recorded readings (Chrome 158): chrome 4.2/4.2 ms, chrome-sparkplug 39/41
  test("fails Sparkplug's time in a timed TurboFan browser", () => {
    expect.assertions(1);
    const checked = { loopMs: 4.2, callsMs: 4.2 };
    expect(gateProblems(ENGINES["chrome"], { loopMs: 39, callsMs: 41 }, checked)).toEqual([
      "gate loop 39 / calls 41 ms > 10.5 (2.5× the version gate's 4.2)",
    ]);
  });
  // The Codex task's chrome-maglev version gate (12.6/12.2 ms); Sparkplug at this desktop's ×5.7
  test("fails Sparkplug's time in a timed Maglev browser on a slower host", () => {
    expect.assertions(1);
    const checked = { loopMs: 12.6, callsMs: 12.2 };
    expect(gateProblems(ENGINES["chrome-maglev"], { loopMs: 70, callsMs: 74 }, checked)).toEqual([
      "gate loop 70 / calls 74 ms > 30 (2.5× the version gate's 12.6, capped)",
    ]);
  });
  // Modelled: the Codex task's chrome-maglev version gate, slowed ×1.87 as its chrome one was
  test("passes a timed Maglev reading slowed by contention on a slower host", () => {
    expect.assertions(1);
    const checked = { loopMs: 12.6, callsMs: 12.2 };
    expect(
      gateProblems(ENGINES["chrome-maglev"], { loopMs: 23.6, callsMs: 22.8 }, checked),
    ).toEqual([]);
  });
  // Regression: 2.5× a slowed but passing version gate admitted Sparkplug (Chrome 159, this desktop)
  test("fails Sparkplug's time in a timed Maglev browser against a slowed version gate", () => {
    expect.assertions(1);
    const checked = { loopMs: 17.5, callsMs: 17.4 };
    expect(gateProblems(ENGINES["chrome-maglev"], { loopMs: 39, callsMs: 40.9 }, checked)).toEqual([
      "gate loop 39 / calls 40.9 ms > 30 (2.5× the version gate's 17.5, capped)",
    ]);
  });
  test("passes a timed reading within the engine's limit though past 2.5× its version gate's", () => {
    expect.assertions(1);
    const checked = { loopMs: 6.8, callsMs: 7.1 };
    expect(gateProblems(ENGINES["chrome-maglev"], { loopMs: 19, callsMs: 7 }, checked)).toEqual([]);
  });
  // tier() keeps two decimals, and 2.5 × 4.22 is 10.549999999999999 in floating point
  test("bounds at 2.5× a two-decimal version gate's reading exactly", () => {
    expect.assertions(1);
    const checked = { loopMs: 4.22, callsMs: 4.2 };
    expect({
      at: gateProblems(ENGINES["chrome"], { loopMs: 10.55, callsMs: 4.2 }, checked),
      past: gateProblems(ENGINES["chrome"], { loopMs: 10.56, callsMs: 4.2 }, checked),
    }).toEqual({
      at: [],
      past: ["gate loop 10.56 / calls 4.2 ms > 10.55 (2.5× the version gate's 4.22)"],
    });
  });
  test("records Sparkplug's time without a limit, whatever its version gate read", () => {
    expect.assertions(1);
    const checked = { loopMs: 39, callsMs: 41 };
    expect(
      gateProblems(ENGINES["chrome-sparkplug"], { loopMs: 120, callsMs: 130 }, checked),
    ).toEqual([]);
  });
});

/** The Codex task's passing chrome version gate (2026-11-29), its timed browser judged against it. */
const CODEX_CHROME: EngineCheck = {
  label: ENGINES["chrome"].label,
  role: "judged",
  version: "Google Chrome for Testing 159.0.8154.6 headless shell (Playwright 1.65.1)",
  launch: "",
  suite: {
    engine: "chrome",
    version: "Google Chrome for Testing 159.0.8154.6 headless shell (Playwright 1.65.1)",
    hash: "b797dba80122",
    date: "2026-11-29T05:16:43.965Z",
    launches: [],
    pass: true,
    problems: [],
    notes: [],
    tier: { loopMs: 6.7, callsMs: 6.8, wrapMs: 56.6, efficiency: false },
  },
  flags: {},
  pass: true,
  problems: [],
  notes: [],
};

describe("timedProblems", () => {
  test("passes the Codex task's timed browser against its version gate's reading", () => {
    expect.assertions(1);
    const gate = { loopMs: 11.5, callsMs: 10.4, wrapMs: 103.7 };
    expect(timedProblems(ENGINES["chrome"], CODEX_CHROME, gate, "159.0.8154.6")).toEqual([]);
  });
  // This desktop's Sparkplug reading (Chrome 158), below any slower host's
  test("fails Sparkplug's time in the Codex task's timed browser", () => {
    expect.assertions(1);
    const gate = { loopMs: 39, callsMs: 41 };
    expect(timedProblems(ENGINES["chrome"], CODEX_CHROME, gate, "159.0.8154.6")).toEqual([
      "gate loop 39 / calls 41 ms > 17 (2.5× the version gate's 6.8)",
    ]);
  });
  test("fails a timed browser of another version than the checked one", () => {
    expect.assertions(1);
    const gate = { loopMs: 6.7, callsMs: 6.8 };
    expect(timedProblems(ENGINES["chrome"], CODEX_CHROME, gate, "160.0.8200.0")).toEqual([
      `version 160.0.8200.0, gate checked ${CODEX_CHROME.version}`,
    ]);
  });
});

describe("judge", () => {
  // Characterization (Chrome 158): a smoke run's chrome-maglev version gate
  test("passes chrome-maglev's Chrome 158 checks", () => {
    expect.assertions(1);
    const raw = {
      flags: MAGLEV_DUMPS,
      unknown: [PROBE_FLAG],
      tier: { loopMs: 7, callsMs: 7, wrapMs: 35.8, efficiency: false },
      caps: { status: 25, active: "maglev" },
      trace: { turbofan: 0, turbolev: 0, maglev: 2 },
    };
    expect(judge(ENGINES["chrome-maglev"], raw).problems).toEqual([]);
  });
  // The version gate has no reading to scale by: its own is the timed browser's reference
  test("fails a version gate past the engine's limit", () => {
    expect.assertions(1);
    const raw = {
      flags: MAGLEV_DUMPS,
      unknown: [PROBE_FLAG],
      tier: { loopMs: 21, callsMs: 7, wrapMs: 35.8, efficiency: false },
      caps: { status: 25, active: "maglev" },
      trace: { turbofan: 0, turbolev: 0, maglev: 2 },
    };
    expect(judge(ENGINES["chrome-maglev"], raw).problems).toEqual([
      "gate loop 21 / calls 7 ms > 20",
    ]);
  });
  test("fails a V8 engine whose efficiency mode is unknown", () => {
    expect.assertions(1);
    const raw = {
      flags: MAGLEV_DUMPS,
      unknown: [PROBE_FLAG],
      tier: { loopMs: 7, callsMs: 7 },
      caps: { status: 25, active: "maglev" },
      trace: { turbofan: 0, turbolev: 0, maglev: 2 },
    };
    expect(judge(ENGINES["chrome-maglev"], raw).problems).toEqual(["efficiency mode unknown"]);
  });
  test("fails bun without a DFG compile", () => {
    expect.assertions(1);
    expect(judge(ENGINES["bun"], { flags: {}, tier: { loopMs: 4, callsMs: 4, dfg: 0 } })).toEqual({
      problems: ["no DFG/FTL compile of the gate function (dfg 0)"],
      notes: [],
    });
  });
});

/** chrome-maglev's passing Chrome 158 checks (the judge characterization) with `tier`'s times. */
const maglevRaw = (tier: TierProbe, active = "maglev"): CheckData => ({
  flags: MAGLEV_DUMPS,
  unknown: [PROBE_FLAG],
  tier: { ...tier, wrapMs: 35.8, efficiency: false },
  caps: { status: 25, active },
  trace: { turbofan: 0, turbolev: 0, maglev: 2 },
});

/** Fake check data: each run returns the next of `raws`, then the last one, at most 10 runs. */
const fakeChecks = (...raws: CheckData[]): { runs: () => number; run: () => CheckData } => {
  let runs = 0;
  return {
    runs: () => runs,
    run: () => {
      if (runs === 10) throw new Error("checks ran 10 times: no re-run bound");
      return raws[Math.min(runs++, raws.length - 1)];
    },
  };
};

describe("judgeRuns", () => {
  test("passes a gate-only failure on a passing re-run, with that run's readings", async () => {
    expect.assertions(1);
    const checks = fakeChecks(
      maglevRaw({ loopMs: 21, callsMs: 7 }),
      maglevRaw({ loopMs: 7, callsMs: 7 }),
    );
    const { raw, problems } = await judgeRuns(ENGINES["chrome-maglev"], checks.run);
    expect({ tier: raw.tier, problems }).toEqual({
      tier: { loopMs: 7, callsMs: 7, wrapMs: 35.8, efficiency: false },
      problems: [],
    });
  });
  test("notes each failed reading before the passing one", async () => {
    expect.assertions(1);
    const checks = fakeChecks(
      maglevRaw({ loopMs: 21, callsMs: 7 }),
      maglevRaw({ loopMs: 7, callsMs: 22 }),
      maglevRaw({ loopMs: 7, callsMs: 7 }),
    );
    const { notes } = await judgeRuns(ENGINES["chrome-maglev"], checks.run);
    expect(notes).toEqual([
      "version check re-run after gate loop 21 / calls 7 ms > 20 (| 0: 35.8)",
      "version check re-run after gate loop 7 / calls 22 ms > 20 (| 0: 35.8)",
    ]);
  });
  test("fails on the first run when a tier check fails with the gate", async () => {
    expect.assertions(1);
    const checks = fakeChecks(
      maglevRaw({ loopMs: 21, callsMs: 7 }, "turbofan"),
      maglevRaw({ loopMs: 7, callsMs: 7 }),
    );
    const { problems } = await judgeRuns(ENGINES["chrome-maglev"], checks.run);
    expect({ runs: checks.runs(), problems }).toEqual({
      runs: 1,
      problems: [
        "gate loop 21 / calls 7 ms > 20",
        "tier cap: stage1Work runs turbofan after 200k calls (status 25), expected maglev",
      ],
    });
  });
  test("fails after two re-runs that all fail on the gate's time", async () => {
    expect.assertions(1);
    const checks = fakeChecks(maglevRaw({ loopMs: 21, callsMs: 7 }));
    const { problems } = await judgeRuns(ENGINES["chrome-maglev"], checks.run);
    expect({ runs: checks.runs(), problems }).toEqual({
      runs: 3,
      problems: ["gate loop 21 / calls 7 ms > 20"],
    });
  });
  test("runs a passing suite once", async () => {
    expect.assertions(1);
    const checks = fakeChecks(maglevRaw({ loopMs: 7, callsMs: 7 }));
    await judgeRuns(ENGINES["chrome-maglev"], checks.run);
    expect(checks.runs()).toBe(1);
  });
});

describe("traceOf", () => {
  // Characterization (Chrome 158, trace launch of chrome): --trace-turbo-inlining's lines
  test("counts TurboFan's inlining lines that name the witness", () => {
    expect.assertions(1);
    const text = [
      "Begin compiling method stage1Work using Maglev",
      "Considering 0x3d7c009199d0 {0x3e2a010daf6d <SharedFunctionInfo stage1Leaf>} for inlining with 0x3d7c0091a9d8 {0x3e2a010dd405 <FeedbackVector[4]>}",
      "Inlining small function(s) at call site #56:JSCall",
      "Inlining 0x3d7c009199d0 {0x3e2a010daf6d <SharedFunctionInfo stage1Leaf>} into 0x3d7c009193f8 {0x3e2a010daf9d <SharedFunctionInfo stage1Work>}",
      "Considering 0x1 {0x2 <SharedFunctionInfo other>} for inlining with 0x3 {0x4 <FeedbackVector[4]>}",
    ].join("\n");
    expect(traceOf(text)).toEqual({ turbofan: 2, turbolev: 0, maglev: 1 });
  });
  // Characterization (Chrome 158, trace launch of chrome-turbolev): --print-turbolev-inline-functions
  test("counts Turbolev's header for the witness", () => {
    expect.assertions(1);
    const text = [
      "\u001B[90m[TLV:53698] \u001B[0m\u001B[92m⚡ INLINE \u001B[0m\u001B[96mstage1Leaf                    \u001B[0m Small function, skipping max-depth\u001B[0m",
      "🧩 Functions inlined into 0x285e010daf9d <SharedFunctionInfo stage1Work>",
      "\u001B[90m└──\u001B[0m 1\u001B[90m (13/30000)\u001B[0m ⚡ 0x285e010daf6d <SharedFunctionInfo stage1Leaf>\u001B[91m ↺1\u001B[0m",
    ].join("\n");
    expect(traceOf(text)).toEqual({ turbofan: 0, turbolev: 1, maglev: 0 });
  });
});

describe("unknownIn", () => {
  // Characterization (Chrome 158): V8's message, once per V8-initialising process
  test("reads Chromium's unrecognized-flag lines", () => {
    expect.assertions(1);
    const text = `Error: unrecognized flag ${PROBE_FLAG}\nTry --help for options\n`;
    expect(unknownIn(text)).toEqual([PROBE_FLAG]);
  });
  // Characterization (Node 26)
  test("reads node's bad option", () => {
    expect.assertions(1);
    expect(unknownIn("/x/bench-node: bad option: --max-opt=7\n")).toEqual(["--max-opt=7"]);
  });
});

/** The version gate's key of `engine` at one version and executable. */
const key = (engine: Engine): string => hashOf(engine, "Chromium 158", "/x/chrome");

describe("hashOf", () => {
  // Regression: an engine relying on config.ts GATE_MS kept its cached pass when GATE_MS changed
  test("keys a check by the engine's effective gate limit, the default included", () => {
    expect.assertions(2);
    expect(key({ ...ENGINES["chrome"], gateMs: GATE_MS })).toBe(key(ENGINES["chrome"]));
    expect(key({ ...ENGINES["chrome"], gateMs: GATE_MS / 2 })).not.toBe(key(ENGINES["chrome"]));
  });
});

describe("cacheFile", () => {
  test("names the engine, the numeric version and the hash", () => {
    expect.assertions(1);
    const version = "Google Chrome for Testing 158.0.8127.18 (Playwright 1.65.0)";
    expect(cacheFile("chrome-maglev", version, "d5215043cd81")).toBe(
      `${CHECKS}/chrome-maglev-158.0.8127.18-d5215043cd81.json`,
    );
  });
});
