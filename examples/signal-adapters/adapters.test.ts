import { expect, test } from "bun:test";
import { set, signal } from "stage1/lite";
import { toObservable, toPreact } from "./adapters.ts";
import { callable, vanillaStore } from "./shapes.ts";

test("the two-way Preact bridge forwards values until disposal", () => {
  const source = signal(0);
  const bridge = toPreact(source);
  expect(bridge.value.value).toBe(0);
  bridge.value.value = 1;
  expect(source.v).toBe(1);
  set(source, 2);
  expect(bridge.value.value).toBe(2);
  bridge.dispose();
  set(source, 3);
  expect(bridge.value.value).toBe(2);
  bridge.value.value = 4;
  expect(source.v).toBe(3);
});

test("RxJS receives the initial value once per subscription", () => {
  const source = signal(0);
  const observable = toObservable(source);
  const values: number[] = [];
  const subscription = observable.subscribe((value) => {
    values.push(value);
  });
  set(source, 1);
  subscription.unsubscribe();
  set(source, 2);
  expect(values).toEqual([0, 1]);
});

test("callable writes undefined and store listeners start on the next change", () => {
  const source = signal<number | undefined>(0);
  const access = callable(source);
  const store = vanillaStore(source);
  const changes: [number | undefined, number | undefined][] = [];
  const stop = store.subscribe((next, previous) => {
    changes.push([next, previous]);
  });
  access(undefined);
  expect(access()).toBeUndefined();
  stop();
  store.setState(2);
  expect(changes).toEqual([[undefined, 0]]);
});
