// diag: its parsers on excerpts of what Node 26, Chrome 158 and Bun 1.4.4 print (diagparse.ts),
// the source-mapped build against run's, and which passes each engine gets. Nothing launches an
// engine. Run under the lock: bun test counts as benchmark-like load.
//   cd bench && flock ~/.cache/stage1-bench.lock bun test tool

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { bunBundle, bunBundleMapped, MINIFY, secondPass, secondPassMapped } from "./bundle.ts";
import { passesFor, resolver, spawnRetried } from "./diag.ts";
import {
  atOffset,
  bundleAt,
  type CpuProfile,
  type Decision,
  locateSource,
  parseInlining,
  parseJsc,
  parseOptCode,
  parsePerf,
  parseV8Log,
  places,
  profileSummary,
  tokensOf,
  untag,
} from "./diagparse.ts";

const URL = "file:///b.mjs";

/** A node v8.log excerpt: the bundle's functions, an OSR TurboFan code that inlined `k`, moves. */
const LOG = [
  "code-creation,JS,10,100,0x1000,50, file:///b.mjs:1:10,0x2000,~",
  "code-source-info,0x1000,91,9,40,C0O9,,",
  "code-creation,JS,12,200,0x5000,300,k file:///b.mjs:1:50,0x2010,+'",
  "code-creation,JS,13,300,0x6000,400, file:///b.mjs:1:10,0x2000,o*",
  "code-source-info,0x6000,91,9,40,C0O9,F0O20,S0x2010",
  "code-creation,JS,10,100,0x9000,10,other file:///node.js:5:1,0x3000,~",
  "code-deopt,400,400,0x6000,-1,30,deopt-eager,<file:///b.mjs:1:31>,wrong map",
  "sfi-move,0x2010,0x2020",
  "KeyedLoadIC,0x1010,500,1,25,0,1,0x7000,$b,,",
  "KeyedLoadIC,0x1010,501,1,25,1,N,0x7000,$c,,",
  "code-move,0x1000,0x1100",
  "LoadIC,0x1110,600,1,30,0,1,0x7001,a,,",
  "LoadIC,0x9005,600,5,3,0,1,0x7001,x,,",
].join("\n");

describe("V8 log", () => {
  test("counts code objects per tier, OSR and context-specialized markers kept apart", () => {
    expect.assertions(2);
    const { fns } = parseV8Log(LOG, URL);
    expect(fns["1:10"].codes).toEqual({ "~": 1, "o*": 1 });
    expect(fns["1:50"]).toMatchObject({ name: "k", codes: { "+": 1 } });
  });
  test("names what optimized code inlined, by SharedFunctionInfo, moves followed", () => {
    expect.assertions(2);
    const log = parseV8Log(LOG, URL);
    expect(log.fns["1:10"].inlined).toEqual({ "1:50": 1 });
    // Traces print tagged pointers; the log, untagged ones
    expect(log.sfis[untag("0x2021")]).toBe("1:50");
  });
  // Regression: traces pad addresses to 12 digits, the log does not (seen with the heap at 0x09fe…)
  test("names a function whose address the trace prints zero-padded", () => {
    expect.assertions(1);
    const log = parseV8Log(LOG.replaceAll("0x2010", "0x9febd495c90"), URL);
    expect(log.sfis[untag("0x09febd495c91")]).toBe("1:50");
  });
  test("places a deopt in the bundle, in the optimized code it left", () => {
    expect.assertions(1);
    expect(parseV8Log(LOG, URL).deopts).toEqual([
      { fn: "1:10", marker: "o*", at: "1:31", kind: "deopt-eager", reason: "wrong map" },
    ]);
  });
  test("follows IC sites through moved code and leaves other scripts' out", () => {
    expect.assertions(1);
    expect(parseV8Log(LOG, URL).ics).toEqual([
      {
        at: "1:25",
        fn: "1:10",
        type: "KeyedLoadIC",
        states: ["1", "N"],
        maps: 1,
        keys: ["$b", "$c"],
      },
      { at: "1:30", fn: "1:10", type: "LoadIC", states: ["1"], maps: 1, keys: ["a"] },
    ]);
  });
  test("maps a page's document positions to the bundle's, which starts at the offset", () => {
    expect.assertions(3);
    const page = LOG.replaceAll("file:///b.mjs:1:", "http://localhost:9/:1:2");
    expect(Object.keys(parseV8Log(page, "http://localhost:9/", 200).fns)).toEqual(["1:10", "1:50"]);
    expect(bundleAt(1, 199, 200)).toBeUndefined();
    expect(bundleAt(2, 5, 200)).toBe("2:5");
  });
  test("gives a character offset's 1-based line and column", () => {
    expect.assertions(1);
    expect(atOffset("ab\ncd", 4)).toBe("2:2");
  });
});

