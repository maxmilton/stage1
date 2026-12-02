// The cold suite's groups and case names (stable: records compare by them). The runner runs each
// group in a fresh process or page per column per round; cases.ts implements them, in this order.

/** A source or a computed, opaque to the cases: only the adapter's functions touch it. */
export type Node = object;

/** A consumer's observer: called in its effect with the running generation's leaves. */
export type Observe = (leaves: readonly Node[]) => void;

/** A subsystem the cases open (a consumer observing its leaves) and close again. */
export interface Subsystem {
  /** Starts a consumer that observes every leaf; returns what closes it. */
  open: (observe: Observe) => () => void;
}

/** What a column says about itself (variants/README.md). */
export interface Meta {
  /** How the graph lives while no consumer is open, in a word. */
  strategy: string;
}

/** The column's adapter (variants/README.md), bound by suite.ts's entry. */
export interface ColdApi {
  meta: Meta;
  source: (value: number) => Node;
  write: (source: Node, value: number) => void;
  /** A tracked read of a source or computed. */
  read: (node: Node) => number;
  computed: (fn: () => number) => Node;
  /** The strategy's subsystem around `build` (which makes the graph and returns its leaves). */
  subsystem: (build: () => readonly Node[]) => Subsystem;
}

/** Whether to run a case (run.ts --cases, less the cases the column cannot run). */
export type CaseFilter = (name: string) => boolean;

export const GROUPS = {
  inactive: { cases: ["inactive_layered", "inactive_fanout100", "inactive_fanout"] },
  active: { cases: ["active_layered", "active_fanout", "shared_m100"] },
  churn: { cases: ["churn_layered", "churn_fanout", "churn_fanout_quiet"] },
  mem: { cases: ["mem_released"] },
} as const satisfies Record<string, { cases: readonly string[] }>;
