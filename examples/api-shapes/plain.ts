// stage1 as it comes: `get(s)` reads, `set(s, value)` writes, no adapter. The smallest and fastest
// of the six, and what the other five are built from.
//
// Read next: callable.ts, value.ts, tuple.ts, accessor.ts, and store.ts, the other shapes. stopwatch.ts
// is what all six share, and api-shapes.ts the page.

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
