// The graph is built once, under a scope that is never disposed, and kept: consumers only observe
// it (stage1 computeds never go cold on their own; an unread one stays linked to its sources).
import { dispose, effect, get, computed as make, scope, set, signal } from "stage1/src/signal.ts";
import type { Node, Observe, Subsystem } from "../groups.ts";

type Value = ReturnType<typeof signal<number>>;

export const meta = { strategy: "kept" };
export const source = (value: number): Node => signal(value);
export const write = (target: Node, value: number): void => {
  set(target as Value, value);
};
export const read = (node: Node): number => get(node as Value);
export const computed = (fn: () => number): Node => make(fn);

export const subsystem = (build: () => readonly Node[]): Subsystem => {
  let leaves: readonly Node[] = [];
  scope(() => {
    leaves = build();
  });
  return {
    open: (observe: Observe) => {
      const consumer = effect(() => {
        observe(leaves);
      });
      return () => {
        dispose(consumer);
      };
    },
  };
};
