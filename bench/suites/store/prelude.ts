// The store suite's app-state prelude (tool/suite.ts `prelude`): every bundle calls it first, once
// at load, before any case. In an app the core's Node and Link fields are already generalized
// (effects, computeds and scopes start at `undefined`; signals hold strings, objects and
// undefined). Without it, a column whose own setup never stores a non-Smi value keeps V8's Node.v
// Smi-only, and its optimized code skips checks a real app pays (chrome TurboFan read4 and
// write_nosub ×1.15–1.19 in favour of such a base).
import { dispose, effect, get, set, signal } from "stage1/src/signal.ts";

export const prelude = (): void => {
  // oxlint-disable-next-line unicorn/no-useless-undefined -- the value under test
  const value = signal<unknown>(undefined);
  set(value, "x");
  set(value, {});
  dispose(effect(() => void get(value)));
  set(value, 0.5);
};
