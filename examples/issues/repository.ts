// The repository's labels and members, which every picker on the page shows: one load for all of
// them, owned by none. A lease counts the pickers that hold it: the first starts the load, a later
// one finds it running or landed, and the last one's release aborts a load still in flight. The
// lists' signal outlives every holder; the next first holder loads them afresh.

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
