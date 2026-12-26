// A synchronous reference count available in every tier. Each generation lasts from
// the first acquisition to the last release. The lease allocates no per-holder token.
//
//   const acquire = lease(() => {
//     const ws = new WebSocket(url);
//     return () => ws.close();
//   });
//   const releaseA = acquire();
//   const releaseB = acquire(); // shares the socket
//   releaseA();
//   releaseB(); // closes it
//
// - Release exactly once per acquisition. All callers get the same function, so development
//   checks can detect excess releases only when no outstanding release could be valid.
// - With owners, use `scope(acquire)` or register `defer(acquire())` before creating consumers
//   so they are disposed first. Work created in `start` inherits the first caller's owner.
//   Use `leaseScope` for a producer that must survive that caller.
// - Count the first acquisition before calling `start`. A synchronous write can cause a
//   subscriber to acquire the same generation during startup. If `start` throws, the caller
//   can retry. Throwing while a nested acquisition is still held is unsupported.
// - Clear the cleanup before calling it. A reentrant acquisition can start a new generation
//   even while the old one is stopping. A cleanup error propagates to the releaser without
//   disturbing that new generation. Cyclic leases can keep each other alive indefinitely.

// Dev checks sit behind `process.env.NODE_ENV !== "production"` (../signal.ts): a production build
// drops them, and this module's import of ../dev.ts with them.
// oxlint-disable node/no-process-env no-param-reassign no-use-before-define

import { report } from "../dev.ts";

/** Call to acquire a shared resource. Call the returned release once per acquisition. */
export type Lease = () => () => void;

/**
 * The first acquisition calls `start`. The last release calls its cleanup.
 * Every acquisition returns the same release function. Call it once per acquisition.
 */
export const lease = (start: () => () => void): Lease => {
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

// ── Dev Builds ───────────────────────────────────────────────────────────────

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
