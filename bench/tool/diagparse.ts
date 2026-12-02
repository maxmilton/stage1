// What `bench.ts diag` (diag.ts) reads, as pure functions over the text the engines print: V8's log
// (--log-code/--log-deopt/--log-ic), its inlining traces (TurboFan, Maglev, Turbolev; Node 26 and
// Chrome 158 formats), --print-opt-code, JSC's BUN_JSC_* reports, .cpuprofile files and perf stat
// CSV, plus the places: bundle positions ("line:col", 1-based as V8 prints them) mapped through the
// source maps to source lines, and whether they lie in the diagnosed case's code.

// Parsers: regexes with positional groups read best; one file check per source at setup
// oxlint-disable prefer-named-capture-group typescript/no-non-null-assertion node/no-sync
// oxlint-disable oxclippy/similar-names

import { existsSync } from "node:fs";
import { SourceMap } from "node:module";
import { resolve } from "node:path";

const tally = (counts: Record<string, number>, key: string, count = 1): void => {
  counts[key] = (counts[key] ?? 0) + count;
};

/** A record's own value under `key`, if any (records here are filled as the text is read). */
const lookup = <T>(record: Readonly<Record<string, T>>, key: string): T | undefined =>
  Object.hasOwn(record, key) ? record[key] : undefined;

/** A regex group that may not have matched. */
const group = (match: RegExpExecArray, index: number): string | undefined => match.at(index);

// ── Places ──

/** A bundle position and its source line. */
export interface Where {
  /** "line:col" in the bundle, 1-based. */
  at: string;
  /** The source file (relative to the tree it lives in), 1-based line and the trimmed line. */
  file?: string;
  line?: number;
  text?: string;
  /** Inside the diagnosed case's code; inside another case's of the same group. */
  inCase: boolean;
  otherCase: boolean;
}

// oxlint-disable-next-line oxclippy/struct-field-names -- the source map format's names
interface MapJson {
  sources: string[];
  sourcesContent?: (string | null)[];
}

export interface PlacesInput {
  /** Source maps, outermost first: the second pass's (terser/swc output -> Bun's), then Bun's. */
  maps: string[];
  /** Directories Bun's map's sources may be relative to (its cwd, the entry's): first with the file. */
  bases: string[];
  /** Trees whose files are shown relative to them, first match wins. */
  roots: string[];
  /** The diagnosed case and every case of its group. */
  caseName: string;
  cases: readonly string[];
}

interface Span {
  index: number;
  from: number;
  to: number;
}

export interface Places {
  where: (at: string) => Where;
  /** The file and lines of the case's code: where its quoted name appears first and last. */
  span?: { file: string; from: number; to: number };
}

