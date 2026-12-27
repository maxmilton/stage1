// This adapter returns the getter and setter as a pair of functions that close over a Stage1
// signal. It also uses familiar Solid names for the related computed, effect, and ownership APIs.
//
// Only the shape is Solid's. In stage1, an effect runs when it is made, its own write does not run
// it again, and a memo is evaluated when it is read.

import { batch, effect, get, computed as memo, defer as onCleanup, set, signal } from "stage1";
import { addLap, type Lap, shortest, type Stopwatch, type Ticker } from "./stopwatch.ts";

// ── The shape ────────────────────────────────────────────────────────────────

export type Accessor<T> = () => T;
export type Setter<T> = (next: T | ((previous: T) => T)) => T;

export const createSignal = <T>(initial: T): [get: Accessor<T>, set: Setter<T>] => {
  const node = signal(initial);
  return [
    () => get(node),
    (next) => {
      // Treat a function argument as an updater; wrap it to store that function as a value
      const value = typeof next === "function" ? (next as (previous: T) => T)(node.v) : next;
      set(node, value);
      return value;
    },
  ];
};

export const createMemo = <T>(fn: () => T): Accessor<T> => {
  const node = memo(fn);
  return () => get(node);
};

/** Calls `fn` with what it returned last; cleanups go through `onCleanup`. */
export const createEffect = <T>(fn: (previous: T | undefined) => T): void => {
  let last: T | undefined;
  // A block, not `last = fn(last)`: what `fn` returns is its next `previous`, never a cleanup
  effect(() => {
    last = fn(last);
  });
};

export { defer as onCleanup } from "stage1";

// ── The stopwatch ────────────────────────────────────────────────────────────

/** A stopwatch owned by the owner it is made under: its disposal stops the ticker. */
export const createStopwatch = (every: Ticker): Stopwatch => {
  const [running, setRunning] = createSignal(false);
  const [elapsed, setElapsed] = createSignal(0);
  const [laps, setLaps] = createSignal<readonly Lap[]>([]);
  const best = createMemo(() => shortest(laps()));

  const add = (ms: number): void => {
    setElapsed((total) => total + ms);
  };
  createEffect(() => {
    if (running()) onCleanup(every(add));
  });

  return {
    // The getters are only reads: they are handed out as they are
    running,
    elapsed,
    laps,
    best,
    toggle: () => {
      setRunning((on) => !on);
    },
    lap: () => {
      if (running()) setLaps((all) => addLap(all, elapsed()));
    },
    reset: () => {
      batch(() => {
        setRunning(false);
        setElapsed(0);
        setLaps([]);
      });
    },
  };
};
