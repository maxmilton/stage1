// The API shape of Preact Signals: `s.value` reads and writes. It is one accessor, on the prototype
// stage1's nodes share, so a signal here is a stage1 signal: `get`, `set`, and `sub` take it, and
// it costs nothing per signal. Not for a lite tier, whose signals are plain objects: there, write a
// class (README "State patterns").
//
// Only the shape is Preact's. In stage1, an effect's own write does not run it again, an effect
// made in another is disposed with it, and `effect` returns a handle for `dispose`, not a function.

import {
  batch,
  signal as cell,
  type Computed,
  effect,
  get,
  computed as memo,
  set,
  type Signal,
} from "stage1";
import { addLap, type Lap, shortest, type Stopwatch, type Ticker } from "./stopwatch.ts";

// ── The shape ────────────────────────────────────────────────────────────────

// Effects and scopes share the prototype too: `.value` on them is unsupported, and the types below
// show it on signals and computeds only
Object.defineProperty(Object.getPrototypeOf(cell(0)), "value", {
  get(this: Signal<unknown>): unknown {
    return get(this);
  },
  set(this: Signal<unknown>, value: unknown) {
    set(this, value); // never `return set(…)`: README "State patterns"
  },
});

// Typed here, not by `declare module "stage1"`, which would reach the whole program
export const signal = cell as <T>(value: T) => Signal<T> & { value: T };
export const computed = memo as <T>(fn: () => T) => Computed<T> & { readonly value: T };

// ── The stopwatch ────────────────────────────────────────────────────────────

/** A stopwatch owned by the owner it is made under: its disposal stops the ticker. */
export const createStopwatch = (every: Ticker): Stopwatch => {
  const running = signal(false);
  const elapsed = signal(0);
  const laps = signal<readonly Lap[]>([]);
  const best = computed(() => shortest(laps.value));

  const add = (ms: number): void => {
    elapsed.value = elapsed.v + ms; // peek: `add` may run inside the effect
  };
  effect(() => (running.value ? every(add) : undefined));

  return {
    running: () => running.value,
    elapsed: () => elapsed.value,
    laps: () => laps.value,
    best: () => best.value,
    toggle: () => {
      running.value = !running.value;
    },
    lap: () => {
      if (running.value) laps.value = addLap(laps.value, elapsed.value);
    },
    reset: () => {
      batch(() => {
        running.value = false;
        elapsed.value = 0;
        laps.value = [];
      });
    },
  };
};
