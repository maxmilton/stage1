// The graph is built once, under a scope that is never disposed, and kept: consumers only observe
// it (stage1 computeds never go cold on their own; an unread one stays linked to its sources).
import { dispose, effect, get, computed as make, scope, set, signal } from "stage1/src/signal.ts";
import type { Observe, Source, Subsystem } from "../groups.ts";

type Signal = ReturnType<typeof signal<number>>;

export const meta = { strategy: "kept" };
export const source = (value: number): Source => signal(value);
export const write = (sig: Source, value: number): void => {
  set(sig as Signal, value);
};
export const read = (src: Source): number => get(src as Signal);
export const computed = (fn: () => number): Source => make(fn);

export const subsystem = (build: () => readonly Source[]): Subsystem => {
  let leaves: readonly Source[] = [];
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
