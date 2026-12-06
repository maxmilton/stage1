// The table suite's app-state prelude, a copy of the tiers suite's (keep them in step): every tier's
// signal holds a string, an object and a double, under subscriptions of three callback functions,
// all disposed, so no tier keeps fields Smi-only or call sites monomorphic that apps generalize.
import {
  dispose as liteDispose,
  set as liteSet,
  signal as liteSignal,
  sub as liteSub,
} from "stage1/src/lite/signal.ts";
import {
  dispose as semiDispose,
  set as semiSet,
  signal as semiSignal,
  sub as semiSub,
} from "stage1/src/semilite/signal.ts";
import { dispose, set, signal, sub } from "stage1/src/signal.ts";
import {
  dispose as ultraDispose,
  set as ultraSet,
  signal as ultraSignal,
  sub as ultraSub,
} from "stage1/src/ultralite/signal.ts";
import { noop } from "stage1/src/utils.ts";
import { bench } from "../../tool/hosts/globals.ts";

type Tier = [
  signal: (value: unknown) => object,
  set: (signal: never, value: unknown) => void,
  sub: (signal: never, fn: (value: unknown) => void) => object,
  dispose: (handle: never) => void,
];

/**
 * Callbacks of three functions, as an app's subscriptions have. With one (noop alone), JSC inlined
 * it into ultralite's set, and set_idle's loop (no subscription) recompiled through BadType exits
 * at its head: DFG ×4, FTL ×4, bun 0.9–9.4 ms per sample (`bench diag --what=jsc`).
 */
const CALLBACKS: ((value: unknown) => void)[] = [
  noop,
  (value) => {
    bench.benchSink = value;
  },
  (value) => {
    bench.benchSink = [value];
  },
];

const TIERS = [
  [signal, set, sub, dispose],
  [semiSignal, semiSet, semiSub, semiDispose],
  [liteSignal, liteSet, liteSub, liteDispose],
  [ultraSignal, ultraSet, ultraSub, ultraDispose],
] as unknown as Tier[];

export const prelude = (): void => {
  for (const [make, write, observe, drop] of TIERS) {
    // oxlint-disable-next-line unicorn/no-useless-undefined -- the value under test
    const held = make(undefined) as never;
    // A subscription per callback, each written under: ultralite's replaces the last (one per
    // signal); the other tiers' accumulate (one, two, then three at once)
    const made = CALLBACKS.map((fn) => {
      const handle = observe(held, fn);
      write(held, "x");
      write(held, {});
      write(held, 0.5);
      return handle;
    });
    for (const handle of made.toReversed()) drop(handle as never);
  }
};
