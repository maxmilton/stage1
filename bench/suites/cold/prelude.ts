// The cold suite's app-state prelude (tool/suite.ts `prelude`): every bundle calls it first, once at
// load, before any case. The store suite's core state (signals holding undefined, strings, objects
// and doubles; one effect run and disposed), plus a scope disposed, so the core's Node fields are as
// generalized as an app leaves them. Research columns of another library still run it (it costs them
// nothing they time).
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