const TEXT_MAX = 72;
const short = (text: string): string =>
  text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX - 1)}…` : text;

/** A case's code: the lines between the first and last line naming it in quotes, in one file. */
const caseSpan = (lines: string[][], caseName: string): Span | undefined => {
  const quoted = [`"${caseName}"`, `'${caseName}'`];
  let best: (Span & { hits: number }) | undefined;
  for (const [index, file] of lines.entries()) {
    const hits = file.flatMap((text, line) =>
      quoted.some((name) => text.includes(name)) ? [line + 1] : [],
    );
    if (hits.length > (best?.hits ?? 0))
      best = { index, from: hits[0], to: hits.at(-1)!, hits: hits.length };
  }
  return best;
};

// oxlint-disable-next-line oxclippy/struct-field-names -- node:module SourceMap's names
interface Entry {
  originalLine?: number;
  originalColumn?: number;
  originalSource?: string;
}

export const places = ({ maps, bases, roots, caseName, cases }: PlacesInput): Places => {
  const json = maps.map((text) => JSON.parse(text) as MapJson);
  const chain = json.map((payload) => new SourceMap(payload as never));
  const last = json.at(-1)!;
  const files = last.sources.map((source) => {
    const found = bases.map((base) => resolve(base, source)).find((file) => existsSync(file));
    return found ?? resolve(bases[0], source);
  });
  const shown = files.map((file) => {
    const root = roots.find((dir) => file.startsWith(`${dir}/`));
    return root === undefined ? file : file.slice(root.length + 1);
  });
  const lines = last.sources.map((_, index) => last.sourcesContent?.[index]?.split("\n") ?? []);
  const span = caseSpan(lines, caseName);
  const others = cases
    .filter((name) => name !== caseName)
    .map((name) => caseSpan(lines, name))
    .filter((other) => other?.index === span?.index);
  const where = (at: string): Where => {
    const [line1, col1] = at.split(":").map(Number);
    let entry: Entry = { originalLine: line1 - 1, originalColumn: col1 - 1 };
    for (const map of chain) {
      entry = map.findEntry(entry.originalLine ?? 0, entry.originalColumn ?? 0);
      if (entry.originalLine === undefined) return { at, inCase: false, otherCase: false };
    }
    const source = entry.originalSource ?? "";
    const named = last.sources.indexOf(source);
    const tail = source.replace(/^(?:\.\.\/)+/u, "");
    const index = named === -1 ? files.findIndex((file) => file.endsWith(tail)) : named;
    const line = (entry.originalLine ?? 0) + 1;
    const inside = (range?: Span): boolean =>
      range?.index === index && line >= range.from && line <= range.to;
    return {
      at,
      file: shown.at(index) ?? source,
      line,
      text: short(
        lines
          .at(index)
          ?.at(line - 1)
          ?.trim() ?? "",
      ),
      inCase: inside(span),
      otherCase: others.some((other) => inside(other)),
    };
  };
  return {
    where,
    ...(span !== undefined && { span: { file: shown[span.index], from: span.from, to: span.to } }),
  };
};

/** The bundle's "line:col" of a document position (1-based); pages: the bundle starts at `offset`. */
export const bundleAt = (line: number, col: number, offset = 0): string | undefined => {
  if (line !== 1) return `${line}:${col}`;
  return col > offset ? `1:${col - offset}` : undefined;
};

/** "line:col" (1-based) of a character offset in `text`. */
export const atOffset = (text: string, offset: number): string => {
  const before = text.slice(0, offset);
  const line = before.split("\n").length;
  return `${line}:${offset - before.lastIndexOf("\n")}`;
};

export const stripAnsi = (text: string): string =>
  // oxlint-disable-next-line no-control-regex -- the escape character is the point
  text.replaceAll(/\u001B\[[\d;]*m/gu, "");

// ── V8 log (--log-code, --log-deopt, --log-ic) ──

/** Code-creation markers: ~ Ignition, ^ Sparkplug, + Maglev, * TurboFan/Turbolev; o = OSR. */
export const TIERS: Readonly<Record<string, string>> = {
  "~": "ignition",
  "^": "sparkplug",
  "+": "maglev",
  "*": "turbofan",
};

export interface V8Fn {
  at: string;
  name: string;
  /** Code objects created per marker ("+", "o*", …; a trailing ' = context-specialized dropped). */
  codes: Record<string, number>;
  /** Optimized code objects' inlined functions ("line:col") and how often. */
  inlined: Record<string, number>;
}

export interface Deopt {
  /** The optimized function deoptimized, its code's marker, and where in the bundle it bailed. */
  fn: string;
  marker: string;
  at: string;
  kind: string;
  reason: string;
}

export interface IcSite {
  at: string;
  fn: string;
  type: string;
  /** Each transition's new state (0 . 1 ^ P N G X), in order. */
  states: string[];
  maps: number;
  keys: string[];
}

export interface V8Log {
  fns: Record<string, V8Fn>;
  deopts: Deopt[];
  ics: IcSite[];
  /** SharedFunctionInfo address (untagged) -> function ("line:col"), moves included. */
  sfis: Record<string, string>;
}

interface Code {
  start: number;
  size: number;
  fn: string;
  marker: string;
}

/** The log's state while it is read: the bundle's code objects by address, IC sites by place. */
interface LogState extends V8Log {
  url: string;
  offset: number;
  codes: Map<string, Code>;
  sites: Map<string, IcSite & { mapSet: Set<string>; keySet: Set<string> }>;
  lastHit?: Code;
}

const LOCATION = /^(?<name>.*) (?<url>\S+):(?<line>\d+):(?<col>\d+)$/u;
const DEOPT_AT = /^<(?<url>\S+):(?<line>\d+):(?<col>\d+)>$/u;

/**
 * A heap address as the log prints it: traces print tagged pointers (low bit set), zero-padded to
 * 12 digits (0x09febd495c91), the log untagged and unpadded (0x9febd495c90). Heap addresses fit a
 * double (47 bits).
 */
export const untag = (address: string): string => {
  const value = Number.parseInt(address, 16);
  return `0x${(value - (value % 2)).toString(16)}`;
};

/** The bundle code object holding `pc` (IC events name their code by pc). */
const codeAt = (state: LogState, pc: number): Code | undefined => {
  const { lastHit } = state;
  if (lastHit !== undefined && pc >= lastHit.start && pc < lastHit.start + lastHit.size)
    return lastHit;
  for (const code of state.codes.values()) {
    if (pc >= code.start && pc < code.start + code.size) {
      state.lastHit = code;
      return code;
    }
  }
  return undefined;
};

/** code-creation,JS,kind,time,address,size,"name url:line:col",sfi,marker */
const onCreation = (state: LogState, fields: string[]): void => {
  const match = fields[1] === "JS" ? LOCATION.exec(fields[6]) : null;
  if (match?.groups?.["url"] !== state.url) return;
  const at = bundleAt(Number(match.groups["line"]), Number(match.groups["col"]), state.offset);
  if (at === undefined) return;
  const marker = (fields.at(8) ?? "").replace("'", "");
  const fn = lookup(state.fns, at) ?? { at, name: match.groups["name"], codes: {}, inlined: {} };
  state.fns[at] = fn;
  tally(fn.codes, marker);
  const sfi = fields.at(7);
  if (sfi) state.sfis[untag(sfi)] = at;
  state.codes.set(fields[4], {
    start: Number(fields[4]),
    size: Number(fields[5]),
    fn: at,
    marker,
  });
};

/** code-move,from,to */
const onMove = (state: LogState, fields: string[]): void => {
  const code = state.codes.get(fields[1]);
  if (code === undefined) return;
  state.codes.delete(fields[1]);
  code.start = Number(fields[2]);
  state.codes.set(fields[2], code);
};

/** sfi-move,from,to */
const onSfiMove = (state: LogState, fields: string[]): void => {
  const at = lookup(state.sfis, untag(fields[1]));
  if (at !== undefined) state.sfis[untag(fields[2])] = at;
};

/** code-source-info,address,script,start,end,positions,inlining positions,S<sfi>S<sfi>… */
const onSourceInfo = (state: LogState, fields: string[]): void => {
  const code = state.codes.get(fields[1]);
  const inlined = fields.at(7) ?? "";
  if (code === undefined || inlined === "") return;
  const fn = state.fns[code.fn];
  for (const sfi of inlined.split("S").filter(Boolean)) {
    const callee = lookup(state.sfis, untag(sfi));
    if (callee !== undefined) tally(fn.inlined, callee);
  }
};

/** `code-deopt,time,size,code,inlining id,offset,kind,<url:line:col>,reason…` */
const onDeopt = (state: LogState, fields: string[]): void => {
  const code = state.codes.get(fields[3]);
  const where = DEOPT_AT.exec(fields.at(7) ?? "")?.groups;
  if (code === undefined || where?.["url"] !== state.url) return;
  const at = bundleAt(Number(where["line"]), Number(where["col"]), state.offset);
  if (at === undefined) return;
  state.deopts.push({
    fn: code.fn,
    marker: code.marker,
    at,
    kind: fields[6],
    reason: fields.slice(8).join(","),
  });
};

/** <Type>IC,pc,time,line,col,old state,new state,map,key,modifier,slow reason */
const onIc = (state: LogState, fields: string[]): void => {
  const [type, pc, , line, col, , next, map, key] = fields;
  const code = codeAt(state, Number(pc));
  const at = code && bundleAt(Number(line), Number(col), state.offset);
  if (code === undefined || at === undefined) return;
  let site = state.sites.get(`${at} ${type}`);
  if (site === undefined) {
    site = {
      at,
      fn: code.fn,
      type,
      states: [],
      maps: 0,
      keys: [],
      mapSet: new Set(),
      keySet: new Set(),
    };
    state.sites.set(`${at} ${type}`, site);
  }
  site.states.push(next);
  if (!/^0x0+$/u.test(map)) site.mapSet.add(map);
  if (key) site.keySet.add(key);
};

const ON: Readonly<Record<string, (state: LogState, fields: string[]) => void>> = {
  "code-creation": onCreation,
  "code-move": onMove,
  "sfi-move": onSfiMove,
  "code-source-info": onSourceInfo,
  "code-deopt": onDeopt,
};

/**
 * The log's bundle functions, deopts and IC sites. `url` names the bundle's script, `offset` where
 * the bundle starts on line 1 of its document (pages).
 */
export const parseV8Log = (text: string, url: string, offset = 0): V8Log => {
  const state: LogState = {
    url,
    offset,
    fns: {},
    deopts: [],
    ics: [],
    sfis: {},
    codes: new Map(),
    sites: new Map(),
  };
  for (const line of text.split("\n")) {
    const fields = line.split(",");
    const handler = lookup(ON, fields[0]);
    if (handler !== undefined) handler(state, fields);
    else if (fields[0].endsWith("IC") && fields.length >= 10) onIc(state, fields);
  }
  const ics = [...state.sites.values()].map((site) => ({
    at: site.at,
    fn: site.fn,
    type: site.type,
    states: site.states,
    maps: site.mapSet.size,
    keys: [...site.keySet],
  }));
  return { fns: state.fns, deopts: state.deopts, ics, sfis: state.sfis };
};

/** IC states V8's log uses, by name. */
export const IC_STATES: Readonly<Record<string, string>> = Object.fromEntries([
  ["0", "uninitialized"],
  [".", "premonomorphic"],
  ["1", "monomorphic"],
  ["^", "recompute handler"],
  ["P", "POLYMORPHIC"],
  ["N", "MEGAMORPHIC"],
  ["G", "GENERIC"],
  ["X", "no feedback"],
]);

// ── Inlining traces ──

export type Compiler = "turbofan" | "maglev" | "turbolev";

export interface Decision {
  compiler: Compiler;
  /** The callee: its SharedFunctionInfo address when printed, and its (minified) name. */
  sfi?: string;
  name: string;
  /** The function being compiled: SharedFunctionInfo address, when the trace says. */
  into?: string;
  inlined: boolean;
  reason: string;
}

const SFI = String.raw`\{?(0x[\da-f]+) <SharedFunctionInfo ?([^>]*)>\}?`;
const TF_INLINING = new RegExp(String.raw`Inlining 0x[\da-f]+ ${SFI} into 0x[\da-f]+ ${SFI}`, "u");
const TF_BUDGET = /Budget used: (\d+)\/(\d+) -- \d+ candidate/u;
const TF_CANDIDATE = /- candidate: \w+ node #(\d+)/u;
const TF_TARGET = new RegExp(
  String.raw`- target: 0x[\da-f]+ ${SFI}, bytecode size: (\d+)(?:, existing opt code's inlined bytecode size: (\d+))?`,
  "u",
);
/**
 * Chrome 158: [ML:id] / [TLV:id] ⚡ INLINE name reason, ✅ INLINE name, ❌ SKIP name reason; the
 * name is padded to 30 columns (one space past them) and holds a space only as an accessor's
 * ("get a").
 */
