// Watch a one-shot condition under the current owner.
//
//   scope(() => { when(() => get(authenticated) && get(configLoaded), startApplication); });
//
// - Keep `predicate` pure and synchronous. It can read sources but must not write or
//   trigger signals, create or dispose resources, or register cleanup.
// - The first check runs immediately, even inside a batch. Later checks follow effect
//   delivery and track only the reads on the path taken.
//   A condition that becomes true and returns to false within a batch can go unseen.
// - On success, `when` disposes the watcher before calling `fn`. Writes in `fn` update
//   storage immediately, but delivery waits until the callback finishes. Work created
//   in `fn` belongs to the original owner. Disposing that owner or the watcher before
//   success cancels the call.
// - If the initial check throws, creation fails and the watcher is disposed. A later
//   failing check retains the reads made before the throw. A throw from `fn` is terminal.
//   Errors propagate through the same boundaries as effect errors.
//
// See README "One-shot conditions" for a single-signal alternative in tiers without owners.

// oxlint-disable node/no-process-env

import { report } from "../dev.ts";
import { dispose, type Effect, effect, owner, within } from "../signal.ts";

/**
 * Calls `fn` once, untracked under the caller's owner, when `predicate` first returns true.
 * Checks immediately, then tracks changes as an effect. Dispose the handle or its owner
 * to cancel. Requires an owner.
 */
export const when = (predicate: () => boolean, fn: () => void): Effect => {
  const target = owner();
  if (process.env.NODE_ENV !== "production" && target === undefined) {
    report("critical", "when without an owner from effect, sub, or scope");
  }
  return effect(() => {
    if (predicate()) {
      // The first run can satisfy the condition before `effect` returns its handle.
      dispose(owner() as Effect);
      // oxlint-disable-next-line typescript/no-non-null-assertion -- an owner is required
      within(target!, fn);
    }
  });
};
