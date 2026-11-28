// A lease whose every acquisition gets its own idempotent release (a closure and its context per
// acquisition), and leaseScope composed over it as src/composables/lease-scope.ts composes over lease.
// oxlint-disable typescript/no-invalid-void-type -- scope()'s own init type
import { dispose, type Scope, scope, within } from "stage1/src/signal.ts";

export const lease = (start: () => () => void): (() => () => void) => {
  let refs = 0;
  let stop: (() => void) | undefined;
  return () => {
    if (refs++ === 0) {
      try {
        stop = start();
      } catch (error) {
        refs--;
        throw error;
      }
    }
    let live = true;
    return () => {
      if (live) {
        live = false;
        if (--refs === 0) {
          const fn = stop as () => void;
          stop = undefined;
          fn();
        }
      }
    };
  };
};

export const leaseScope = (provider: Scope, init: () => void | (() => void)): (() => () => void) =>
  lease(() => {
    const active = within(provider, () => scope(init));
    return () => {
      if (active) dispose(active);
    };
  });

// ── adapter ──
export const meta = { shared: true };
