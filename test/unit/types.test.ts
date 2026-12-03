import { describe, expect, expectTypeOf, test } from "bun:test";
import type { InferRefs, RefKeys, Refs } from "../../src/types.ts";

describe("Refs", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf<Refs<{ foo: string }>>().toEqualTypeOf<{ foo: Node }>();
    // The `foo: never` twin makes the constraint error say "Property 'foo' is missing", naming the fix.
    expectTypeOf<Refs<{ Foo: Text }>>().toEqualTypeOf<{ Foo: never; foo: never }>();
    expectTypeOf<Refs>().toEqualTypeOf<Record<string, Node>>();
    // Bad keys map to `never`, so a generic `R` stays assignable to `Refs`.
    expectTypeOf(<R extends Refs<R>>(refs: R): Refs => refs).toBeFunction();
  });
});

describe("InferRefs", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf<InferRefs<{ foo: Text }>>().toEqualTypeOf<{
      readonly "~refs"?: { foo: Text } | undefined;
    }>();
    expectTypeOf<InferRefs<{ foo: Text }>>().toExtend<InferRefs<{ foo: Node }>>();
    expectTypeOf<InferRefs<{ foo: Node }>>().not.toExtend<InferRefs<{ foo: Text }>>();
    // Optional, so plain metadata still satisfies typed parameters.
    expectTypeOf<string>().toExtend<string & InferRefs<{ foo: Text }>>();
    expectTypeOf<readonly number[]>().toExtend<readonly number[] & InferRefs<{ foo: Text }>>();
  });
});

describe("RefKeys", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf<RefKeys<{ text: Text; 1: Comment; [Symbol.iterator]: Node }>>().toEqualTypeOf<{
      readonly text: "@text";
    }>();
    // Homomorphic, so `?` and declaration links survive.
    expectTypeOf<RefKeys<{ opt?: Text }>>().toEqualTypeOf<{ readonly opt?: "@opt" }>();
  });
});
