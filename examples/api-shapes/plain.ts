// Start here to see the stopwatch use `get` and `set` directly. Compare the same operations in
// callable.ts, value.ts, tuple.ts, accessor.ts and store.ts. Each adapts the Stage1 API to a
// different calling convention. The page in api-shapes.ts uses the shared Stopwatch interface.

import { batch, computed, effect, get, set, signal } from "stage1";
import { addLap, type Lap, shortest, type Stopwatch, type Ticker } from "./stopwatch.ts";

/** A stopwatch owned by the owner it is made under: its disposal stops the ticker. */
export const createStopwatch = (every: Ticker): Stopwatch => {
  const running = signal(false);
  const elapsed = signal(0);
  const laps = signal<readonly Lap[]>([]);
  const best = computed(() => shortest(get(laps)));

  const add = (ms: number): void => {
    set(elapsed, elapsed.v + ms);
  };
  // The ticker's stop is the effect's cleanup: it runs when `running` changes and on disposal
  effect(() => (get(running) ? every(add) : undefined));

  return {
    running: () => get(running),
    elapsed: () => get(elapsed),
    laps: () => get(laps),
    best: () => get(best),
    toggle: () => {
      set(running, !running.v);
    },
    lap: () => {
      if (running.v) set(laps, addLap(laps.v, elapsed.v));
    },
    reset: () => {
      batch(() => {
        set(running, false);
        set(elapsed, 0);
        set(laps, []);
      });
    },
  };
};