/** Node 26's TurboFan trace: compile P's rounds with another compile (Q) interleaved. */
const TURBOFAN = [
  "Budget used: 108/920 -- 3 candidate(s) for inlining:",
  "- candidate: JSCall node #238 with frequency 0.99, has_heapnum_param:0, 1 target(s):",
  "  - target: 0x1 {0xa1 <SharedFunctionInfo k>}, bytecode size: 43",
  "- candidate: JSCall node #362 with frequency unknown, has_heapnum_param:0, 1 target(s):",
  "  - target: 0x1 {0xb1 <SharedFunctionInfo get>}, bytecode size: 18, existing opt code's inlined bytecode size: 217",
  "- candidate: JSCall node #354 with frequency unknown, has_heapnum_param:0, 1 target(s):",
  "  - target: 0x1 {0xb1 <SharedFunctionInfo get>}, bytecode size: 18, existing opt code's inlined bytecode size: 217",
  "Inlining 0x1 {0xa1 <SharedFunctionInfo k>} into 0x9 {0xc1 <SharedFunctionInfo P>} (inside try-block)",
  "Budget used: 0/920 -- 1 candidate(s) for inlining:",
  "- candidate: JSCall node #40 with frequency 1, has_heapnum_param:0, 1 target(s):",
  "  - target: 0x1 {0xd1 <SharedFunctionInfo small>}, bytecode size: 10",
  "Inlining 0x1 {0xd1 <SharedFunctionInfo small>} into 0x9 {0xe1 <SharedFunctionInfo>}",
  "Budget used: 800/920 -- 2 candidate(s) for inlining:",
  "- candidate: JSCall node #362 with frequency unknown, has_heapnum_param:0, 1 target(s):",
  "  - target: 0x1 {0xb1 <SharedFunctionInfo get>}, bytecode size: 18, existing opt code's inlined bytecode size: 217",
  "- candidate: JSCall node #354 with frequency unknown, has_heapnum_param:0, 1 target(s):",
  "  - target: 0x1 {0xb1 <SharedFunctionInfo get>}, bytecode size: 18, existing opt code's inlined bytecode size: 217",
  "Budget used: 0/920 -- 1 candidate(s) for inlining:",
  "- candidate: JSCall node #7 with frequency 1, has_heapnum_param:0, 1 target(s):",
  "  - target: 0x1 {0xf1 <SharedFunctionInfo tiny>}, bytecode size: 10",
].join("\n");

