// Loads that an event starts (a submit, a button), one at a time: only the newest start's outcome
// is told. For a load that follows signals, use an effect's cleanup (check.ts), or `task` on
// stage1. It uses nothing of stage1's, so it works with every tier; call `stop` on unmount.
//
//   const saved = latest<Receipt>((outcome, payload) => {
//     button.disabled = outcome === "pending";
//     if (outcome === "ready") done(payload.id);
//   });
//   button.onclick = () => {
//     saved.start((abort) => api.save(data, abort));
//   };
//
// A start aborts the load in flight, and so does `stop`: its outcome is never told. The handler is
// told "pending" before `start` returns, and the outcome always later. An error it throws is never
// taken for the load's.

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
  // The load in flight: being it is the right to deliver
  let current: AbortController | undefined;
  const replace = (next?: AbortController): void => {
    const last = current;
    // First: what the abort calls back finds the right gone
    current = next;
    last?.abort();
  };
  return {
    start: (fn) => {
      const load = new AbortController();
      replace(load);
      // What the abort called back may have started a newer load, or stopped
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
