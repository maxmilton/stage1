// The first picker to acquire the lease starts a request for labels and members. Other connected
// pickers share its result. When the last picker disconnects, the lease aborts any pending
// request. A later connection starts a fresh load.

import { type Lease, lease, type ReadonlySignal, set, signal } from "stage1/lite";

/** A label or a member: its id goes to the server, its name to the reader. */
export interface Choice {
  readonly id: string;
  readonly name: string;
}

export interface Lists {
  readonly labels: readonly Choice[];
  readonly members: readonly Choice[];
}

/** Loads the lists, or rejects (an abort included). */
export type Load = (abort: AbortSignal) => Promise<Lists>;

export interface Repository {
  /** The lists once loaded, "loading" until then, "failed" if the load failed. */
  readonly lists: ReadonlySignal<Lists | "loading" | "failed">;
  /** Holds the lists, loading them if no one held them; returns the release, to call once. */
  readonly hold: Lease;
  /** Loads them again, for every holder: after a failure. */
  readonly reload: () => void;
}

export const createRepository = (load: Load): Repository => {
  const lists = signal<Lists | "loading" | "failed">("loading");
  // Abort listeners and observers of "loading" can release or replace the load synchronously.
  let controller: AbortController | undefined;
  const reload = (): void => {
    const previous = controller;
    const current = new AbortController();
    controller = current;
    previous?.abort();
    if (controller !== current) return;
    set(lists, "loading");
    if (controller !== current) return;
    load(current.signal).then(
      (loaded) => {
        if (controller === current) set(lists, loaded);
      },
      () => {
        if (controller === current) set(lists, "failed");
      },
    );
  };
  const hold = lease(() => {
    reload();
    return () => {
      const last = controller!;
      controller = undefined;
      last.abort();
    };
  });
  return { lists, hold, reload };
};
