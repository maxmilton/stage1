// What examples/disposable/disposable.ts promises: once it has run, `using` disposes an effect,
// scope or computed when its block ends. Type-checked by `bun test --check` (the test scripts) in
// this directory's program (tsconfig.json), where the example's augmentation applies. Run in both
// modes: `bun test` and `NODE_ENV=production bun test`.

import { describe, expect, expectTypeOf, test } from "bun:test";
import {
  type Computed,
  computed,
  defer,
  dispose,
  type Effect,
  effect,
  get,
  type Scope,
  scope,
  set,
  type Signal,
  signal,
} from "stage1";
import "./disposable.ts";

// oxlint-disable-next-line node/no-process-env
const DEV = process.env.NODE_ENV !== "production";

describe("examples/disposable", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf<Effect>().toExtend<Disposable>();
    expectTypeOf<Scope>().toExtend<Disposable>();
    expectTypeOf<Computed<number>>().toExtend<Disposable>();
    expectTypeOf<Signal<number>>().not.toExtend<Disposable>();
  });

  test("an effect made with using is disposed when its block ends", () => {
    expect.assertions(1);
    const source = signal(0);
    const seen: string[] = [];
    {
      // oxlint-disable-next-line no-unused-vars -- disposed when the block ends
      using handle = effect(() => {
        const value = get(source);
        seen.push(`run ${value}`);
        return () => {
          seen.push(`cleanup ${value}`);
        };
      });
      set(source, 1);
    }
    set(source, 2);
    expect(seen).toEqual(["run 0", "cleanup 0", "run 1", "cleanup 1"]);
  });

  test("a scope made with using disposes its children, then calls its cleanup, when its block ends", () => {
    expect.assertions(1);
    const seen: string[] = [];
    {
      // oxlint-disable-next-line no-unused-vars -- disposed when the block ends
      using root = scope(() => {
        defer(() => {
          seen.push("child");
        });
        return () => {
          seen.push("scope");
        };
      });
      seen.push("block");
    }
    expect(seen).toEqual(["block", "child", "scope"]);
  });

  test("an effect disposed inside its using block: the block end does not call its cleanup again", () => {
    expect.assertions(1);
    let calls = 0;
    {
      using handle = effect(() => () => {
        calls++;
      });
      dispose(handle);
    }
    expect(calls).toBe(1);
  });

  test.if(DEV)("dev: a get of a computed after its using block ends throws", () => {
    expect.assertions(1);
    let node: Computed<number>;
    {
      using made = computed(() => 1);
      node = made;
    }
    expect(() => get(node)).toThrow(/^stage1: get of a disposed computed$/u);
  });
});
