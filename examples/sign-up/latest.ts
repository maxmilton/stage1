// Keep one event-started request current, such as a form submission. Starting a new request aborts
// the previous one, and only the current request can tell the handler how it ended. Call `stop` on
// unmount. For a request driven by a signal, check.ts uses an effect cleanup instead.
//
//   const saved = latest<Receipt>((outcome, payload) => {
//     button.disabled = outcome === "pending";
//     if (outcome === "ready") done(payload.id);
//   });
//   button.onclick = () => {
//     saved.start((abort) => api.save(data, abort));
//   };
//
// The handler receives "pending" synchronously and the outcome later, even if the load returns
// a plain value. An error thrown by the handler is separate from a failure of the load.

/** What a handler is told. */
export type Outcome<T> =
  | [outcome: "pending", payload: undefined]
  | [outcome: "ready", payload: T]
  | [outcome: "error", payload: unknown];

export interface Latest<in T> {
  /** Drops the load in flight, if any, and begins another. */
  readonly start: (fn: (abort: AbortSignal) => T | PromiseLike<T>) => void;
  /** Drops the load in flight, if any. The handler is told nothing. */
  readonly stop: () => void;
  /** Whether a load is in flight. */
  readonly pending: () => boolean;
}

export const latest = <T>(handler: (...outcome: Outcome<T>) => void): Latest<T> => {
  // Only the load whose controller is still current can deliver an outcome.
  let current: AbortController | undefined;
  const replace = (next?: AbortController): void => {
    const last = current;
    // An abort listener can call `start` or `stop` before `abort` returns.
    current = next;
    last?.abort();
  };
  return {
    start: (fn) => {
      const load = new AbortController();
      replace(load);
      // An abort listener may already have replaced this load.
      if (current !== load) return;
      const land = (...outcome: Outcome<T>): void => {
        if (current !== load) return;
        current = undefined;
        handler(...outcome);
      };
      let loading: Promise<T>;
      try {
        loading = Promise.resolve(fn(load.signal));
      } catch (error) {
        // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- what fn threw
        loading = Promise.reject(error);
      }
      loading.then(
        (value) => {
          land("ready", value);
        },
        (error: unknown) => {
          land("error", error);
        },
      );
      // Unless fn stopped it, or started a newer one
      if (current === load) handler("pending", undefined);
    },
    stop: () => {
      replace();
    },
    pending: () => current !== undefined,
  };
};
