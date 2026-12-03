// The when suite's app-state prelude (tool/suite.ts `prelude`), the scheduled suite's: every bundle
// calls it first, once at load, before any case. The full core's part is the store suite's
// (signals hold strings, objects and doubles; one effect runs and is disposed); lite's does the
// same with two independent subscriptions on one signal, so neither tier keeps fields Smi-only that
// apps generalize.
import {
  dispose as liteDispose,
  set as liteSet,
  signal as liteSignal,
  sub as liteSub,
} from "stage1/src/lite/signal.ts";
import { dispose, effect, get, set, signal } from "stage1/src/signal.ts";
import { noop } from "stage1/src/utils.ts";

export const prelude = (): void => {
  // oxlint-disable-next-line unicorn/no-useless-undefined -- the value under test
  const value = signal<unknown>(undefined);
  set(value, "x");
  set(value, {});
  dispose(effect(() => void get(value)));
  set(value, 0.5);
  // oxlint-disable-next-line unicorn/no-useless-undefined -- the value under test
  const held = liteSignal<unknown>(undefined);
  const first = liteSub(held, noop);
  const second = liteSub(held, noop);
  liteSet(held, "x");
  liteSet(held, {});
  liteSet(held, 0.5);
  liteDispose(second);
  liteDispose(first);
};
