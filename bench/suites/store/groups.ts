// The store suite's groups and case names (the earlier store harness's; stable: records compare by
// them). The runner runs each group in a fresh process or page per column per round; cases.ts
// implements them, in this order (a case measures in the JIT state the cases before it leave).
// Short names as that harness wrote them (adapter fields)
// oxlint-disable id-length

import type { Signal } from "stage1/src/signal.ts";
import type { Meta } from "./variants.ts";

/** A store, opaque to the cases: only the adapter's functions touch it. */
export type Store = object;

/**
 * What a suite's code calls: the column's adapter (variants/README.md) plus the form's static
 * access to keys b, c and d and writeA (form-prop.ts or form-signals.ts), bound by run.ts's entry.
 */
export interface StoreApi {
  meta: Meta;
  make4: (seed: number) => Store;
  make16: (seed: number) => Store;
  sum4: (s: Store) => number;
  sum16: (s: Store) => number;
  write4: (s: Store, v: number) => void;
  signal4: ((s: Store) => Signal<number>) | undefined;
  makePoly: (seed: number) => readonly Store[];
  readA: (s: Store) => number;
  readB: (s: Store) => number;
  /** Writes key a of any poly store (one site for four shapes; write_after's untimed pass). */
  writeA: (s: Store, v: number) => void;
  writeB: (s: Store, v: number) => void;
  writeC: (s: Store, v: number) => void;
  writeD: (s: Store, v: number) => void;
}

/** Whether to run a case (run.ts --cases, less the cases the column cannot run). */
export type CaseFilter = (name: string) => boolean;

export interface Group {
  cases: readonly string[];
}

export const GROUPS = {
  create: { cases: ["create4", "create16", "create4_after"] },
  read: { cases: ["read4", "read4_one", "read16", "read_poly", "read4_after"] },
  track: { cases: ["track4", "track16"] },
  write: {
    cases: ["write_nosub", "write_equal", "write_effect", "write_sub", "signalof", "write_after"],
  },
  batch: { cases: ["batch4"] },
  app: { cases: ["component"] },
  mem: { cases: ["mem4", "mem16"] },
} as const satisfies Record<string, Group>;

export type GroupName = keyof typeof GROUPS;
