// Give each lease generation a scope under a stable provider. Consumers hold a count.
// Disposing the first consumer leaves the producer running for the others.
//
//   const provider = scope(() => {}); // create before consumers so it outlives them
//   const latest = signal(0);
//   const acquire = leaseScope(provider, () => {
//     const ws = new WebSocket(url);
//     ws.onmessage = (event) => set(latest, Number(event.data));
//     return () => ws.close();
//   });
//   const consumer = scope(() => {
//     defer(acquire());
//     effect(() => show(get(latest)));
//   });
//
// - `init` runs untracked without adding a batch. If it throws, the scope disposes its
//   work. The reentrancy and error rules of ./lease.ts apply. A sole holder that releases
//   and reacquires on each effect rerun restarts the resource each time.
// - Keep shared state outside `init`. A computed inside it links to sources on evaluation
//   and is disposed with the generation. For later callbacks, capture `owner()` in `init`
//   and use `within` to limit new work to that generation. Guard late writes to shared state.
// - The last release or provider disposal ends the scope. Cleanup runs untracked under
//   the disposing code's ambient owner. Avoid creating owned resources there.
// - The scope tears down work newest first, then calls the cleanup returned by `init`.
//   Register cleanup that needs another lease with `defer` after acquiring that lease
//   so it runs before the release.
// - An acquisition during the last release's cleanup can start a new generation. Clear
//   a shared reference only if it still points to the old generation. After provider
//   disposal, acquisitions and releases still change the count but cannot start a generation.

import { dispose, type Scope, scope, within } from "../signal.ts";
import { lease } from "./lease.ts";

/**
 * Runs `init` in a child scope of `provider` on the first acquisition. The last release
 * disposes it. Disposing the provider ends the generation and prevents future starts.
 * Balance every acquisition with a release even after provider disposal.
 */
// oxlint-disable-next-line typescript/no-invalid-void-type
export const leaseScope = (provider: Scope, init: () => void | (() => void)): (() => () => void) =>
  lease(() => {
    // A disposed provider yields no scope. Falling back to the provider here could
    // re-enter its disposal during teardown (I8 in ../signal.ts).
    const handle = within(provider, () => scope(init));
    return () => {
      if (handle) dispose(handle);
    };
  });
