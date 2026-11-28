// The base: the graph is a leaseScope generation, built at the first open and disposed at the last
// close (an explicit cold computed: README "Cold computeds, explicitly").
import { leaseScope } from "stage1/src/composables/lease-scope.ts";
import {
  defer,
  dispose,
  effect,
  get,
  computed as make,
  scope,
  set,
  signal,
} from "stage1/src/signal.ts";
import type { Node, Observe, Subsystem } from "../groups.ts";

type Value = ReturnType<typeof signal<number>>;

export const meta = { strategy: "disposed" };
export const source = (value: number): Node => signal(value);
export const write = (target: Node, value: number): void => {
  set(target as Value, value);
};
export const read = (node: Node): number => get(node as Value);
export const computed = (fn: () => number): Node => make(fn);

export const subsystem = (build: () => readonly Node[]): Subsystem => {
  let current: readonly Node[] = [];
  const acquire = leaseScope(
    // oxlint-disable-next-line no-empty-function -- a provider with no work of its own
    scope(() => {}),
    () => {
      const leaves = build();
      current = leaves;
      return () => {
        if (current === leaves) current = [];
      };
    },
  );
  return {
    open: (observe: Observe) => {
      const consumer = scope(() => {
        defer(acquire());
        effect(() => {
          observe(current);
        });
      });
      return () => {
        dispose(consumer);
      };
    },
  };
};