describe("TurboFan inlining", () => {
  test("records each inlining with the function compiled", () => {
    expect.assertions(1);
    const inlined = parseInlining(TURBOFAN).filter((decision) => decision.inlined);
    expect(inlined.map(({ name, into }) => `${name}>${into}`)).toEqual(["k>0xc1", "small>0xe1"]);
  });
  test("drops the call sites a compile's last round left, across interleaved compiles", () => {
    expect.assertions(1);
    const dropped = parseInlining(TURBOFAN).filter((decision) => !decision.inlined);
    // The getters were carried from P's first round to its last, not dropped twice
    const getter: Decision = {
      compiler: "turbofan",
      sfi: "0xb1",
      name: "get",
      into: "0xc1",
      inlined: false,
      reason: "over the cumulative budget at 800/920 (+282: size 18 + existing opt code 217, ×1.2)",
    };
    expect(dropped.filter(({ name }) => name === "get")).toEqual([getter, getter]);
  });
  // Regression: concurrent compiles of similar code share node ids
  test("does not take another compile's round, at a lower budget, for the successor", () => {
    expect.assertions(1);
    const target = "  - target: 0x1 {0xb1 <SharedFunctionInfo get>}, bytecode size: 18";
    const trace = [
      "Budget used: 100/920 -- 2 candidate(s) for inlining:",
      "- candidate: JSCall node #1 with frequency unknown, has_heapnum_param:0, 1 target(s):",
      target,
      "- candidate: JSCall node #2 with frequency unknown, has_heapnum_param:0, 1 target(s):",
      target,
      "Budget used: 0/920 -- 3 candidate(s) for inlining:",
      "- candidate: JSCall node #1 with frequency unknown, has_heapnum_param:0, 1 target(s):",
      target,
      "- candidate: JSCall node #2 with frequency unknown, has_heapnum_param:0, 1 target(s):",
      target,
      "- candidate: JSCall node #9 with frequency unknown, has_heapnum_param:0, 1 target(s):",
      "  - target: 0x1 {0xd1 <SharedFunctionInfo set>}, bytecode size: 18",
      "Inlining 0x1 {0xb1 <SharedFunctionInfo get>} into 0x9 {0xe1 <SharedFunctionInfo>}",
      "Budget used: 300/920 -- 2 candidate(s) for inlining:",
      "- candidate: JSCall node #1 with frequency unknown, has_heapnum_param:0, 1 target(s):",
      target,
      "- candidate: JSCall node #2 with frequency unknown, has_heapnum_param:0, 1 target(s):",
      target,
      "Inlining 0x1 {0xb1 <SharedFunctionInfo get>} into 0x9 {0xc1 <SharedFunctionInfo P>}",
    ].join("\n");
    // Q (0xe1, P's sites and one more) inlines a get, drops the rest; P's last round drops a get
    expect(
      parseInlining(trace)
        .filter((decision) => !decision.inlined)
        .map(({ name, into }) => `${name} ${into}`),
    ).toEqual(["get 0xe1", "set 0xe1", "get 0xc1"]);
  });
  // Regression: node's Maglev lines cut into TurboFan's
  test("starts a round at a budget line glued to another line", () => {
    expect.assertions(1);
    const trace = [
      "Budget used: 0/920 -- 1 candidate(s) for inlining:",
      "- candidate: JSCall node #29 with frequency 0.99, has_heapnum_param:0, 1 target(s):",
      "  - target: 0x1 {0xa1 <SharedFunctionInfo k>}, bytecode size: 43",
      "Inlining 0x1 {0xa1 <SharedFunctionInfo k>} into 0x9 {0xc1 <SharedFunctionInfo>}",
      "== Inlining Budget used: 800/920 -- 1 candidate(s) for inlining:",
      "- candidate: JSCall node #371 with frequency unknown, has_heapnum_param:0, 1 target(s):",
      "  - target: 0x1 {0xb1 <SharedFunctionInfo get>}, bytecode size: 18, existing opt code's inlined bytecode size: 217",
    ].join("\n");
    expect(parseInlining(trace).find(({ inlined }) => !inlined)?.reason).toMatch(
      /^over the cumulative budget at 800\/920/u,
    );
  });
  // The trace lost the round after the pick (concurrent compiles interleave): V8 decided the rest
  // there, with the pick's bytecode added
  test("charges the call sites a pick left with the pick, when the next round is lost", () => {
    expect.assertions(1);
    const trace = [
      "Budget used: 638/920 -- 2 candidate(s) for inlining:",
      "- candidate: JSCall node #924 with frequency unknown, has_heapnum_param:0, 1 target(s):",
      "  - target: 0x1 {0xa1 <SharedFunctionInfo $>}, bytecode size: 174",
      "- candidate: JSCall node #219 with frequency unknown, has_heapnum_param:0, 1 target(s):",
      "  - target: 0x1 {0xb1 <SharedFunctionInfo get>}, bytecode size: 18, existing opt code's inlined bytecode size: 217",
      "Inlining 0x1 {0xa1 <SharedFunctionInfo $>} into 0x9 {0xc1 <SharedFunctionInfo>}",
    ].join("\n");
    expect(parseInlining(trace).find(({ inlined }) => !inlined)?.reason).toBe(
      "over the cumulative budget at 812/920 (+282: size 18 + existing opt code 217, ×1.2)",
    );
  });
  test("does not charge a pick that would not have fit: another compile's", () => {
    expect.assertions(1);
    const trace = [
      "Budget used: 845/920 -- 2 candidate(s) for inlining:",
      "- candidate: JSCall node #924 with frequency unknown, has_heapnum_param:0, 1 target(s):",
      "  - target: 0x1 {0xa1 <SharedFunctionInfo $>}, bytecode size: 174",
      "- candidate: JSCall node #219 with frequency unknown, has_heapnum_param:0, 1 target(s):",
      "  - target: 0x1 {0xb1 <SharedFunctionInfo get>}, bytecode size: 18, existing opt code's inlined bytecode size: 217",
      "Inlining 0x1 {0xa1 <SharedFunctionInfo $>} into 0x9 {0xc1 <SharedFunctionInfo>}",
    ].join("\n");
    expect(parseInlining(trace).find(({ inlined }) => !inlined)?.reason).toMatch(
      /^over the cumulative budget at 845\/920/u,
    );
  });
  test("says when the budget does not explain a dropped call site", () => {
    expect.assertions(1);
    const dropped = parseInlining(TURBOFAN).filter((decision) => !decision.inlined);
    expect(dropped.find(({ name }) => name === "tiny")?.reason).toBe(
      "dropped within the budget at 0/920 (+12: size 10, ×1.2): its call site went away or could not be inlined",
    );
  });
});

