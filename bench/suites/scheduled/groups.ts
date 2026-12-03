// The scheduled suite's groups and case names (stable: records compare by them). The runner runs
// each group in a fresh process or page per column per round; cases.ts implements them, in this
// order (a case measures in the JIT state the cases before it leave).
//
// Names: `d<D>_k<K>` one runner observing D signals, K writes then the scheduler's drain (one op);
// `comp4` its dependencies are computeds; `batch16` the K writes in one batch; `fn2000` fn folds its sum
// 2000 times (`subfn2000`: the subscription's fn); `dyn` fn reads a flag, then one of two signals; `nest`
// each fn run makes 4 effects; `fan256` / `subfan256` 256 subscribers to one signal; `create_*` /
// `dispose_*` ns per runner; `mem_*` bytes per runner.

/** A signal or computed of the column's tier, opaque to the cases. */
export type Sig = object;
/** What the column's observe or observeSub returns, for its drop. */
export type Handle = object;
export type Scheduler = (run: () => void) => unknown;

export interface Meta {
  /** The tier the column runs on: the effect cases (EFFECT_CASES) are n/a on lite. */
  tier: "stage1" | "lite";
}

/** The column's adapter (variants/README.md), bound by suite.ts's entry. */
export interface ScheduledApi {
  meta: Meta;
  signal: (value: number) => Sig;
  get: (sig: Sig) => number;
  set: (sig: Sig, value: number) => void;
  batch: (fn: () => void) => void;
  /** stage1: a computed; undefined on lite. */
  computed: ((fn: () => number) => Sig) | undefined;
  /** stage1: a plain effect (nest_k8's children); undefined on lite. */
  effect: ((fn: () => void) => Handle) | undefined;
  /**
   * One effect running `fn` (which reads the supplied dependencies) in the column's form; undefined
   * on lite.
   */
  observe: ((fn: () => void, schedule: Scheduler, deps: readonly Sig[]) => Handle) | undefined;
  /** One subscription to `source` calling `fn` with its value in the column's form. */
  observeSub: (source: Sig, fn: (value: number) => void, schedule: Scheduler) => Handle;
  drop: (handle: Handle) => void;
}

/** Whether to run a case (run.ts --cases, less the cases the column cannot run). */
export type Want = (name: string) => boolean;

export interface Group {
  cases: readonly string[];
}

export const SUITES = {
  window: {
    cases: [
      "d1_k1",
      "d4_k8",
      "d16_k64",
      "d64_k64",
      "comp4_k64",
      "batch16_k64",
      "fn2000_k8",
      "dyn_k8",
      "nest_k8",
    ],
  },
  fanout: { cases: ["fan256_k1", "fan256_k64"] },
  sub: {
    cases: ["sub_k1", "sub_k64", "sub_k1024", "subfan256_k1", "subfan256_k64", "subfn2000_k8"],
  },
  life: { cases: ["create_effect", "dispose_effect", "create_sub", "dispose_sub"] },
  mem: { cases: ["mem_effect", "mem_sub"] },
} as const satisfies Record<string, Group>;

/** Cases that need effects (`observe`): n/a when meta.tier is "lite". */
export const EFFECT_CASES: ReadonlySet<string> = new Set([
  ...SUITES.window.cases,
  ...SUITES.fanout.cases,
  "create_effect",
  "dispose_effect",
  "mem_effect",
]);
