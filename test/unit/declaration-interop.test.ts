// Import through the export map. Relative imports would test the working tree instead.
import { expect, expectTypeOf, test } from "bun:test";
import * as full from "stage1";
import * as lite from "stage1/lite";
import * as semi from "stage1/semilite";
import type { leaseScope } from "stage1/src/composables/lease-scope.ts";
import * as task from "stage1/src/composables/task.ts";
import type { transaction } from "stage1/src/composables/transaction.ts";
import { ONCLICK } from "stage1/src/events.ts";
import * as liteCore from "stage1/src/lite/signal.ts";
import * as semiCore from "stage1/src/semilite/signal.ts";
import type * as jsCore from "stage1/src/signal.js";
import * as core from "stage1/src/signal.ts";
import * as ultraCore from "stage1/src/ultralite/signal.ts";
import * as ultra from "stage1/ultralite";

test("entry and source paths share each tier's handles", () => {
  expect.assertions(4);
  expect(full.signal).toBe(core.signal);
  expect(semi.signal).toBe(semiCore.signal);
  expect(lite.signal).toBe(liteCore.signal);
  expect(ultra.signal).toBe(ultraCore.signal);

  expectTypeOf(full.get(core.signal(1))).toEqualTypeOf<number>();
  expectTypeOf(core.get(full.signal(1))).toEqualTypeOf<number>();
  expectTypeOf(semi.get(semiCore.signal(1))).toEqualTypeOf<number>();
  expectTypeOf(semiCore.get(semi.signal(1))).toEqualTypeOf<number>();
  expectTypeOf(lite.get(liteCore.signal(1))).toEqualTypeOf<number>();
  expectTypeOf(liteCore.get(lite.signal(1))).toEqualTypeOf<number>();
  expectTypeOf(ultra.get(ultraCore.signal(1))).toEqualTypeOf<number>();
  expectTypeOf(ultraCore.get(ultra.signal(1))).toEqualTypeOf<number>();

  expectTypeOf<typeof core>().toEqualTypeOf<Pick<typeof full, keyof typeof core>>();
  expectTypeOf<typeof jsCore>().toEqualTypeOf<typeof core>();
  expectTypeOf<typeof semiCore>().toEqualTypeOf<Pick<typeof semi, keyof typeof semiCore>>();
  expectTypeOf<typeof liteCore>().toEqualTypeOf<Pick<typeof lite, keyof typeof liteCore>>();
  expectTypeOf<typeof ultraCore>().toEqualTypeOf<Pick<typeof ultra, keyof typeof ultraCore>>();
});

test("source composables and sentinels share the public types", () => {
  expect.assertions(2);
  expect(full.IDLE).toBe(task.IDLE);
  expect(full.ONCLICK).toBe(ONCLICK);
  expectTypeOf<typeof full.ONCLICK>().toEqualTypeOf<typeof ONCLICK>();
  expectTypeOf<typeof full.IDLE>().toEqualTypeOf<typeof task.IDLE>();
  expectTypeOf<full.Task<number>>().toEqualTypeOf<task.Task<number>>();
  expectTypeOf<typeof full.leaseScope>().toEqualTypeOf<typeof leaseScope>();
  expectTypeOf<typeof full.transaction>().toEqualTypeOf<typeof transaction>();
});

test("mixed imports preserve tier and write boundaries", () => {
  expect.assertions(0);
  expectTypeOf((view: core.ReadonlySignal<number>, narrow: lite.Signal<1>) => {
    // @ts-expect-error - readonly view
    full.set(view, 2);
    // @ts-expect-error - invariant writes
    liteCore.set<number>(narrow, 2);
    // @ts-expect-error - fabricated handle
    semi.dispose({});
    // @ts-expect-error - other tier's signal
    full.get(semiCore.signal(1));
    // @ts-expect-error - other tier's computed
    semi.get(core.computed(() => 1));
    // @ts-expect-error - other tier's subscription
    lite.dispose(ultraCore.sub(ultra.signal(1), () => {}));
    // @ts-expect-error - the signal is not a public disposal handle
    ultra.dispose(ultraCore.signal(1));
  }).toBeFunction();
});