describe("Maglev and Turbolev inlining", () => {
  test("reads Chrome 158's [ML]/[TLV] lines, colours and padded names included", () => {
    expect.assertions(1);
    const trace = [
      "\u001B[90m[TLV:39533] \u001B[0m\u001B[92m⚡ INLINE \u001B[0m\u001B[96mget a                          \u001B[0m Small function, skipping max-depth\u001B[0m",
      "[TLV:39533] ❌ SKIP   c                              call frequency (0) < minimum threshold (0.05)",
      "[TLV:39533] ✅ INLINE sum16                          ",
      "🧩 Functions inlined into 0x1d66010d5bd5 <SharedFunctionInfo sum4>",
      "[ML:21449] ❌ SKIP   c                              call frequency (0) < minimum threshold (0.95)",
      "[ML:21449] ⚡ INLINE Object.defineProperties.Object.getOwnPropertyDescriptors Small function, skipping max-depth",
    ].join("\n");
    expect(parseInlining(trace)).toEqual([
      {
        compiler: "turbolev",
        name: "get a",
        inlined: true,
        reason: "Small function, skipping max-depth",
        into: "0x1d66010d5bd5",
      },
      {
        compiler: "turbolev",
        name: "c",
        inlined: false,
        reason: "call frequency (0) < minimum threshold (0.05)",
        into: "0x1d66010d5bd5",
      },
      { compiler: "turbolev", name: "sum16", inlined: true, reason: "", into: "0x1d66010d5bd5" },
      {
        compiler: "maglev",
        name: "c",
        inlined: false,
        reason: "call frequency (0) < minimum threshold (0.95)",
      },
      // Past the 30-column pad one space separates name and reason
      {
        compiler: "maglev",
        name: "Object.defineProperties.Object.getOwnPropertyDescriptors",
        inlined: true,
        reason: "Small function, skipping max-depth",
      },
    ]);
  });
  const NODE = [
    "[compiling method 0x0f41 <JSFunction (sfi = 0x26483f737fe9)> (target MAGLEV) OSR, mode: ConcurrencyMode::kSynchronous]",
    "  greedy inlining 0x55f2 {0x26483f737529 <SharedFunctionInfo sum4>}: small function, skipping max-depth",
    "== Inlining 0x26483f737529 <SharedFunctionInfo sum4>",
    "  cannot inline 0x55f2 {0x26483f7393c9 <SharedFunctionInfo get>}: call frequency (0) < minimum threshold (0.95)",
    "[compiling method 0x003d <JSFunction sum4 (sfi = 0x26483f737529)> (target TURBOFAN_JS), mode: ConcurrencyMode::kConcurrent]",
    "  cannot inline 0x55f2 {0x26483f7393c9 <SharedFunctionInfo get>}: call frequency (0) < minimum threshold (0.05)",
  ].join("\n");
  test("reads node 26's lines as Maglev's on a TurboFan engine", () => {
    expect.assertions(1);
    expect(
      parseInlining(NODE).map(({ compiler, name, into, inlined }) => [
        compiler,
        name,
        into,
        inlined,
      ]),
    ).toEqual([
      ["maglev", "sum4", "0x26483f737fe9", true],
      ["maglev", "get", "0x26483f737fe9", false],
      ["maglev", "get", "0x26483f737fe9", false],
    ]);
  });
  test("gives node --turbolev's lines to the compile they follow", () => {
    expect.assertions(1);
    expect(parseInlining(NODE, "turbolev").at(-1)).toMatchObject({
      compiler: "turbolev",
      name: "get",
      into: "0x26483f737529",
    });
  });
});

