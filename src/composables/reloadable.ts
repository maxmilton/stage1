// Give a load a `reload` method that invalidates every target that observed its counter.
//
//   const load = reloadable(() => fetchUser(get(id)));
//   const user = task(load);
//   button.onclick = load.reload;
//
// Each tracked caller reads the same private counter. Use a separate loader per task for
// independent refreshes. To exclude the loader's own reads, use `reloadable(() => untracked(fn))`.
// Calling the loader only in a subscription callback or after an await tracks no counter.
//
// `reload` writes the counter. It needs no owner and never calls the loader directly.
// Delivery can be deferred or coalesced. Effect self-writes alone do not restart the effect.
// A reload inside a transaction bypasses staging. Like any write, it is invalid in a computed.
// A task can retry from IDLE, but repeated reloads can supersede every pending result.
//
// A counter keeps `trigger` out of bundles that otherwise omit it.

// oxlint-disable node/no-process-env no-use-before-define

import { report } from "../dev.ts";
import { get, set, type Signal, signal } from "../signal.ts";

/** A callable loader with a shared refresh operation. */
export interface Reloadable<out T> {
  (): T;
  readonly reload: () => void;
}

/** `fn` with a `reload`, which invalidates every effect, task, and computed that tracked its tick. */
export const reloadable = <T>(fn: () => T): Reloadable<T> => {
  const tick = signal(0);
  const run = (): T => {
    // Track before calling `fn` so even a failed load can be retried.
    get(tick);
    if (process.env.NODE_ENV !== "production") checkCall(tick);
    return fn();
  };
  run.reload = reload(tick);
  return run;
};

// A separate call context: V8's closures of one call share what they keep, and a detached reload
// handler must not keep the loader or a disposed subscriber alive (test/e2e/retention.spec.ts).
const reload =
  (tick: Signal<number>): (() => void) =>
  (): void => {
    if (process.env.NODE_ENV !== "production") checkReload(tick);
    set(tick, tick.v + 1);
  };

// ── Dev Builds ───────────────────────────────────────────────────────────────

/** Dev builds only: the ticks of what was called, and whether any call of it was tracked. */
const calls = /* @__PURE__ */ new WeakMap<Signal<number>, boolean>();

/** Dev builds only: notes a call, which has just read its `tick`. */
const checkCall = (tick: Signal<number>): void => {
  // The signal's `s` points to its first subscriber link; a nonempty list proves a tracked read
  // oxlint-disable-next-line id-length
  const { s: firstLink } = tick as unknown as { readonly s: unknown };
  calls.set(tick, (calls.get(tick) ?? false) || firstLink !== undefined);
};

/**
 * Dev builds only: warns of a reload that runs nothing as no call of it was ever tracked; not of
 * one with no call yet, or whose subscribers have been disposed. Once, until the next call.
 */
const checkReload = (tick: Signal<number>): void => {
  if (!(calls.get(tick) ?? true)) {
    calls.delete(tick);
    report(
      "warn",
      "reload of what was only called untracked; it runs nothing (call it in a task, effect, or computed)",
    );
  }
};
