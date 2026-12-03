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
import type { Observe, Source, Subsystem } from "../groups.ts";

type Signal = ReturnType<typeof signal<number>>;

export const meta = { strategy: "disposed" };
export const source = (value: number): Source => signal(value);
export const write = (sig: Source, value: number): void => {
  set(sig as Signal, value);
};
export const read = (src: Source): number => get(src as Signal);
export const computed = (fn: () => number): Source => make(fn);

export const subsystem = (build: () => readonly Source[]): Subsystem => {
  let current: readonly Source[] = [];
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
