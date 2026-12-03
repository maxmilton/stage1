// The cold suite's groups and case names (stable: records compare by them). The runner runs each
// group in a fresh process or page per column per round; cases.ts implements them, in this order.

/** A source, opaque to the cases: only the adapter's functions touch it. */
export type Source = object;

/** A callback called in the consumer's effect with the running generation's leaves. */
export type Observe = (leaves: readonly Source[]) => void;

/** A subsystem the cases open (a consumer observing its leaves) and close again. */
export interface Subsystem {
  /** Starts a consumer that observes every leaf; returns what closes it. */
  open: (observe: Observe) => () => void;
}

/** What a variant says about itself (variants/README.md). */
export interface Meta {
  /** How the graph lives while no consumer is open, in a word. */
  strategy: string;
}

/** The variant's adapter (variants/README.md), bound by suite.ts's entry. */
export interface ColdApi {
  meta: Meta;
  source: (value: number) => Source;
  write: (signal: Source, value: number) => void;
  /** A tracked read of a source. */
  read: (source: Source) => number;
  computed: (fn: () => number) => Source;
  /** The strategy's subsystem around `build` (which makes the graph and returns its leaves). */
  subsystem: (build: () => readonly Source[]) => Subsystem;
}

export const GROUPS = {
  inactive: { cases: ["inactive_layered", "inactive_fanout100", "inactive_fanout"] },
  active: { cases: ["active_layered", "active_fanout", "shared_m100"] },
  churn: { cases: ["churn_layered", "churn_fanout", "churn_fanout_quiet"] },
  mem: { cases: ["mem_released"] },
} as const satisfies Record<string, { cases: readonly string[] }>;
