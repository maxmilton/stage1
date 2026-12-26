// The API shape of Zustand's vanilla store: one immutable state object with its actions, `setState`
// merging a part of it, and listeners that follow a slice. It is built from one signal, and
// `createStore` would work the same on stage1/lite; `useStore`'s slices are computeds.
//
// Only the shape is Zustand's. In stage1, slices compare with `===`, a write in a listener reaches
// the other listeners after it returns, and a listener that throws does not stop the others.

import {
  computed,
  defer,
  dispose,
  get,
  type ReadonlySignal,
  set,
  type Signal,
  signal,
  sub,
} from "stage1";
import { addLap, type Lap, shortest, type Stopwatch, type Ticker } from "./stopwatch.ts";

// ── The shape ────────────────────────────────────────────────────────────────

export type Update<T> = Partial<T> | ((state: T) => Partial<T>);

export interface Store<in out T> {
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

/** Actions may close over setState and getState. Neither can run until init returns. */
export const createStore = <T extends object>(
  init: (setState: Store<T>["setState"], getState: () => T) => T,
): Store<T> => {
  // oxlint-disable-next-line prefer-const -- init needs both functions before it gives us the state
  let $state: Signal<T> | undefined;
  const initialized = (): Signal<T> => {
    if (!$state) throw new Error("The store is still initializing");
    return $state;
  };
  const getState = (): T => initialized().v;
  // oxlint-disable-next-line oxclippy/similar-names -- Zustand's names
  const setState = (update: Update<T>): void => {
    const current = initialized();
    const next = typeof update === "function" ? update(current.v) : update;
    // As Zustand's: an updater returning the state changes nothing, a part merges into a new state
    if (next !== current.v) set(current, { ...current.v, ...next });
  };
  $state = signal(init(setState, getState));
  return {
    $state,
    getState,
    setState,
    subscribe: (select, fn) => {
      let first = true;
      let slice: ReturnType<typeof select>;
      // Made under the current owner, if any, and disposed with it
      const subscription = sub($state, (state) => {
        // The initial call takes the first slice, untracked like every later selection.
        const next = select(state);
        if (first) {
          first = false;
          slice = next;
        } else if (next !== slice) {
          const previous = slice;
          slice = next;
          fn(next, previous);
        }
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
