// leaseScope: a lease (./lease.ts) whose generations are scopes under a provider you choose.
//
// EXPERIMENTAL AND UNSTABLE: its API and behaviour may change, or it may be removed, in any
// release. It is `lease` plus four lines; written out, those are the composition this documents.
//
//   const provider = scope(() => {}); // made before the consumers: disposed after them
//   const latest = signal(0); // stable state: it outlives the generations
//   const acquire = leaseScope(provider, () => {
//     const ws = new WebSocket(url);
//     ws.onmessage = (event) => set(latest, Number(event.data));
//     effect(() => …); // producer work: the generation's scope owns it
//     return () => ws.close();
//   });
//   const a = scope(() => {
//     defer(acquire()); // before what uses it
//     effect(() => show(get(latest)));
//   });
//
// The first acquisition makes a scope under `provider` and runs `init` in it, untracked, as
// `scope(init)` does; later ones share it, and the last release disposes it (its work, then the
// cleanup `init` returned). So the resource's effects, subs, computeds, scopes and cleanups belong
// to it, not to the first acquirer: disposing one consumer leaves it running for the others. The
// ownership tree is unchanged: consumers hold a count, not an edge.
//
// What it keeps from the pieces:
// - `lease`'s contract: one release per acquisition (an owner makes it idempotent), its reentrancy,
//   and its errors. `init` throwing disposes what it made (as `scope` does) and leaves the lease
//   stopped.
// - `within`'s: `init` runs at rest when the acquisition does (a scope's body and `within` do not
//   batch), and gives back the owner and tracker it found, so a tracked caller tracks nothing of it.
// - The provider bounds the resource's life: disposing it disposes the running generation, with
//   leases still held. Those releases then do nothing, and so does every lease taken after (as
//   `within` does nothing on a disposed owner): no generation starts again.
//
// Rules:
// - Choose a stable provider: a scope made before the consumers, not the ambient owner (an effect
//   that re-runs, or a consumer, would bring back the first-acquirer problem). Several resources
//   may share one provider.
// - Read generation state (a socket, a computed made in `init`) only while that generation runs.
//   Keep what consumers read in stable signals made outside `init`, or hand out the generation's
//   own in a variable its cleanup clears only if it still holds it (`if (current === c) current =
//   undefined`): a reacquisition during teardown may already have replaced it.
// - A computed made in `init` is cold by lease: it exists, linked to its sources, only while the
//   lease is held, and is disposed with its generation (README "Cold computeds, explicitly").
// - Later callbacks (a message, a timer) keep `owner()` from `init` and create inside
//   `within(that, fn)`: it does nothing once that generation is disposed. Writes to stable signals
//   from such callbacks need their own guard (clear a flag in the cleanup).
// - Teardown is a scope's: the generation's work newest first, then the cleanup `init` returned. So
//   a teardown that needs another lease the generation holds goes in a `defer` made after
//   `defer(other())`, not in that returned cleanup (which runs after the release).
// - The teardown runs under the owner of the code that made the last release, untracked (as any
//   cleanup does): do not create owned work there.
// - Acquire in a stable owner, not in an effect that re-runs: each re-run releases before its body
//   acquires again, so a sole holder stops and restarts the resource.

import { dispose, type Scope, scope, within } from "../signal.ts";
import { lease } from "./lease.ts";

/**
 * EXPERIMENTAL: may change or be removed. A lease whose generations are scopes under `provider`:
 * the first acquisition runs `init` in a new one (`scope(init)`), and the last release disposes
 * it. Once `provider` is disposed, leases do nothing.
 */
// oxlint-disable-next-line typescript/no-invalid-void-type
export const leaseScope = (provider: Scope, init: () => void | (() => void)): (() => () => void) =>
  lease(() => {
    // Undefined once the provider is disposed: no generation, and its release does nothing (not
    // `|| provider`: a release inside the provider's teardown would re-enter it, I8 in ../signal.ts)
    const active = within(provider, () => scope(init));
    return () => {
      if (active) dispose(active);
    };
  });
