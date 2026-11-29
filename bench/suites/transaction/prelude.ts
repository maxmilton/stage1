// The transaction suite's app-state prelude (tool/suite.ts `prelude`): every bundle calls it first,
// once at load, before any case. The store suite's core state (signals holding undefined, strings,
// objects and doubles; one effect run and disposed), plus a batch, so the core's fields and the
// batch path are as generalized as an app leaves them. Transactions themselves run per case.
import { batch, dispose, effect, get, set, signal } from "stage1/src/signal.ts";

export const prelude = (): void => {
  // oxlint-disable-next-line unicorn/no-useless-undefined -- the value under test
  const value = signal<unknown>(undefined);
  set(value, "x");
  set(value, {});
  dispose(effect(() => void get(value)));
  batch(() => {
    set(value, 0.5);
  });
};
