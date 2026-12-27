// This adapter exposes each signal as a function. Call it without arguments to read and with a
// value to write. Computeds are also read functions, and effects return a function that disposes
// them. The closures still use Stage1 signals underneath.
//
// In stage1, an effect's writes update storage immediately. Delivery waits until the effect
// and any enclosing batch finish. A computed keeps its dependencies even without subscribers.

import {
  batch,
  signal as cell,
  dispose,
  get,
  computed as memo,
  effect as runner,
  set,
  untracked,
} from "stage1";
import { addLap, type Lap, shortest, type Stopwatch, type Ticker } from "./stopwatch.ts";

// ── The shape ────────────────────────────────────────────────────────────────

export interface Writable<in out T> {
  (): T;
  (value: T): void;
}

export const signal = <T>(initial: T): Writable<T> => {
  const node = cell(initial);
  // Check whether an argument was supplied so `s(undefined)` still writes undefined
  // oxlint-disable-next-line typescript/no-invalid-void-type
  return function access(value?: T): T | void {
    if (arguments.length === 0) return get(node);
    set(node, value as T);
    return undefined;
  } as Writable<T>;
};

export const computed = <T>(getter: () => T): (() => T) => {
  const node = memo(getter);
  return () => get(node);
};

/** A returned function is the effect's cleanup, as in stage1. */
// oxlint-disable-next-line typescript/no-invalid-void-type
export const effect = (fn: () => void | (() => void)): (() => void) => {
  const node = runner(fn);
  return () => {
    dispose(node);
  };
};

// ── The stopwatch ────────────────────────────────────────────────────────────

/** A stopwatch owned by the owner it is made under: its disposal stops the ticker. */
export const createStopwatch = (every: Ticker): Stopwatch => {
  const running = signal(false);
  const elapsed = signal(0);
  const laps = signal<readonly Lap[]>([]);
  const best = computed(() => shortest(laps()));

  const add = (ms: number): void => {
    elapsed(untracked(() => elapsed()) + ms); // `add` may run inside the effect
  };
  effect(() => (running() ? every(add) : undefined));

  return {
    // Not `running`: a callable is its own write, so a read handed out would write too
    running: () => running(),
    elapsed: () => elapsed(),
    laps: () => laps(),
    best,
    toggle: () => {
      running(!running());
    },
    lap: () => {
      if (running()) laps(addLap(laps(), elapsed()));
    },
    reset: () => {
      batch(() => {
        running(false);
        elapsed(0);
        laps([]);
      });
    },
  };
};
