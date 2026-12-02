// lease: a reference-counted lifetime, with no signals and no owners (every tier exports it).
//
//   const acquire = lease(() => {
//     const ws = new WebSocket(url);
//     return () => ws.close();
//   });
//   const release = acquire(); // the first acquisition starts it
//   acquire(); // shares it
//   release(); // one release per acquisition: the last one stops it
//   release();
//   acquire(); // starts a fresh generation
//
// `start` returns the generation's cleanup. Every acquisition returns the same `release`, and
// neither allocates. Acquiring and releasing are synchronous; the lease schedules nothing.
//
// With owners (`stage1`): `acquire` has a scope's callback shape, so `scope(acquire)` holds a lease
// until that scope is disposed. In an owner that already exists, `defer(acquire())` holds it
// without a scope of its own; acquire before creating what uses the resource, as owners dispose
// newest first. An owner calls the release once, however often it is disposed. Work `start`
// creates belongs to the owner it runs under (the first acquirer's): give the resource an owner of
// its own with `leaseScope` (./lease-scope.ts).
//
// Contract:
// - Release each acquisition exactly once. A release is not idempotent (an owner makes it so). An
//   extra release is a misuse: development builds throw; production ones make the count wrong.
// - `start` throws: the acquisition throws it and the lease stays stopped; acquire again to retry.
// - The cleanup throws: the release throws it, and the lease is stopped already (an owner drops or
//   logs the error, as for any cleanup).
// - The lease clears its cleanup before calling it: a stopped lease holds no generation's state.
//
// Reentrancy:
// - An acquisition during `start` joins the generation being started: a write in `start` at rest
//   (a scope's body and `within` do not batch) may run, before `start` returns, a reader that
//   acquires this lease. Its release may come during `start` or later, as any other.
// - `start` throwing while such an acquisition is held is unsupported: that release refers to a
//   generation that never started. Development builds throw (the error as cause); production ones
//   keep the lease counted with no cleanup until those releases come (the last throws a TypeError).
// - An acquisition during the cleanup (the last release) starts a new generation before the old
//   cleanup returns: the two overlap. A cleanup that throws after that leaves the new one running.
// - Other leases may be acquired and released from `start` and the cleanup (a resource that uses
//   another). A cycle (A's generation holds B, B's holds A) is never released, as with any count.
//
// Dev checks sit behind `process.env.NODE_ENV !== "production"` (../signal.ts): a production build
// drops them, and this module's import of ../dev.ts with them.
// oxlint-disable node/no-process-env no-param-reassign no-use-before-define

import { report } from "../dev.ts";

/**
 * A reference-counted lifetime: the returned `acquire` calls `start` when the count goes from 0 to
 * 1, and the release that brings it back to 0 calls the cleanup `start` returned. Every acquisition
 * returns the same release; release each exactly once.
 */
export const lease = (start: () => () => void): (() => () => void) => {
  let count = 0;
  // The running generation's cleanup; undefined while stopped or starting
  let cleanup: (() => void) | undefined;
  if (process.env.NODE_ENV !== "production") start = checkStart(start);
  const release = (): void => {
    // Stopped, or starting with only the acquisition that starts it (not handed out yet)
    if (
      process.env.NODE_ENV !== "production"
      && (count === 0 || (count === 1 && cleanup === undefined))
    ) {
      report("critical", "lease released more times than it was acquired");
    }
    if (--count === 0) {
      const fn = cleanup as () => void;
      cleanup = undefined;
      fn();
    }
  };
  return () => {
    // Counted before `start`: an acquisition during it joins this generation
    if (count++ === 0) {
      try {
        cleanup = start();
      } catch (error) {
        count--;
        if (process.env.NODE_ENV !== "production" && count !== 0) {
          report("critical", "lease's start threw while an acquisition made during it was held", {
            cause: error,
          });
        }
        throw error;
      }
    }
    return release;
  };
};

// ── Development checks ───────────────────────────────────────────────────────────────

/** Dev builds only: `start`, throwing when it returns no cleanup. */
const checkStart =
  (start: () => () => void): (() => () => void) =>
  () => {
    const cleanup = start();
    if (typeof cleanup !== "function") {
      report("critical", "lease's start returned no cleanup function");
    }
    return cleanup;
  };
