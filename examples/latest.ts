// Loads that an event starts (a submit, a button, a timer), or whose outcome goes anywhere but a
// signal of its own: one at a time, and the newest start's outcome only. It holds the right to
// deliver and nothing else. What starts a load is yours, and so is what its outcome becomes (text,
// signals, a mounted view). A load that follows signals and is read as state is a `task`
// (src/composables/task.ts); one load that nothing starts again needs neither (examples/once.ts).
//
//   const saved = latest<Receipt>((status, payload) => {
//     button.disabled = status === "pending";
//     note.textContent = status === "error" ? String(payload) : "";
//     if (status === "ready") done(payload.id);
//   });
//   button.onclick = () => {
//     if (!saved.current()) saved.start(() => api.save(data));
//   };
//
//   const found = latest<readonly Hit[]>((status, payload) => {
//     if (status === "ready") set(hits, payload);
//   });
//   sub(query, (text) => {
//     if (text === "") found.stop();
//     else found.start(({ signal }) => search(text, signal));
//   });
//
// - The newest start wins. A start drops the load in flight, and so do `stop` and the end of the
//   owner it was made under (after which a start does nothing): that load is never delivered, its
//   rejection neither, and its signal aborts. A load that landed is never aborted. Made where
//   nothing owns it (an event handler, a callback after an `await`), a latest has no end.
// - A load's signal is made when it is first read: a load that reads none costs no AbortController,
//   and dropping it no abort (some 3 µs).
// - A dropped load has lost the right to deliver before its signal aborts. What an abort listener
//   starts or stops is newer than the start that aborted it, whose `fn` is then never called.
// - The handler is told "pending" by `start`, once `fn` has returned or thrown. The outcome always
//   comes later, a plain value's or a throw's too, and at rest, so never inside `start`, a batch, or
//   an effect (but for a native promise whose own `then` was replaced by one that calls back at
//   once). Each call is one batch, untracked. A throw of the handler is never the load's error: it
//   reaches the caller of `start`, or is reported as an unhandled rejection.
// - `fn` runs untracked: read what it loads by before. Use `sub` on its key rather than `effect` to start it
//   if the load may write the key: an effect's own write does not run it again.
// - Between the steps of a load ask `signal.aborted`. What a load reports on the way (progress)
//   asks `current() === load`, which is false once it has landed, too.
// - Nothing owns what "ready" and "error" create. Write a signal, and let the effect that reads it
//   create (it owns that until the next one), or create `within` an owner kept for it. What `fn`
//   and "pending" create belongs to the owner `start` was called under: a subscription keeps it until its
//   end.
// - A load that never settles keeps `fn` and the handler: pass the signal on, so that an abort
//   settles it.

import { batch, defer, owner, untracked } from "stage1";

/** A load that was started. */
export class Load {
  private controller: AbortController | undefined = undefined;
  private dropped = false;

  /** Aborts when the load is dropped. Made when it is first read. */
  public get signal(): AbortSignal {
    this.controller ??= new AbortController();
    if (this.dropped) this.controller.abort();
    return this.controller.signal;
  }

  /** For `latest` alone. */
  public drop(): void {
    this.dropped = true;
    const { controller } = this;
    if (controller) {
      untracked(() => {
        controller.abort();
      });
    }
  }
}

/** What a handler is told. */
export type Outcome<T> =
  | [status: "pending", value: undefined]
  | [status: "ready", value: T]
  | [status: "error", error: unknown];

export interface Latest<T> {
  /** Drops the load in flight, if any, and begins another. */
  readonly start: (fn: (load: Load) => T | PromiseLike<T>) => void;
  /** Drops the load in flight, if any. The handler is told nothing. */
  readonly stop: () => void;
  /** The load in flight, if any. */
  readonly current: () => Load | undefined;
}

export const latest: {
  <T>(handler: (...outcome: Outcome<T>) => void): Latest<T>;
  // A handler of the status alone: the first form's types refuse it
  // oxlint-disable-next-line typescript/unified-signatures
  <T>(handler: (status: Outcome<T>[0]) => void): Latest<T>;
  // oxlint-disable-next-line typescript/no-explicit-any
} = <T>(handler: (...outcome: any) => void): Latest<T> => {
  // Being it is the right to deliver
  let current: Load | undefined;
  let ended = false;
  const replace = (next?: Load): void => {
    const prevLoad = current;
    // First: what the abort calls back finds the right gone
    current = next;
    prevLoad?.drop();
  };
  const tell = (load: Load, status: Outcome<T>[0], payload?: unknown): void => {
    if (current !== load) return;
    if (status !== "pending") current = undefined;
    batch(() => {
      handler(status, payload);
    });
  };
  const stop = (): void => {
    replace();
  };
  if (owner()) {
    defer(() => {
      ended = true;
      stop();
    });
  }
  return {
    start: (fn) => {
      if (ended) return;
      const load = new Load();
      replace(load);
      // The abort may have started another load, stopped, or ended the owner
      if (current !== load) return;
      untracked(() => {
        let loading: Promise<T>;
        try {
          loading = Promise.resolve(fn(load));
        } catch (error) {
          // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- what fn threw
          loading = Promise.reject(error);
        }
        loading.then(
          (value) => {
            tell(load, "ready", value);
          },
          (error: unknown) => {
            tell(load, "error", error);
          },
        );
        tell(load, "pending");
      });
    },
    stop,
    current: () => current,
  };
};