describe("optimized code", () => {
  test("reads a block's function, compiler, size and the stubs it calls", () => {
    expect.assertions(1);
    const block = [
      "--- Optimized code ---",
      "optimization_id = 24",
      "source_position = 1402",
      "kind = TURBOFAN_JS",
      "name = y",
      "compiler = turbofan",
      "",
      "Instructions (size = 776)",
      "0x7fb3950d3400     0  55                   push rbp",
      "0x7f760205498a    4a  e8b10ed91f           call 0x7f7621de5840  (KeyedLoadICTrampoline_Megamorphic)    ;; near builtin entry",
      "0x7f7602054c8d   34d  e86ed9d21f           call 0x7f7621de5840  (KeyedLoadICTrampoline_Megamorphic)    ;; near builtin entry",
      "--- End code ---",
    ].join("\n");
    expect(parseOptCode(`noise\n${block}\nnoise`)).toEqual([
      {
        name: "y",
        kind: "TURBOFAN_JS",
        compiler: "turbofan",
        position: 1402,
        size: 776,
        calls: { KeyedLoadICTrampoline_Megamorphic: 2 },
        text: block,
      },
    ]);
  });
});

/** Bun 1.4.4: two functions with one source (read4's and read4_after's loops), then sum4. */
const JSC = [
  "Optimized #CEN3fV:[0x2119b3fa6a0->0x2119b3c7e80, LLIntFunctionCall, 197 (StrictMode)] using Baseline with Baseline into 2112 bytes in 0.02 ms.",
  "Optimized #CEN3fV:[0x2119b3fada0->0x2119b3fa6a0->0x2119b3c7e80, NoneFunctionCall, 197 (StrictMode)] using DFG with DFG into 1504 bytes in 0.6 ms.",
  "Optimized #CEN3fV:[0x2119b3fada0->0x2119c768380, LLIntFunctionCall, 197 (StrictMode)] using Baseline with Baseline into 2112 bytes in 0.05 ms.",
  "Optimized #CEN3fV:[0x2119b3fbc80->0x2119b3fada0->0x2119c768380, NoneFunctionCall, 197 (DidTryToEnterInLoop) (StrictMode)] using FTL with FTL into 960 bytes in 1 ms.",
  "Speculation failure in #CEN3fV:[0x2119b3fbc80->0x2119b3fada0->0x2119c768380, FTLFunctionCall, 197 (DidTryToEnterInLoop) (StrictMode)] @ exit #20 (bc#189, InadequateCoverage) with executeCounter = 0",
  "[1] Compiled #CEN3fV:[0x2119b3fada0->0x2119c768380, BaselineFunctionCall, 197 (StrictMode)]",
  "'''function () => {",
  "        let e = 0;",
  "      }'''",
  "[2] Inlined sum4#Btb4YE:[0x1->0x55104fc7680, BaselineFunctionCall, 57 (StrictMode)] at #CEN3fV:[0x2119b3fbc80->0x2119b3fada0->0x2119c768380, FTLFunctionCall, 197 (StrictMode)] bc#101",
  "'''function sum4(e) => e.a + e.b'''",
  "Graph after parsing:",
  "         : DFG for #CEN3fV:[0x8->0x2119b3fa6a0->0x2119b3c7e80, DFGFunctionCall, 197 (StrictMode)]:",
  " 22  1   :   D@59:<!0:->\tGetByOffset(KnownCell:D@57, JS|PureInt)",
  "         : DFG for #CEN3fV:[0x9->0x2119b3fada0->0x2119c768380, DFGFunctionCall, 197 (StrictMode)]:",
  " 22  1   :   D@59:<!0:->\tGetByIdFlush(Check:Untyped:D@57, JS|MustGen)",
  " 22  1   :   D@60:<!0:->\tGetByIdFlush(Check:Untyped:D@57, JS|MustGen)",
  " 23  1   :   D@61:<!0:->\tGetByValMegamorphic(Check:Untyped:D@57, Check:Untyped:D@54)",
].join("\n");

