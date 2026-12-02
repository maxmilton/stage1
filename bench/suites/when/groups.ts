// The when suite's groups and case names (stable: records compare by them). The runner runs each
// group in a fresh process or page per column per round; cases.ts implements them, in this order
// (a case measures in the JIT state the cases before it leave).
//
// Names: `now_1000` 1000 conditions made on a signal that already holds (made and called: ns per
// observer); `later_1000` 1000 made on one signal, then the write that satisfies them all;
// `cycle` one condition made, satisfied by a write, its handle disposed; `wait10` the same with 10
// writes that leave it false first; `cancel` one made and disposed, never satisfied; `after1_k64`
// 64 writes to a signal one satisfied condition read (ns per write); `and3` a three-signal
// short circuit; `chain2` a condition on a computed of a computed; `scope8` 8 pending conditions
// whose scope is disposed (ns per observer); `*_owned` a case made inside a scope's body (the
// columns that restore the caller's owner take their owned path); `mem_*` bytes per observer.

/** A signal or computed of the column's tier, opaque to the cases. */
export type Source = object;
/** What the column's when or whenSource returns, for its drop; undefined when it made no node. */
export type Handle = object | undefined;

export interface Meta {
  /** The tier the column runs on: lite has no computeds, scopes or tracking. */
  tier: "stage1" | "lite";
  /** `predicate`: `when(predicate, fn)` tracks any reads; `source`: one signal's value only. */
  form: "predicate" | "source";
}

/** The column's adapter (variants/README.md), bound by suite.ts's entry. */
export interface WhenApi {
  meta: Meta;
  signal: (value: number) => Source;
  get: (source: Source) => number;
  set: (signal: Source, value: number) => void;
  /** stage1: a computed; undefined on lite. */
  computed: ((fn: () => number) => Source) | undefined;
  /** stage1: a scope running `fn` (`*_owned`, scope8); undefined on lite. */
  scope: ((fn: () => void) => object) | undefined;
  /** Predicate form: calls `fn` once, the first time `predicate` holds; undefined otherwise. */
  when: ((predicate: () => boolean, fn: () => void) => Handle) | undefined;
  /** Every column: calls `fn` once, the first time `test` holds for `source`'s value. */
  whenSource: (source: Source, test: (value: number) => boolean, fn: () => void) => Handle;
  /** Disposes a handle (or a computed or scope of the tier). */
  drop: (handle: object) => void;
}

/** Whether to run a case (run.ts --cases, less the cases the column cannot run). */
export type CaseFilter = (name: string) => boolean;

export const GROUPS = {
  once: { cases: ["now_1000", "later_1000", "cycle", "wait10", "cancel", "after1_k64"] },
  multi: { cases: ["and3", "chain2", "scope8"] },
  owned: { cases: ["now_owned_1000", "cycle_owned"] },
  mem: { cases: ["mem_pending", "mem_done"] },
} as const satisfies Record<string, { cases: readonly string[] }>;

/** Cases that need `when(predicate, fn)`: n/a for the source form. */
const PREDICATE_CASES: readonly string[] = ["and3", "chain2"];
/** Cases that need stage1's scopes or computeds: n/a on lite. */
const STAGE1_CASES: readonly string[] = [...GROUPS.multi.cases, ...GROUPS.owned.cases];

/** The cases the column cannot run, from its meta. */
export const unrunnable = (meta: Meta): ReadonlySet<string> =>
  new Set([
    ...(meta.form === "source" ? PREDICATE_CASES : []),
    ...(meta.tier === "lite" ? STAGE1_CASES : []),
  ]);
