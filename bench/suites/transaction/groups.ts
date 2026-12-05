// The transaction suite's groups and case names (stable: records compare by them). The runner runs
// each group in a fresh process or page per column per round; cases.ts implements them, in this
// order (a case measures in the JIT state the cases before it leave).

import type { Signal } from "stage1/src/signal.ts";

/** What a variant says about itself (variants/README.md). */
export interface Meta {
  /** The core the variant's transaction publishes through. */
  tier: "stage1" | "lite";
  /** Writes wait for the callback's return (false: `tx.set` writes at once). */
  staged: boolean;
  /** A throw leaves the signals as they were (false: the writes stay). */
  rollback: boolean;
  /** The handle takes `errdefer` (a `transact` handle): the errdefer group runs (else it is n/a). */
  errdefer?: boolean;
}

/** A transaction's handle, as the cases use it. */
export interface Tx {
  get: <T>(source: Signal<T>) => T;
  set: <T>(signal: Signal<T>, value: T) => void;
  transaction: <R>(fn: (tx: Tx) => R) => R;
}

/** A `transact` handle, as the errdefer group uses it. */
export interface ErrdeferTx extends Tx {
  errdefer: (fn: (error: unknown) => void) => void;
  transaction: <R>(fn: (tx: ErrdeferTx) => R) => R;
}

/** The variant's adapter (variants/README.md), bound by suite.ts's entry. */
export interface TxApi {
  meta: Meta;
  transaction: <R>(fn: (tx: Tx) => R) => R;
  /** The tier's `signal`. */
  signal: <T>(value: T) => Signal<T>;
  /**
   * Calls `fn` with each value of `source` (stage1: `effect`; lite: `sub`); returns its
   * disposal.
   */
  watch: <T>(source: Signal<T>, fn: (value: T) => void) => () => void;
}

/** Cases that need stage1's effects or computeds: n/a on lite columns. */
export const STAGE1_ONLY: readonly string[] = ["pub_shared_8", "pub_diamond"];

export const GROUPS = {
  stage: { cases: ["write_1", "write_8", "write_32", "rmw_8", "read_8", "abort_8", "abort_early"] },
  nest: { cases: ["nest_ok_8", "nest_abort_8", "siblings_16", "deep_8"] },
  publish: {
    cases: [
      "pub_one",
      "pub_each_8",
      "pub_shared_8",
      "pub_diamond",
      "repeat_128",
      "repeat_1024_fan32",
    ],
  },
  scale: { cases: ["write_128", "write_1024"] },
  errdefer: { cases: ["ed_ok_1", "ed_ok_8", "ed_abort_8", "ed_nest_abort_8"] },
} as const satisfies Record<string, { cases: readonly string[] }>;