describe("JSC", () => {
  test("keeps functions that share name#hash apart, by instance", () => {
    expect.assertions(3);
    const [first, second, sum4] = parseJsc(JSC);
    expect(first).toMatchObject({
      id: "#CEN3fV",
      instance: 1,
      compiles: { Baseline: 1, DFG: 1 },
      graphs: 1,
      nodes: { GetByOffset: 1 },
    });
    expect(second).toMatchObject({
      id: "#CEN3fV",
      instance: 2,
      compiles: { Baseline: 1, FTL: 1 },
      exits: { "FTL bc#189 InadequateCoverage": 1 },
      inlines: { "FTL sum4#Btb4YE": 1 },
      graphs: 1,
      nodes: { GetByIdFlush: 2, GetByValMegamorphic: 1 },
      source: "function () => {\n        let e = 0;\n      }",
    });
    expect(sum4).toMatchObject({ id: "sum4#Btb4YE", source: "function sum4(e) => e.a + e.b" });
  });
  test("places a printed source at the function itself, matched name first", () => {
    expect.assertions(1);
    const bundle = "var c=e=>{let o=e;return o.v},q={readA:e=>e.a,sum4:e=>e.a+e.b};";
    expect(locateSource("function readA(e) => e.a", tokensOf(bundle))).toEqual([
      bundle.indexOf("readA:") + "readA:".length,
    ]);
  });
  test("lists every identical copy of a printed source", () => {
    expect.assertions(1);
    const loop = "let s=0;for(let i=0;i<n;i++)s+=f(i)";
    const bundle = `x=()=>{${loop}},y=()=>{${loop}}`;
    const source = "function () => {\n  let s = 0;\n  for (let i = 0;i < n; i++) s += f(i);\n}";
    expect(locateSource(source, tokensOf(bundle))).toEqual([7, 7 + loop.length + 9]);
  });
  test("places nothing too short to tell apart", () => {
    expect.assertions(1);
    expect(locateSource("function () => t", tokensOf("x=()=>t,y=()=>t,z=t+1"))).toEqual([]);
  });
});

