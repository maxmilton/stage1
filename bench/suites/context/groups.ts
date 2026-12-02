// The context suite's groups and case names (stable: records compare by them). The runner runs each
// group in a fresh process or page per column per round; cases.ts implements them, in this order
// (a case measures in the JIT state the cases before it leave).
//
// Names: lookups from the current owner (`self`), its owner (`parent`), 8 or 64 owners up
// (`up8`, `up64`), with no provider on the way (`miss8`; `empty8`: none anywhere), an explicit
// undefined on the parent (`undef`), the nearest of two (`shadow`), 99 other keys on every owner
// (`keys100`); `w<N>_<pos>` from a child of a providing owner with N children, `oldest100_x4` 4
// owners up, each the oldest of 100; `mount*`, `rows1000`, `replace`, `rerun`, `subcall` provider
// work; `mem_provide` bytes per providing owner.

/** A context key, opaque to the cases. */
export type Key = object;

/** What a column says about itself (variants/README.md). */
export interface Meta {
  /** Resolves through owners: false for `none`, whose lookup and width cases are n/a. */
  lookup: boolean;
}

/** The column's adapter (variants/README.md), bound by suite.ts's entry. */
export interface ContextApi {
  meta: Meta;
  context: () => Key;
  /** Registers `value` for `key` on the current owner. */
  provide: (key: Key, value: unknown) => void;
  /** The value of the nearest owner, from the current one up, that registered one for `key`. */
  inject: (key: Key) => unknown;
}

/** Whether to run a case (run.ts --cases, less the cases the column cannot run). */
export type CaseFilter = (name: string) => boolean;

export const GROUPS = {
  lookup: {
    cases: ["self", "parent", "up8", "up64", "miss8", "empty8", "undef", "shadow", "keys100"],
  },
  width: {
    cases: [
      "w10_oldest",
      "w100_oldest",
      "w1000_middle",
      "w1000_oldest",
      "w10000_oldest",
      "oldest100_x4",
    ],
  },
  provide: { cases: ["mount", "mount_10keys", "rows1000", "replace", "rerun", "subcall"] },
  mem: { cases: ["mem_provide"] },
} as const satisfies Record<string, { cases: readonly string[] }>;

/** Cases that resolve a value: n/a when meta.lookup is false. */
export const LOOKUP_CASES: ReadonlySet<string> = new Set([
  ...GROUPS.lookup.cases,
  ...GROUPS.width.cases,
]);
