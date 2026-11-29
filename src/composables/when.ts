// when: a one-shot reactive condition, built on the full core (../signal.ts).
//
//   when(() => get(authenticated) && get(configLoaded), startApplication);
//
// An effect that disposes itself the first time its predicate holds, then calls `fn`: a terminal
// condition, not a stream. Nothing of it runs after that (`effect(() => { if (p()) fn(); })` keeps
// running `p`, and `fn` whenever a read changes while `p` holds).
//
// - Now or later: `when` runs `predicate` before it returns, in its own effect's first run (also
//   inside a batch), so a condition that already holds calls `fn` then. Otherwise each write that
//   changes what `predicate` read runs it again, as an effect's body: its reads are tracked (short
//   circuits and changing reads included), and it sees the values of each flush, not each write
//   (`set(a, true); set(a, false)` in a batch calls nothing).
// - Once: the observer is disposed before `fn` runs, so `fn` is called untracked and nothing it
//   writes runs `predicate` again; its writes reach their readers after it returns, as an effect's
//   do.
// - Owner: `fn` runs as the code that called `when`. What it creates (an effect, scope, task, or
//   `defer`) belongs to the owner `when` was called under, and `owner()` in `fn` is that owner;
//   called where nothing owns, `when` makes a root scope for it (never disposed: what `fn` creates
//   lives as top-level code's does; one more node per such call). The observer belongs to that
//   owner too: disposing the owner, or the returned handle, before `predicate` holds cancels `fn`
//   (an owner effect that one write re-runs disposes it before it would run: parent-first).
// - The handle is the observer's: disposing it after `fn` ran does nothing. Kept, it keeps neither
//   `predicate` nor `fn` (a disposed node keeps only the core's sibling and ancestor pointers).
// - Errors: `predicate`'s and `fn`'s reach the caller as an effect body's do: from `when` (its
//   observer then disposed), or from the write that ran it. A throwing `predicate` leaves the
//   observer waiting on what it read before the throw; a throwing `fn` is never called again.
// - `predicate` must be pure: it reads, and writes, disposes and creates nothing (unchecked); it
//   returns a boolean, not a promise (the types reject one).
//
// Lite tiers (no tracking, no owners): examples/one-shot-condition/one-shot-condition.ts follows one signal. A scheduled form
// (`scheduledEffect` for the observer) is not this function: it would observe at the scheduler's
// boundaries instead of each flush's.

import { dispose, type Effect, effect, owner, scope, within } from "../signal.ts";
import { noop } from "../utils.ts";

/**
 * Calls `fn` once, untracked and as its caller's code, the first time `predicate` returns true: at
 * once if it does already, else in the flush of the write that makes it true. Until then
 * `predicate` runs as an effect's body; that effect is disposed before `fn` runs. Returns that
 * effect: disposing it, or its owner, cancels `fn`.
 */
export const when = (predicate: () => boolean, fn: () => void): Effect => {
  // `fn` runs under the caller's owner, which outlives the observer; with none, a root of its own
  const caller = owner();
  const target = caller === undefined ? scope(noop) : caller;
  return effect(() => {
    if (predicate()) {
      // The running effect's own handle: a variable assigned from `effect()` is still unset while
      // its first run, or the flush after it, runs this
      dispose(owner() as Effect);
      within(target, fn);
    }
  });
};
