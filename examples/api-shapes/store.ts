// The API shape of Zustand's vanilla store: one immutable state object with its actions, `setState`
// merging a part of it, and listeners that follow a slice. It is built from one signal, and
// `createStore` would work the same on stage1/lite; `useStore`'s slices are computeds.
//
// Only the shape is Zustand's. In stage1, slices compare with `===`, a write in a listener reaches
// the other listeners after it returns, and a listener that throws does not stop the others.

import { computed, defer, dispose, get, type ReadonlySignal, set, signal, sub } from "stage1";
import { addLap, type Lap, shortest, type Stopwatch, type Ticker } from "./stopwatch.ts";

// ── The shape ────────────────────────────────────────────────────────────────

export type Update<T> = Partial<T> | ((state: T) => Partial<T>);

export interface Store<T> {
  /** The state's signal, for `useStore`. */
  readonly $state: ReadonlySignal<T>;
  readonly getState: () => T;
  readonly setState: (update: Update<T>) => void;
  /** Calls `fn` after each change of the slice `select` takes, until the returned unsubscribe. */
  readonly subscribe: <U>(
    select: (state: T) => U,
    fn: (slice: U, previous: U) => void,
  ) => () => void;
}

export const createStore = <T extends object>(
  init: (setState: Store<T>["setState"], getState: () => T) => T,
): Store<T> => {
  // Filled below: init's actions close over setState
  const $state = signal<T>(undefined as never);
  const getState = (): T => $state.v;
  // oxlint-disable-next-line oxclippy/similar-names -- Zustand's names
  const setState = (update: Update<T>): void => {
    const next = typeof update === "function" ? update($state.v) : update;
    // As Zustand's: an updater returning the state changes nothing, a part merges into a new state
    if (next !== $state.v) set($state, { ...$state.v, ...next });
  };
  set($state, init(setState, getState));
  return {
    $state,
    getState,
    setState,
    subscribe: (select, fn) => {
      let slice = select($state.v);
      // Made under the current owner, if any, and disposed with it
      const subscription = sub($state, (state) => {
        const previous = slice;
        slice = select(state);
        // The first call finds the slice taken above: only a change calls fn
        if (slice !== previous) fn(slice, previous);
      });
      return () => {
        dispose(subscription);
      };
    },
  };
};

/**
 * A read of one slice. React's `useStore` renders its component again for a new slice; a component
 * here runs once, so the read is a computed: a reader runs again only when the slice changed.
 */
export const useStore = <T, U>(store: Store<T>, select: (state: T) => U): (() => U) => {
  const slice = computed(() => select(get(store.$state)));
  return () => get(slice);
};

// ── The stopwatch ────────────────────────────────────────────────────────────

interface State {
  readonly running: boolean;
  readonly elapsed: number;
  readonly laps: readonly Lap[];
  readonly toggle: () => void;
  readonly lap: () => void;
  readonly reset: () => void;
}

/** A stopwatch owned by the owner it is made under: its disposal stops the ticker. */
export const createStopwatch = (every: Ticker): Stopwatch => {
  const store = createStore<State>((setState) => ({
    running: false,
    elapsed: 0,
    laps: [],
    toggle: () => {
      setState((state) => ({ running: !state.running }));
    },
    lap: () => {
      setState((state) => (state.running ? { laps: addLap(state.laps, state.elapsed) } : state));
    },
    reset: () => {
      setState({ running: false, elapsed: 0, laps: [] }); // one write: nothing to batch
    },
  }));

  const add = (ms: number): void => {
    store.setState((state) => ({ elapsed: state.elapsed + ms }));
  };
  // A listener has no cleanup: the ticker's stop is kept here, for a stop and for the owner
  let stop: (() => void) | undefined;
  const halt = (): void => {
    stop?.();
    stop = undefined;
  };
  store.subscribe(
    (state) => state.running,
    (running) => {
      if (running) stop = every(add);
      else halt();
    },
  );
  defer(halt);

  const laps = useStore(store, (state) => state.laps);
  // Derived from the slice, not the state: a selector runs again at each tick
  const best = computed(() => shortest(laps()));
  const { toggle, lap, reset } = store.getState();
  return {
    running: useStore(store, (state) => state.running),
    elapsed: useStore(store, (state) => state.elapsed),
    laps,
    best: () => get(best),
    toggle,
    lap,
    reset,
  };
};