const ML_LINE =
  /^\[(ML|TLV):(\d+)\]\s+(?:⚡|✅|❌)\s+(INLINE|SKIP)\s+((?:get |set )?\S+)\s*(.*?)\s*$/u;
const ML_INTO = new RegExp(String.raw`Functions inlined into ${SFI}`, "u");
/** Node 26: "== Inlining 0x… <SharedFunctionInfo name>", "cannot inline 0x… {…}: reason". */
const NODE_INLINING = new RegExp(String.raw`^== Inlining ${SFI}`, "u");
const NODE_CANNOT = new RegExp(String.raw`^\s+cannot inline 0x[\da-f]+ ${SFI}: (.*)$`, "u");
const COMPILING = /^\[compiling method .*\(sfi = (0x[\da-f]+)\)> \(target (MAGLEV|TURBOFAN_JS)\)/u;

interface Candidate {
  node: string;
  sfi: string;
  name: string;
  size: number;
  existing?: number;
}

/** A TurboFan "Budget used" round: the call sites still waiting, at the trace line it starts. */
interface Round {
  line: number;
  used: number;
  total: number;
  candidates: Candidate[];
}

interface Inlining {
  line: number;
  sfi: string;
  into: string;
  used?: boolean;
}

/** V8's --reserve-inline-budget-scale-factor (Node 26, Chrome 158): a candidate's size × 1.2. */
const RESERVE = 1.2;

/** Why TurboFan dropped a candidate in a round at `used` of `total` (the budget, if it explains it). */
const budgetReason = (round: Round, { size, existing }: Candidate): string => {
  const need = Math.round((size + (existing ?? 0)) * RESERVE);
  const parts = `size ${size}${existing === undefined ? "" : ` + existing opt code ${existing}`}, ×${RESERVE}`;
  const at = `at ${round.used}/${round.total} (+${need}: ${parts})`;
  return round.used + need > round.total
    ? `over the cumulative budget ${at}`
    : `dropped within the budget ${at}: its call site went away or could not be inlined`;
};

/** How far ahead a round's successor may print: other compiles' rounds interleave with it. */
const WINDOW = 16;

const siteKey = ({ node, sfi }: Candidate): string => `${node}#${sfi}`;

/**
 * The round's successor in its compile, if any: within WINDOW, at no lower budget (a compile's only
 * grows) and no other round's successor, the round that still lists most of its call sites.
 * Concurrent compiles of similar code share node ids, so one shared site is not enough.
 */
const successor = (rounds: Round[], index: number, claimed: Set<number>): number => {
  const round = rounds[index];
  const keys = new Set(round.candidates.map(siteKey));
  const end = Math.min(rounds.length, index + 1 + WINDOW);
  let best = -1;
  let most = 0;
  for (let later = index + 1; later < end; later++) {
    const { candidates, used } = rounds[later];
    const shared = candidates.filter((candidate) => keys.has(siteKey(candidate)));
    if (!claimed.has(later) && used >= round.used && shared.length > most) {
      best = later;
      most = shared.length;
    }
  }
  return best;
};

/**
 * TurboFan's dropped call sites. Each round of one compile lists the call sites (JSCall nodes)
 * still waiting, skips those over the cumulative budget and inlines one, so a site missing from
 * the compile's next round was inlined (an "Inlining" line follows the round) or dropped.
 * Concurrent compiles interleave their rounds (and V8's default concurrency must stay: tracing
 * with fewer compile threads changes what tiers up when), so a round's successor is the next
 * round within WINDOW that still lists one of its sites, and a compile is a chain of successors;
 * its function is the one its picks were inlined into.
 */
const dropped = (rounds: Round[], inlinings: Inlining[]): Decision[] => {
  const chain = rounds.map((_, index) => index);
  const into = new Map<number, string>();
  const claimed = new Set<number>();
  const gone = rounds.map((round, index) => {
    const next = successor(rounds, index, claimed);
    claimed.add(next);
    const after = next === -1 ? undefined : rounds[next];
    if (after !== undefined) chain[next] = chain[index];
    const kept = new Set(after?.candidates.map(siteKey));
    const missing = round.candidates.filter((candidate) => !kept.has(siteKey(candidate)));
    // The round's pick: the first unused inlining of a missing site before the successor prints
    const pick = inlinings.find(
      (inlining) =>
        !(inlining.used ?? false)
        && inlining.line > round.line
        && (after === undefined || inlining.line < after.line)
        && missing.some((candidate) => candidate.sfi === inlining.sfi),
    );
    if (pick === undefined) return { missing, budget: round };
    pick.used = true;
    into.set(chain[index], pick.into);
    const picked = missing.findIndex((candidate) => candidate.sfi === pick.sfi);
    // No successor after a pick: V8 decided the rest in a round the trace lost, with the pick's
    // bytecode added, if the pick fit (else it was another compile's)
    const { size, existing } = missing[picked];
    const fits = round.used + Math.round((size + (existing ?? 0)) * RESERVE) <= round.total;
    const used = round.used + (after === undefined && fits ? size : 0);
    return {
      missing: missing.filter((_, at) => at !== picked),
      budget: { ...round, used },
    };
  });
  return gone.flatMap(({ missing, budget }, index) =>
    missing.map((candidate) => {
      const target = into.get(chain[index]);
      return {
        compiler: "turbofan" as const,
        sfi: candidate.sfi,
        name: candidate.name,
        ...(target !== undefined && { into: target }),
        inlined: false,
        reason: budgetReason(budget, candidate),
      };
    }),
  );
};

/** The trace's state while it is read. */
interface TraceState {
  top: Compiler;
  decisions: Decision[];
  rounds: Round[];
  inlinings: Inlining[];
  /** Chrome 158: the trace's id per compiled function, and that function once a tree names it. */
  groups: Map<string, Decision[]>;
  lastGroup?: string;
  /** Node: the compile the Maglev-format lines that follow belong to. */
  compiling?: { sfi: string; compiler: Compiler };
  /** TurboFan: the JSCall node of the candidate whose targets follow. */
  candidate: string;
}

type OnLine = (state: TraceState, match: RegExpExecArray, line: number) => void;

const TRACE: readonly [RegExp, OnLine][] = [
  [
    TF_INLINING,
    (state, [, sfi, name, into], line) => {
      state.inlinings.push({ line, sfi, into });
      state.decisions.push({ compiler: "turbofan", sfi, name, into, inlined: true, reason: "" });
    },
  ],
  [
    TF_BUDGET,
    (state, [, used, total], line) => {
      state.rounds.push({ line, used: Number(used), total: Number(total), candidates: [] });
    },
  ],
  [
    // A polymorphic site lists several targets: the node's first one stands for it
    TF_CANDIDATE,
    (state, [, node]) => {
      state.candidate = node;
    },
  ],
  [
    TF_TARGET,
    (state, match) => {
      const [, sfi, name, size] = match;
      const existing = group(match, 4);
      const round = state.rounds.at(-1);
      if (round === undefined || round.candidates.some(({ node }) => node === state.candidate))
        return;
      round.candidates.push({
        node: state.candidate,
        sfi,
        name,
        size: Number(size),
        ...(existing !== undefined && { existing: Number(existing) }),
      });
    },
  ],
  [
    ML_LINE,
    (state, match) => {
      const [, tier, id, verb, name] = match;
      const decision: Decision = {
        compiler: tier === "TLV" ? "turbolev" : "maglev",
        name,
        inlined: verb === "INLINE",
        reason: group(match, 5) ?? "",
      };
      state.decisions.push(decision);
      state.lastGroup = `${tier}:${id}`;
      state.groups.set(state.lastGroup, [...(state.groups.get(state.lastGroup) ?? []), decision]);
    },
  ],
  [
    // The tree follows its compile's decisions: they were inlined into this function
    ML_INTO,
    (state, [, sfi]) => {
      const members =
        state.lastGroup === undefined ? [] : (state.groups.get(state.lastGroup) ?? []);
      for (const decision of members) decision.into ??= sfi;
      delete state.lastGroup;
    },
  ],
  [
    // TurboFan engines: node's Maglev-format lines are all Maglev's
    COMPILING,
    (state, [, sfi, target]) => {
      const compiler = target === "MAGLEV" ? "maglev" : state.top;
      if (state.top === "turbolev" || compiler === "maglev") state.compiling = { sfi, compiler };
    },
  ],
  [
    NODE_INLINING,
    (state, [, sfi, name]) => {
      state.decisions.push({
        compiler: state.compiling?.compiler ?? "maglev",
        sfi,
        name,
        ...(state.compiling && { into: state.compiling.sfi }),
        inlined: true,
        reason: "",
      });
    },
  ],
  [
    NODE_CANNOT,
    (state, [, sfi, name, reason]) => {
      state.decisions.push({
        compiler: state.compiling?.compiler ?? "maglev",
        sfi,
        name,
        ...(state.compiling && { into: state.compiling.sfi }),
        inlined: false,
        reason,
      });
    },
  ],
];

/**
 * Every inlining decision the traces print. `top` is the engine's optimizing compiler: node prints
 * Maglev's and Turbolev's decisions in one format, told apart by the compile they follow.
 */
export const parseInlining = (raw: string, top: Compiler = "turbofan"): Decision[] => {
  const state: TraceState = {
    top,
    decisions: [],
    rounds: [],
    inlinings: [],
    groups: new Map(),
    candidate: "",
  };
  for (const [index, line] of stripAnsi(raw).split("\n").entries()) {
    for (const [pattern, onLine] of TRACE) {
      const match = pattern.exec(line);
      if (match !== null) {
        onLine(state, match, index);
        break;
      }
    }
  }
  return [...state.decisions, ...dropped(state.rounds, state.inlinings)];
};

// ── Optimized code (--print-opt-code) ──

export interface OptCode {
  name: string;
  kind: string;
  compiler: string;
  /** The function's start: a character offset in its script. */
  position: number;
  size: number;
  /** Builtins and stubs the code calls, and how often. */
  calls: Record<string, number>;
  text: string;
}

export const parseOptCode = (raw: string): OptCode[] =>
  [...raw.matchAll(/^--- Optimized code ---\n([\s\S]*?)^--- End code ---$/gmu)].map(
    ([text, body]) => {
      const field = (name: string): string =>
        new RegExp(`^${name} = (.*)$`, "mu").exec(body)?.[1] ?? "";
      const calls: Record<string, number> = {};
      // "call 0x7f7621de5840  (KeyedLoadICTrampoline_Megamorphic)    ;; near builtin entry"
      for (const [, callee] of body.matchAll(/\bcall 0x[\da-f]+\s+\(([\w.]+)\)/gu))
        tally(calls, callee);
      return {
        name: field("name"),
        kind: field("kind"),
        compiler: field("compiler"),
        position: Number(field("source_position")),
        size: Number(/^Instructions \(size = (\d+)\)/mu.exec(body)?.[1] ?? 0),
        calls,
        text,
      };
    },
  );

// ── JSC (BUN_JSC_reportCompileTimes, printEachOSRExit, dumpSourceAtDFGTime;
//    dumpGraphAfterParsing in a pass of its own) ──

export interface JscFn {
  /** JSC's "name#hash" (the minified name; a hash of the source, so identical copies share it). */
  id: string;
  /** Which of the functions sharing `id` (1, 2, … in the order they first compiled). */
  instance: number;
  /** Compiles per tier: Baseline, DFG, FTL, FTLForOSREntry. */
  compiles: Record<string, number>;
  /** OSR exits: "FTL bc#189 BadCache" -> count. */
  exits: Record<string, number>;
  /** Functions inlined into it, from the source dump: "DFG callee#hash" -> count. */
  inlines: Record<string, number>;
  /**
   * DFG graphs dumped (one per DFG, FTL and OSR-entry compile), and the last one's access and call
   * nodes.
   */
  graphs: number;
  nodes: Record<string, number>;
  /** Its source as JSC prints it (Bun's loader re-prints the bundle: not byte-identical). */
  source?: string;
}

/** name#hash, then the bracket's addresses: the last one is the same in every tier of one function. */
const JSC_ID = String.raw`([\w$]*#\w+):\[(0x[\da-f]+(?:->0x[\da-f]+)*), (\w+)`;
const JSC_LINES: readonly [RegExp, (fn: JscFn, match: RegExpExecArray) => void][] = [
  [
    new RegExp(String.raw`^Optimized ${JSC_ID}[^\]]*\] using (\w+)`, "u"),
    (fn, match) => {
      tally(fn.compiles, match[4]);
    },
  ],
  [
    new RegExp(
      String.raw`^Speculation failure in ${JSC_ID}[^\]]*\] @ exit #\d+ \((bc#\d+), (\w+)\)`,
      "u",
    ),
    (fn, match) => {
      const [kind, bc, why] = match.slice(3);
      tally(fn.exits, `${kind.replace(/Function\w*$/u, "")} ${bc} ${why}`);
    },
  ],
];
/** Access and call nodes worth counting in a graph after parsing. */
const NODE =
  /\t((?:Get|Put|In)By(?:Val|Id|Offset)\w*|Multi(?:Get|Put)ByOffset|CheckIdent|GetClosureVar|(?:Direct)?(?:Tail)?Call\w*|Construct\w*)\(/u;

/** The functions JSC's reports name, one per instance. */
export const parseJsc = (raw: string): JscFn[] => {
  const byKey = new Map<string, JscFn>();
  const instances = new Map<string, number>();
  const fn = (id: string, addresses: string): JscFn => {
    const key = `${id} ${addresses.split("->").at(-1)}`;
    let found = byKey.get(key);
    if (found === undefined) {
      const instance = (instances.get(id) ?? 0) + 1;
      instances.set(id, instance);
      found = { id, instance, compiles: {}, exits: {}, inlines: {}, graphs: 0, nodes: {} };
      byKey.set(key, found);
    }
    return found;
  };
  let graph: JscFn | undefined;
  for (const line of raw.split("\n")) {
    const header = new RegExp(String.raw`: DFG for ${JSC_ID}`, "u").exec(line);
    const node = NODE.exec(line)?.[1];
    if (header !== null) {
      graph = fn(header[1], header[2]);
      graph.graphs++;
      graph.nodes = {};
    } else if (node !== undefined && graph !== undefined) tally(graph.nodes, node);
    for (const [pattern, onLine] of JSC_LINES) {
      const match = pattern.exec(line);
      if (match !== null) onLine(fn(match[1], match[2]), match);
    }
  }
  const dump = new RegExp(
    String.raw`^\[\d+\] (?:Compiled|Inlined) ${JSC_ID}[^\n]*\n'''([\s\S]*?)'''`,
    "gmu",
  );
  for (const [, id, addresses, , source] of raw.matchAll(dump)) fn(id, addresses).source ??= source;
  const inlined = new RegExp(
    String.raw`^\[\d+\] Inlined ([\w$]*#\w+):\[[^\]]*\] at ${JSC_ID}`,
    "gmu",
  );
  for (const [, callee, id, addresses, kind] of raw.matchAll(inlined))
    tally(fn(id, addresses).inlines, `${kind.replace(/Function\w*$/u, "")} ${callee}`);
  return [...byKey.values()];
};

const TOKEN = /[A-Za-z_$][\w$]*|\d+(?:\.\d+)?/gu;
export type Tokens = [token: string, offset: number][];
export const tokensOf = (text: string): Tokens =>
  [...text.matchAll(TOKEN)].map((match) => [match[0], match.index]);

/** Fewer tokens than this, or more matches than COPIES: too ambiguous to place. */
const MIN_TOKENS = 3;
const COPIES = 8;

/** The bundle token indices where `want` matches longest; none when too ambiguous. */
const longestMatch = (want: string[], bundle: Tokens): number[] => {
  if (want.length < MIN_TOKENS) return [];
  let found = bundle.flatMap(([token], index) => (token === want[0] ? [index] : []));
  for (let step = 1; step < want.length && found.length > 1; step++) {
    const next = found.filter((index) => bundle.at(index + step)?.[0] === want[step]);
    if (next.length === 0) break;
    found = next;
  }
  return found.length > COPIES ? [] : found;
};

/**
 * Where JSC's printed source of a function ("function name(params) => body") starts in the bundle:
 * the offsets whose identifier and number tokens match it longest (Bun's loader re-prints the
 * bundle, so the text differs but the tokens mostly do not). The name usually precedes the function
 * in the bundle (`c=e=>…`, `readA:e=>e.a`): tried first, then without it; either way the offset is
 * the function's own first token (a name can sit where a minifier moved it, as an object key).
 * Several offsets: identical copies.
 */
export const locateSource = (source: string, bundle: Tokens): number[] => {
  const body = source.replace(/^function\s*/u, "");
  const tokens = tokensOf(body).map(([token]) => token);
  const named = /^[\w$]+\s*\(/u.test(body);
  const withName = named ? longestMatch(tokens, bundle).map((index) => index + 1) : [];
  const found = withName.length > 0 ? withName : longestMatch(tokens.slice(named ? 1 : 0), bundle);
  return found.map((index) => bundle[index][1]);
};

// ── CPU profiles (.cpuprofile: node --cpu-prof, bun --cpu-prof, Chrome's Profiler domain) ──

interface ProfileNode {
  id: number;
  callFrame: { functionName: string; url: string; lineNumber: number; columnNumber: number };
  children?: number[];
}
export interface CpuProfile {
  nodes: ProfileNode[];
  startTime: number;
  endTime: number;
  samples: number[];
}

export interface ProfileRow {
  name: string;
  /** The function's bundle position; url: its script (not the bundle) or "" for V8's own entries. */
  at?: string;
  url: string;
  self: number;
}

export interface ProfileSummary {
  samples: number;
  ms: number;
  rows: ProfileRow[];
  /** Samples with a frame of the case's code on the stack, and their self rows. */
  inCase: number;
  caseRows: ProfileRow[];
}

const addRow = (rows: Map<string, ProfileRow>, node: ProfileNode, at?: string): void => {
  const key = `${node.callFrame.functionName} ${at ?? node.callFrame.url}`;
  const row = rows.get(key) ?? {
    name: node.callFrame.functionName,
    ...(at !== undefined && { at }),
    url: node.callFrame.url,
    self: 0,
  };
  row.self++;
  rows.set(key, row);
};

const bySelf = (rows: Map<string, ProfileRow>): ProfileRow[] =>
  [...rows.values()].toSorted((left, right) => right.self - left.self);

/** Self samples per function; `inCase` tells a bundle position of the case's code. */
export const profileSummary = (
  profile: CpuProfile,
  url: string,
  offset: number,
  inCase: (at: string) => boolean,
): ProfileSummary => {
  const parent = new Map<number, number>();
  const byId = new Map(profile.nodes.map((node) => [node.id, node]));
  for (const node of profile.nodes)
    for (const child of node.children ?? []) parent.set(child, node.id);
  const atOf = (node: ProfileNode): string | undefined =>
    node.callFrame.url === url
      ? bundleAt(node.callFrame.lineNumber + 1, node.callFrame.columnNumber + 1, offset)
      : undefined;
  const caseNode = new Map<number, boolean>();
  const isCase = (id: number): boolean => {
    let known = caseNode.get(id);
    if (known === undefined) {
      const at = atOf(byId.get(id)!);
      const up = parent.get(id);
      known = (at !== undefined && inCase(at)) || (up !== undefined && isCase(up));
      caseNode.set(id, known);
    }
    return known;
  };
  const rows = new Map<string, ProfileRow>();
  const caseRows = new Map<string, ProfileRow>();
  let inCaseSamples = 0;
  for (const id of profile.samples) {
    const node = byId.get(id)!;
    const at = atOf(node);
    addRow(rows, node, at);
    if (isCase(id)) {
      inCaseSamples++;
      addRow(caseRows, node, at);
    }
  }
  return {
    samples: profile.samples.length,
    ms: (profile.endTime - profile.startTime) / 1000,
    rows: bySelf(rows),
    inCase: inCaseSamples,
    caseRows: bySelf(caseRows),
  };
};

// ── perf stat -x, ──

export interface PerfCount {
  value: number;
  /** How much of the run the counter was scheduled (multiplexed counters are scaled), %. */
  pct: number;
}

export const parsePerf = (csv: string): Record<string, PerfCount> => {
  const counts: Record<string, PerfCount> = {};
  for (const line of csv.split("\n").filter((text) => text.trim() && !text.startsWith("#"))) {
    const [value, , event, , pct] = line.split(",");
    if (event) counts[event] = { value: Number(value), pct: Number(pct) };
  }
  return counts;
};
