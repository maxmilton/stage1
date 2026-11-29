// The context suite's app-state prelude (tool/suite.ts `prelude`): every bundle calls it first,
// once at load, before any case. The lease suite's (the store suite's core state: signals holding
// undefined, strings, objects and doubles, one effect run and disposed; a scope with a cleanup
// disposed), plus a cleanup node and a `within`, so the core's Node fields are as generalized as an
// app leaves them. Keys and providers are made per case.
import { defer, dispose, effect, get, scope, set, signal, within } from "stage1/src/signal.ts";

export const prelude = (): void => {
  // oxlint-disable-next-line unicorn/no-useless-undefined -- the value under test
  const value = signal<unknown>(undefined);
  set(value, "x");
  set(value, {});
  dispose(effect(() => void get(value)));
  const held = scope(() => () => void get(value));
  within(held, () => {
    defer(() => void get(value));
  });
  dispose(held);
  set(value, 0.5);
};
