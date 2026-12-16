// The tiers suite's groups and case names (stable: records compare by them). cases.ts runs each
// group's cases in this order (a case measures in the JIT state the ones before it leave), so a
// case n/a on ultralite comes last in its group: every case ultralite runs then has the same cases
// before it on every tier. Units: `get*`/`set_*` ns per call, `chain8`/`self_clamp` per head write,
// `batch_*` per batch, `create_*`/`dispose_*`/`rows_create*`/`rows_clear` per item, the other ui and
// rows cases per user action (README.md); `mem_*` bytes per item.

declare const held: unique symbol;

/** A tier's signal, opaque to the cases; `T` is the value it holds (type only). */
export interface Source<T = unknown> {
  readonly [held]?: T;
}
export type Handle = object;

/** The API every tier shares, plus `batch` where the tier has one (variants/*.ts). */
export interface TierApi {
  signal: <T>(value: T) => Source<T>;
  get: <T>(source: Source<T>) => T;
  set: <T>(signal: Source<T>, value: T) => void;
  sub: <T>(source: Source<T>, fn: (value: T) => void) => Handle;
  dispose: (handle: Handle) => void;
  /** Undefined on ultralite (no batch): its cases are n/a there. */
  batch: ((fn: () => void) => void) | undefined;
}

export const GROUPS = {
  rw: {
    cases: ["get", "set_idle", "set_sub", "set_many64", "set_equal", "set_sub_fresh", "set_fan16"],
  },
  scale: { cases: ["get_16k", "set_many_16k"] },
  cascade: { cases: ["chain8", "self_clamp"] },
  batch: { cases: ["batch_k16", "batch_many16"] },
  life: { cases: ["create_signal", "create_sub", "dispose_sub"] },
  shared: { cases: ["create_sub_shared", "dispose_sub_shared"] },
  ui: { cases: ["component8", "input", "toggle", "counter"] },
  rows: {
    cases: ["rows_create", "rows_update10th", "rows_select", "rows_clear", "rows_create10k"],
  },
  app: { cases: ["cart_quantity", "seat_feed", "detail_select"] },
  mem: { cases: ["mem_signal", "mem_sub"] },
} as const;

/** n/a where the variant exports no `batch`. */
export const BATCH_CASES: readonly string[] = GROUPS.batch.cases;
/** n/a where the variant holds one subscription per signal (`singleSub`). */
export const MULTI_SUB_CASES: readonly string[] = ["set_fan16", ...GROUPS.shared.cases];