/** A .cpuprofile call frame on line 1. */
const frame = (functionName: string, url: string, columnNumber: number) => ({
  functionName,
  url,
  lineNumber: 0,
  columnNumber,
});

describe("profiles and counters", () => {
  const PROFILE: CpuProfile = {
    nodes: [
      { id: 1, callFrame: frame("(root)", "", -1), children: [2, 4] },
      { id: 2, callFrame: frame("loop", URL, 9), children: [3] },
      { id: 3, callFrame: frame("get", URL, 19) },
      { id: 4, callFrame: frame("(garbage collector)", "", -1) },
    ],
    startTime: 0,
    endTime: 4000,
    samples: [3, 3, 2, 4],
  };
  const summary = (): ReturnType<typeof profileSummary> =>
    profileSummary(PROFILE, URL, 0, (at) => at === "1:10");
  test("count self samples per function", () => {
    expect.assertions(1);
    expect(summary().rows.map(({ name, self }) => `${name} ${self}`)).toEqual([
      "get 2",
      "loop 1",
      "(garbage collector) 1",
    ]);
  });
  test("count the samples with the case's code on the stack, and their self time", () => {
    expect.assertions(2);
    expect(summary().inCase).toBe(3);
    expect(summary().caseRows.map(({ name, at }) => `${name} ${at}`)).toEqual([
      "get 1:20",
      "loop 1:10",
    ]);
  });
  test("read perf stat's CSV", () => {
    expect.assertions(1);
    const csv = [
      "# started on Thu Nov 19 04:28:18 2026",
      "",
      "858.35,msec,task-clock,858354097,100.00,,",
      "3491774775,,cycles,630092889,73.00,,",
    ].join("\n");
    expect(parsePerf(csv)).toEqual({
      "task-clock": { value: 858.35, pct: 100 },
      cycles: { value: 3_491_774_775, pct: 73 },
    });
  });
});

describe("naming functions in traces", () => {
  test("finds a function by its trace name, which the log prefixes with a minified variable", () => {
    expect.assertions(1);
    const resolve = resolver(parseV8Log(LOG.replace(",k file", ",R.Object.k file"), URL));
    expect(resolve(undefined, "Object.k")).toBe("1:50");
  });
  test("leaves a name that several functions share unresolved", () => {
    expect.assertions(1);
    const resolve = resolver(
      parseV8Log(LOG.replace(", file:///b.mjs:1:10", ",k file:///b.mjs:1:10"), URL),
    );
    expect(resolve(undefined, "k")).toBeUndefined();
  });
});

describe("passes", () => {
  test("V8 engines: tier, deopt and ic share the log pass; inline takes two", () => {
    expect.assertions(1);
    expect(passesFor("node", ["tier", "deopt", "ic", "inline"])).toEqual({
      passes: ["log", "inline", "inline-maglev"],
      problems: [],
    });
  });
  test("bun: JSC's two passes answer tier, and V8-only pieces are refused", () => {
    expect.assertions(1);
    expect(passesFor("bun", ["tier", "maps", "perf"])).toEqual({
      passes: ["jsc", "jsc-graph", "perf"],
      problems: ["maps: V8 engines only"],
    });
  });
  test("chromium: refuses JSC's pieces and perf stat, which needs a host process", () => {
    expect.assertions(1);
    expect(passesFor("chromium", ["jsc", "perf"]).problems).toEqual([
      "jsc: bun only",
      "perf: bun and node hosts only",
    ]);
  });
});

