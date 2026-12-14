import { describe, expect, expectTypeOf, test } from "bun:test";
import type { CompileResult } from "../../src/macro.ts";
import type { Checked, TemplateRefs, TemplateRoot } from "../../src/macro/refs.ts";
import type { collect } from "../../src/runtime.ts";
import type { InferRefs, InferRoot, RefKeys, Refs, RefsOf } from "../../src/types.ts";
import type { REF_CASES } from "../fixtures/ref-cases.ts";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

/** The node type behind the name of a DOM interface. */
type NodeNamed<Name> = Name extends keyof typeof globalThis
  ? (typeof globalThis)[Name] extends { prototype: infer Instance }
    ? Instance
    : never
  : never;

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

describe("InferRoot", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf<InferRoot<HTMLDivElement>>().toEqualTypeOf<{
      readonly "~root"?: HTMLDivElement | undefined;
    }>();
    expectTypeOf<InferRoot<HTMLDivElement>>().toExtend<InferRoot<HTMLElement>>();
    expectTypeOf<InferRoot<HTMLElement>>().not.toExtend<InferRoot<HTMLDivElement>>();
    // Optional, so any string still satisfies h().
    expectTypeOf<string>().toExtend<string & InferRoot<HTMLDivElement>>();
  });
});

describe("RefsOf", () => {
  test("types", () => {
    expect.assertions(0);
    interface FooBar {
      foo: HTMLDivElement;
      bar: Text;
    }
    expectTypeOf<RefsOf<CompileResult<FooBar>>>().toEqualTypeOf<
      ReturnType<typeof collect<FooBar>>
    >();
    // @ts-expect-error - only compile()'s result says which refs there are
    expectTypeOf<RefsOf<{ p: number }>>().not.toBeAny();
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

describe("TemplateRefs", () => {
  test("types", () => {
    expect.assertions(0);
    // An attribute, a run of text, and a comment, as compile() reads each
    expectTypeOf<
      TemplateRefs<`
        <p @root class=a>
          <input @field/><b @bold="">@count</b> <i>
            @noun
          </i>
          @tail<!-- @end -->
        </p>
      `>
    >().toEqualTypeOf<{
      root: HTMLParagraphElement;
      field: HTMLInputElement;
      bold: HTMLElement;
      count: Text;
      noun: Text;
      tail: Text;
      end: Comment;
    }>();
    // By tag: HTML in any case, SVG as written, a custom element, and one no map knows
    expectTypeOf<
      TemplateRefs<"<DIV @a><svg @b><linearGradient @c /></svg><x-y @d></x-y><zz @e></zz></DIV>">
    >().toEqualTypeOf<{
      a: HTMLDivElement;
      b: SVGSVGElement;
      c: SVGLinearGradientElement;
      d: HTMLElement;
      e: HTMLElement;
    }>();
    // Quoted values hold no refs, and their ">" and "<" end nothing
    expectTypeOf<
      TemplateRefs<`<a title="it's > @no <b @no>" @a data-x='"> @no'>@text<i class='> @no'></i></a>`>
    >().toEqualTypeOf<{ a: HTMLAnchorElement; text: Text }>();
    // Raw text holds none either, but the element may be one; other text has an "@" inside it
    expectTypeOf<
      TemplateRefs<"<div><style @css>@media print { a > b { } }</style><p>me@home</p><i @i></i></div>">
    >().toEqualTypeOf<{ css: HTMLStyleElement; i: HTMLElement }>();
    // Without refs, or with a template that is no literal, the second argument stands
    expectTypeOf<TemplateRefs<"<p>text</p>">>().toEqualTypeOf<object>();
    expectTypeOf<TemplateRefs<"<p>text</p>", { foo: Text }>>().toEqualTypeOf<{ foo: Text }>();
    expectTypeOf<TemplateRefs<string>>().toEqualTypeOf<object>();
    expectTypeOf<TemplateRefs<string, { foo: Text }>>().toEqualTypeOf<{ foo: Text }>();
    // With an error in it, its other refs stay typed
    expectTypeOf<TemplateRefs<"<p @a>@b<b @a></b>@1</p>">>().toEqualTypeOf<{
      a: HTMLParagraphElement;
      b: Text;
    }>();
    // Regression: a trailing "<" is part of the text ref key.
    expectTypeOf<Checked<"@x<">>().toEqualTypeOf<'Invalid ref key "x<"'>();
    expectTypeOf<Checked<"<p @root>@x<">>().toEqualTypeOf<'Invalid ref key "x<"'>();
    expectTypeOf<TemplateRefs<"<p @root>@x<">>().toEqualTypeOf<{ root: HTMLParagraphElement }>();
    // Around what is not known of an interpolation, the rest is; a key with one in it is left out
    expectTypeOf<
      TemplateRefs<`<li class="${string}"><a @a>${string}</a>@b<i @${string}></i><i @c${number}></i></li>`>
    >().toEqualTypeOf<{ a: HTMLAnchorElement; b: Text }>();
    expectTypeOf<TemplateRefs<`<${string} @a></${string}>`>>().toEqualTypeOf<{ a: Element }>();
    // An interpolation of a few known values, as in a macro of one's own
    expectTypeOf<
      TemplateRefs<`<${"a" | "button"} @root class="${"s" | "l"}">@text</${"a" | "button"}>`>
    >().toEqualTypeOf<{ root: HTMLAnchorElement | HTMLButtonElement; text: Text }>();
    // Each template whose refs it reads otherwise than compile() and the browsers do, or finds wrong
    type Misread<Case> = Case extends readonly [infer Template extends string, string, infer Names]
      ? Equal<
          [TemplateRefs<Template>, Checked<Template>],
          [
            keyof Names extends never
              ? object
              : { -readonly [Key in keyof Names]: NodeNamed<Names[Key]> },
            Template,
          ]
        > extends true
        ? never
        : Template
      : never;
    expectTypeOf<Misread<(typeof REF_CASES)[number]>>().toBeNever();
  });
});

describe("TemplateRoot", () => {
  test("types", () => {
    expect.assertions(0);
    // Each template whose root it reads otherwise than the browsers do
    type Misread<Case> = Case extends readonly [infer Template extends string, infer Name, unknown]
      ? Equal<TemplateRoot<Template>, NodeNamed<Name>> extends true
        ? never
        : Template
      : never;
    expectTypeOf<Misread<(typeof REF_CASES)[number]>>().toBeNever();
    expectTypeOf<TemplateRoot<"text">>().toEqualTypeOf<Text>();
    expectTypeOf<TemplateRoot<`<${string} @root></${string}>`>>().toEqualTypeOf<Element>();
    expectTypeOf<TemplateRoot<`<p>${string}</p>`>>().toEqualTypeOf<HTMLParagraphElement>();
    // Not known: no literal, or one that starts with an interpolation
    expectTypeOf<TemplateRoot<string>>().toEqualTypeOf<unknown>();
    expectTypeOf<TemplateRoot<`${string}<p></p>`>>().toEqualTypeOf<unknown>();
  });
});
