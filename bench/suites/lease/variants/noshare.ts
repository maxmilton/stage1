// No shared lifetime: every acquisition starts its own generation and its release stops it (the
// scope-only design, a producer per consumer).
// oxlint-disable typescript/no-invalid-void-type -- scope()'s own init type
import { dispose, type Scope, scope, within } from "stage1/src/signal.ts";

export const lease =
  (start: () => () => void): (() => () => void) =>
  () =>
    start();

export const leaseScope =
  (provider: Scope, init: () => void | (() => void)): (() => () => void) =>
  () => {
    const active = within(provider, () => scope(init));
    return () => {
      if (active) dispose(active);
    };
  };

// ── adapter ──
export const meta = { shared: false };