/** A two-case suite file and its entry in `dir`, built once: Bun's and terser's maps, the places. */
const buildCases = async (dir: string) => {
  const input = { entry: `${dir}/entry.ts`, root: dir };
  writeFileSync(
    `${dir}/cases.ts`,
    [
      "export const run = (want: (name: string) => boolean): number[] => {",
      "  const rows: number[] = [];",
      '  if (want("one")) {',
      "    rows.push(11);",
      '    rows.push(["one"].length);',
      "  }",
      '  if (want("two")) {',
      "    rows.push(22);",
      '    rows.push(["two"].length);',
      "  }",
      "  return rows;",
      "};",
    ].join("\n"),
  );
  writeFileSync(
    input.entry,
    'import { run } from "./cases.ts";\n(globalThis as { out?: unknown }).out = run((name) => name.length > 2);\n',
  );
  const bun = await bunBundleMapped(input);
  const terser = await secondPassMapped(bun.code, "terser");
  const spots = places({
    maps: [String(terser.map), bun.map],
    bases: [process.cwd(), dir],
    roots: [dir],
    caseName: "one",
    cases: ["one", "two"],
  });
  return {
    input,
    bun,
    spots,
    near: (text: string) => spots.where(atOffset(terser.code, terser.code.indexOf(text))),
  };
};

describe("host processes", () => {
  test("run a crashed host process again, counting the crash", async () => {
    expect.assertions(2);
    const dir = mkdtempSync(`${tmpdir()}/diag-test-`);
    try {
      // Crashes on its first run only: Bun 1.4.4 with BUN_JSC_dumpSourceAtDFGTime does, now and then
      const script = `if [ -e ${dir}/ran ]; then printf '{"rows":[["x",1,[2]]]}'; else touch ${dir}/ran; kill -SEGV $$; fi`;
      const { result, crashes } = await spawnRetried(["sh", "-c", script], {}, 10);
      expect(result.rows).toEqual([["x", 1, [2]]]);
      expect(crashes).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  test("give up after two crashes, keeping the error", async () => {
    expect.assertions(2);
    const { result, crashes } = await spawnRetried(["sh", "-c", "kill -SEGV $$"], {}, 10);
    expect(crashes).toBe(2);
    expect(result.error).toContain("(SIGSEGV)");
  });
});

describe("source maps", () => {
  let dir: string;
  let built: ReturnType<typeof buildCases>;
  beforeAll(() => {
    dir = mkdtempSync(`${tmpdir()}/diag-test-`);
    built = buildCases(dir);
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  // Characterization (Bun 1.4.4, terser, swc): a map changes no byte of the code, once Bun's
  // `//# debugId` comment is dropped
  test("leave every pipeline's bundle byte-identical to run's", async () => {
    expect.assertions(1);
    const { input, bun } = await built;
    const plain = await bunBundle(input);
    const same = await Promise.all(
      MINIFY.map(async (minify) => {
        const [mapped, run] = await Promise.all([
          secondPassMapped(bun.code, minify),
          secondPass(plain, minify),
        ]);
        return mapped.code === run;
      }),
    );
    expect(same).toEqual(MINIFY.map(() => true));
  });
  test("find the case's code: the lines naming it in quotes", async () => {
    expect.assertions(1);
    const { spots } = await built;
    expect(spots.span).toEqual({ file: "cases.ts", from: 3, to: 5 });
  });
  test("map a bundle position to its source line, in the case's code", async () => {
    expect.assertions(1);
    const { near } = await built;
    expect(near("11")).toMatchObject({
      file: "cases.ts",
      line: 4,
      text: "rows.push(11);",
      inCase: true,
      otherCase: false,
    });
  });
  test("mark a position in another case's code", async () => {
    expect.assertions(1);
    const { near } = await built;
    expect(near("22")).toMatchObject({ line: 8, inCase: false, otherCase: true });
  });
});
