// The lease suite's groups and case names (stable: records compare by them). The runner runs each
// group in a fresh process or page per column per round; cases.ts implements them, in this order
// (a case measures in the JIT state the cases before it leave).

import type { Scope } from "stage1/src/signal.ts";

/** What a column says about itself (variants/README.md). */
export interface Meta {
  /** Acquisitions share one generation (false: each acquisition starts its own). */
  shared: boolean;
}

/** A lease's acquire: every call returns the release of that acquisition. */
export type Acquire = () => () => void;

/** The column's adapter (variants/README.md), bound by suite.ts's entry. */
export interface LeaseApi {
  meta: Meta;
  lease: (start: () => () => void) => Acquire;
  // oxlint-disable-next-line typescript/no-invalid-void-type -- scope()'s own init type
  leaseScope: (provider: Scope, init: () => void | (() => void)) => Acquire;
}

/** Whether to run a case (run.ts --cases, less the cases the column cannot run). */
export type CaseFilter = (name: string) => boolean;

export const GROUPS = {
  hot: { cases: ["acquire_running", "cycle", "cycle_1024"] },
  consumer: { cases: ["consumer_defer", "consumer_scope", "concurrent256"] },
  generation: { cases: ["generation", "shared_m100"] },
  mem: { cases: ["mem_consumer"] },
} as const satisfies Record<string, { cases: readonly string[] }>;
