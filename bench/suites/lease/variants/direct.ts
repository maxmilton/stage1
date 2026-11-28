// stage1's lease, and leaseScope written out as one counter (no lease underneath, no closure per
// generation): what composing src/composables/lease-scope.ts over lease.ts costs.
// oxlint-disable typescript/no-invalid-void-type -- scope()'s own init type
import { dispose, type Scope, scope, within } from "stage1/src/signal.ts";

export { lease } from "stage1/src/composables/lease.ts";

export const leaseScope = (
  provider: Scope,
  init: () => void | (() => void),
): (() => () => void) => {
  let refs = 0;
  let active: Scope | undefined;
  const make = (): Scope => scope(init);
  const release = (): void => {
    if (--refs === 0) {
      const current = active;
      active = undefined;
      if (current) dispose(current);
    }
  };
  return () => {
    if (refs++ === 0) {
      try {
        active = within(provider, make);
      } catch (error) {
        refs--;
        throw error;
      }
    }
    return release;
  };
};

// ── adapter ──
export const meta = { shared: true };
