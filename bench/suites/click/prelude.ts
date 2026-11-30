// The click suite's app-state prelude (tool/suite.ts `prelude`): every bundle calls it first, once
// at load, before any case. The lease suite's core state (signals holding undefined, strings,
// objects and doubles; one effect run and disposed; a scope disposed). What an app's dispatcher has
// seen needs the column's own dispatcher, so the cases do that themselves (cases.ts `seeShapes`).
import { dispose, effect, get, scope, set, signal } from "stage1/src/signal.ts";

export const prelude = (): void => {
  // oxlint-disable-next-line unicorn/no-useless-undefined -- the value under test
  const value = signal<unknown>(undefined);
  set(value, "x");
  set(value, {});
  dispose(effect(() => void get(value)));
  dispose(scope(() => () => void get(value)));
  set(value, 0.5);
};
