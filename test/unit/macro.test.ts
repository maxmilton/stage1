import { describe, expect, expectTypeOf, onTestFinished, spyOn, test } from "bun:test";
import { compile } from "../../src/macro.ts" with { type: "macro" };
import {
  compile as compileNoMacro,
  type CompileOptions,
  type CompileResult,
} from "../../src/macro.ts";
import { STEPS } from "../../src/macro/paths.ts";
import type { Checked } from "../../src/macro/refs.ts";
import type { InferRefs, InferRoot, Refs } from "../../src/types.ts";
import { ACCEPTED_TEMPLATES, END_TAG_CASES } from "../fixtures/parser-cases.ts";
import { REF_CASES } from "../fixtures/ref-cases.ts";

// Readable `p`: the ref count + 48 as a char, then R root, F firstChild, N
// nextSibling, L lastChild, U parentNode, P previousSibling; lowercase also
// saves the node reached. Encoded as "0" + step code, + 8 to save.
const encode = (steps: string) =>
  steps[0]
  + steps
    .slice(1)
    .replaceAll(/[a-z]/giu, (step) =>
      String.fromCodePoint(
        48 + STEPS.indexOf(step.toUpperCase()) + (step === step.toLowerCase() ? 8 : 0),
      ),
    );

describe("compile", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf(compileNoMacro).not.toBeAny();
    expectTypeOf(compileNoMacro).toBeFunction();
    // `?:` and `| undefined` are both required under `exactOptionalPropertyTypes`.
    expectTypeOf(compileNoMacro).parameters.toEqualTypeOf<
      [template: string, options?: CompileOptions | undefined]
    >();
    expectTypeOf<CompileOptions>().toEqualTypeOf<{ keepSpaces?: boolean; keepEndTags?: boolean }>();
    expectTypeOf(compileNoMacro).returns.not.toBeAny();
    expectTypeOf(compileNoMacro).returns.not.toBeNever();
    // Erased: `R` resolves to its `Refs<R>` constraint.
    expectTypeOf(compileNoMacro).returns.toEqualTypeOf<CompileResult<Refs>>();
    expectTypeOf(compileNoMacro).returns.toEqualTypeOf<{
      html: string;
      k: readonly string[];
      d: readonly number[] & InferRefs<Refs>;
      p: string & InferRefs<Refs>;
      ref: Readonly<Record<string, `@${string}`>>;
      success: boolean;
    }>();
    // The `= object` default applies only at a call site.
    expectTypeOf(() => compileNoMacro(String())).returns.toEqualTypeOf<CompileResult<object>>();
    // A literal template gives its refs' and root's types, with options too; an explicit `R` still wins.
    expectTypeOf(() =>
      compileNoMacro("<p @foo>@bar</p>", { keepSpaces: true }),
    ).returns.toEqualTypeOf<
      CompileResult<{ foo: HTMLParagraphElement; bar: Text }, HTMLParagraphElement>
    >();
    expectTypeOf(() => compileNoMacro<{ foo: Element }>("<p @foo>@bar</p>")).returns.toEqualTypeOf<
      CompileResult<{ foo: Element }>
    >();

    // An error in a template's refs shows in the editor, unless it is in what is not known.
    expectTypeOf((unknown: string) => {
      // @ts-expect-error - duplicate ref key "a", on a tag right after the text
      compileNoMacro("<p>@a<b @a></b></p>");
      // @ts-expect-error - multiple ref markers on one element
      compileNoMacro('<p @a class="b" @c></p>');
      // @ts-expect-error - the same, each on a line of its own
      compileNoMacro("<p\n@a\n@c></p>");
      // @ts-expect-error - invalid ref key: text after it is part of it, at any length
      compileNoMacro("<p>@count items left in a list as long as this one and more</p>");
      // @ts-expect-error - invalid ref key: so is a "<" that starts no tag
      compileNoMacro("<p>@a < b</p>");
      // @ts-expect-error - invalid ref key: only an element's is lowercased
      compileNoMacro("<p><!-- @Foo --></p>");
      // @ts-expect-error - invalid ref key: it must start with a letter
      compileNoMacro("<p @1></p>");
      compileNoMacro(unknown);
      compileNoMacro(`<p @${unknown}>@b ${unknown}</p>`);
      // @ts-expect-error - duplicate ref key "a", around an interpolation
      compileNoMacro(`<p @a>${unknown}<b @a></b></p>`);
    }).toBeFunction();
    // The editor shows the message as the type the template should have had.
    expectTypeOf<Checked<"<p @a><b @a></b></p>">>().toEqualTypeOf<'Duplicate ref key "a"'>();

    // Interfaces have no implicit index signature, so `R extends Refs` alone would reject them.
    interface FooBar {
      foo: HTMLDivElement;
      bar: Text;
    }
    expectTypeOf(compileNoMacro<FooBar>).returns.toEqualTypeOf<CompileResult<FooBar>>();
    // `html` carries the root's type so `h()` can infer it; a plain string if it is not known.
    expectTypeOf<CompileResult<FooBar, HTMLDivElement>["html"]>().toEqualTypeOf<
      string & InferRoot<HTMLDivElement>
    >();
    // `d` carries `R` so `collect()` can infer it.
    expectTypeOf<CompileResult<FooBar>["d"]>().toEqualTypeOf<
      readonly number[] & InferRefs<FooBar>
    >();
    // `p` carries `R` so `collect()` can infer it.
    expectTypeOf<CompileResult<FooBar>["p"]>().toEqualTypeOf<string & InferRefs<FooBar>>();
    // Name-keyed, not ordinal, so `Refs` key order cannot leak into the type.
    expectTypeOf<CompileResult<FooBar>["ref"]>().toEqualTypeOf<{
      readonly bar: "@bar";
      readonly foo: "@foo";
    }>();
    // @ts-expect-error - ref values must be Nodes
    expectTypeOf(compileNoMacro<{ foo: string }>);
    // @ts-expect-error - ref keys must be lowercase; browsers normalise attribute names
    expectTypeOf(compileNoMacro<{ Foo: HTMLDivElement }>);
    // @ts-expect-error - regression: a lowercase twin key must not let an uppercase one pass
    expectTypeOf(compileNoMacro<{ foo: Text; Foo: Comment }>);
    // @ts-expect-error - regression: ref keys must be strings; numeric keys were dropped
    expectTypeOf(compileNoMacro<{ 1: Text }>);
  });

  test("is a function", () => {
    expect.assertions(2);
    expect(compileNoMacro).toBeFunction();
    expect(compileNoMacro).not.toBeClass();
  });

  test("expects 2 parameters (1 optional)", () => {
    expect.assertions(1);
    expect(compileNoMacro).toHaveParameters(1, 1);
  });

  test("returns an object", () => {
    expect.assertions(1);
    const meta = compile(/* html */ "<div></div>");
    expect(meta).toBePlainObject();
  });

  test('returns "html" property with string value', () => {
    expect.assertions(2);
    const meta = compile(/* html */ "<div></div>");
    expect(meta).toHaveProperty("html");
    expect(meta.html).toBeString();
  });

  test('returns "k" property with array value', () => {
    expect.assertions(2);
    const meta = compile(/* html */ "<div></div>");
    expect(meta).toHaveProperty("k");
    expect(meta.k).toBeArray();
  });

  test('returns "d" property with array value', () => {
    expect.assertions(2);
    const meta = compile(/* html */ "<div></div>");
    expect(meta).toHaveProperty("d");
    expect(meta.d).toBeArray();
  });

  test('returns "p" property with string value', () => {
    expect.assertions(2);
    const meta = compile(/* html */ "<div></div>");
    expect(meta).toHaveProperty("p");
    expect(meta.p).toBeString();
  });

  test('returns "ref" property with object value', () => {
    expect.assertions(2);
    const meta = compile(/* html */ "<div></div>");
    expect(meta).toHaveProperty("ref");
    expect(meta.ref).toBePlainObject();
  });

  test('returns "success" property with boolean value', () => {
    expect.assertions(2);
    const meta = compile(/* html */ "<div></div>");
    expect(meta).toHaveProperty("success");
    expect(meta.success).toBeBoolean();
  });

  test("does not return any other properties", () => {
    expect.assertions(2);
    const meta = compile(/* html */ "<div></div>");
    const properties = Object.keys(meta);
    expect(properties).toEqual(["html", "k", "d", "p", "ref", "success"]);
    expect(properties).toHaveLength(6);
  });

  test("has empty ref metadata when no node refs", () => {
    expect.assertions(5);
    const meta = compile(/* html */ "<div></div>");
    expect(meta.success).toBeTrue();
    expect(meta.k).toBeEmpty();
    expect(meta.d).toBeEmpty();
    expect(meta.p).toBe("0");
    expect(meta.ref).toBeEmptyObject();
  });

  test("has empty ref metadata when no text refs", () => {
    expect.assertions(5);
    const meta = compile(/* html */ "<div>a</div>");
    expect(meta.success).toBeTrue();
    expect(meta.k).toBeEmpty();
    expect(meta.d).toBeEmpty();
    expect(meta.p).toBe("0");
    expect(meta.ref).toBeEmptyObject();
  });

  test("has empty ref metadata when no comment refs", () => {
    expect.assertions(5);
    const meta = compile(/* html */ "<div><!-- a --></div>");
    expect(meta.success).toBeTrue();
    expect(meta.k).toBeEmpty();
    expect(meta.d).toBeEmpty();
    expect(meta.p).toBe("0");
    expect(meta.ref).toBeEmptyObject();
  });

  test("has 1 k, d, and ref properties when 1 node ref", () => {
    expect.assertions(4);
    const meta = compile(/* html */ "<div @a></div>");
    expect(meta.success).toBeTrue();
    expect(meta.k).toHaveLength(1);
    expect(meta.d).toHaveLength(1);
    expect(Object.keys(meta.ref)).toHaveLength(1);
  });

  test("has 1 k, d, and ref properties when 1 text ref", () => {
    expect.assertions(4);
    const meta = compile(/* html */ "<div>@a</div>");
    expect(meta.success).toBeTrue();
    expect(meta.k).toHaveLength(1);
    expect(meta.d).toHaveLength(1);
    expect(Object.keys(meta.ref)).toHaveLength(1);
  });

  test("has 1 k, d, and ref properties when 1 comment ref", () => {
    expect.assertions(4);
    const meta = compile(/* html */ "<div><!-- @a --></div>");
    expect(meta.success).toBeTrue();
    expect(meta.k).toHaveLength(1);
    expect(meta.d).toHaveLength(1);
    expect(Object.keys(meta.ref)).toHaveLength(1);
  });

  test("has 1 k, d, and ref properties when 1 text ref with whitespace", () => {
    expect.assertions(4);
    const meta = compile(/* html */ "<div> @a</div>");
    expect(meta.success).toBeTrue();
    expect(meta.k).toHaveLength(1);
    expect(meta.d).toHaveLength(1);
    expect(Object.keys(meta.ref)).toHaveLength(1);
  });

  test("has 1 k, d, and ref properties when 1 comment ref with whitespace", () => {
    expect.assertions(4);
    const meta = compile(/* html */ "<div><!--  @a --></div>");
    expect(meta.success).toBeTrue();
    expect(meta.k).toHaveLength(1);
    expect(meta.d).toHaveLength(1);
    expect(Object.keys(meta.ref)).toHaveLength(1);
  });

  test("has 3 k, d, and ref properties when 3 node refs", () => {
    expect.assertions(4);
    const meta = compile(/* html */ "<div @a><div @b></div><div @c></div></div>");
    expect(meta.success).toBeTrue();
    expect(meta.k).toHaveLength(3);
    expect(meta.d).toHaveLength(3);
    expect(Object.keys(meta.ref)).toHaveLength(3);
  });

  test("has 3 k, d, and ref properties when 3 text refs", () => {
    expect.assertions(4);
    const meta = compile(/* html */ "<div>@a<div>@b</div><div>@c</div></div>");
    expect(meta.success).toBeTrue();
    expect(meta.k).toHaveLength(3);
    expect(meta.d).toHaveLength(3);
    expect(Object.keys(meta.ref)).toHaveLength(3);
  });

  test("has 3 k, d, and ref properties when 3 comment refs", () => {
    expect.assertions(4);
    const meta = compile(/* html */ "<div><!-- @a --><!-- @b --><!-- @c --></div>");
    expect(meta.success).toBeTrue();
    expect(meta.k).toHaveLength(3);
    expect(meta.d).toHaveLength(3);
    expect(Object.keys(meta.ref)).toHaveLength(3);
  });

  test("has 3 k, d, and ref properties when node + text + comment refs", () => {
    expect.assertions(4);
    const meta = compile(/* html */ "<div @a><div>@b</div><!-- @c --></div>");
    expect(meta.success).toBeTrue();
    expect(meta.k).toHaveLength(3);
    expect(meta.d).toHaveLength(3);
    expect(Object.keys(meta.ref)).toHaveLength(3);
  });

  test("has 3 k, d, and ref properties when 3 node refs with whitespace", () => {
    expect.assertions(4);
    const meta = compile(/* html */ `
      <div>
        <div @a></div>
        <div @b></div>
        <div @c></div>
      </div>
    `);
    expect(meta.success).toBeTrue();
    expect(meta.k).toHaveLength(3);
    expect(meta.d).toHaveLength(3);
    expect(Object.keys(meta.ref)).toHaveLength(3);
  });

  test("has 3 k, d, and ref properties when 3 text refs with whitespace", () => {
    expect.assertions(4);
    const meta = compile(/* html */ `
      <div>
        <div> @a</div>
        <div>@b </div>
        <div>
          @c
        </div>
      </div>
    `);
    expect(meta.success).toBeTrue();
    expect(meta.k).toHaveLength(3);
    expect(meta.d).toHaveLength(3);
    expect(Object.keys(meta.ref)).toHaveLength(3);
  });

  test("has 3 k, d, and ref properties when 3 comment refs with whitespace", () => {
    expect.assertions(4);
    const meta = compile(/* html */ `
      <div>
        <div><!--  @a --></div>
        <div><!-- @b  --></div>
        <div><!--
          @c
        --></div>
      </div>
    `);
    expect(meta.success).toBeTrue();
    expect(meta.k).toHaveLength(3);
    expect(meta.d).toHaveLength(3);
    expect(Object.keys(meta.ref)).toHaveLength(3);
  });

  test("has 3 k, d, and ref properties when 3 node refs with messy whitespace", () => {
    expect.assertions(4);
    const meta = compile(
      /* html */ "\n\n\t<div><div     @a  ></div> \t\t\n\n\n<div \f\n\r\t\v\u0020\u00A0\u1680\u2000\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF @b></  div> <div @c></\n\tdiv>\n\n</div>\n",
    );
    expect(meta.success).toBeTrue();
    expect(meta.k).toHaveLength(3);
    expect(meta.d).toHaveLength(3);
    expect(Object.keys(meta.ref)).toHaveLength(3);
  });

  // Escaping is emergent: "@" is a marker only as the first character, and nothing strips the backslash.

  test("has empty ref metadata when escaped node ref", () => {
    expect.assertions(6);
    const meta = compile(/* html */ "<div \\@a></div>", { keepEndTags: true });
    expect(meta.success).toBeTrue();
    expect(meta.k).toBeEmpty();
    expect(meta.d).toBeEmpty();
    expect(meta.p).toBe("0");
    expect(meta.ref).toBeEmptyObject();
    expect(meta.html).toBe(/* html */ "<div \\@a></div>");
  });

  test("has empty ref metadata when escaped text ref", () => {
    expect.assertions(6);
    const meta = compile(/* html */ "<div>\\@a</div>", { keepEndTags: true });
    expect(meta.success).toBeTrue();
    expect(meta.k).toBeEmpty();
    expect(meta.d).toBeEmpty();
    expect(meta.p).toBe("0");
    expect(meta.ref).toBeEmptyObject();
    expect(meta.html).toBe(/* html */ "<div>\\@a</div>");
  });

  test("has empty ref metadata when escaped comment ref", () => {
    expect.assertions(6);
    const meta = compile(/* html */ "<div><!-- \\@a --></div>", { keepEndTags: true });
    expect(meta.success).toBeTrue();
    expect(meta.k).toBeEmpty();
    expect(meta.d).toBeEmpty();
    expect(meta.p).toBe("0");
    expect(meta.ref).toBeEmptyObject();
    expect(meta.html).toBe(/* html */ "<div></div>");
  });

  test("has empty ref metadata when escaped node ref with value", () => {
    expect.assertions(6);
    const meta = compile(/* html */ '<div \\@a="x"></div>', { keepEndTags: true });
    expect(meta.success).toBeTrue();
    expect(meta.k).toBeEmpty();
    expect(meta.d).toBeEmpty();
    expect(meta.p).toBe("0");
    expect(meta.ref).toBeEmptyObject();
    expect(meta.html).toBe(/* html */ '<div \\@a="x"></div>');
  });

  test("has empty ref metadata when html escaped @ text", () => {
    expect.assertions(6);
    const meta = compile(/* html */ "<div>&#64;</div>", { keepEndTags: true });
    expect(meta.success).toBeTrue();
    expect(meta.k).toBeEmpty();
    expect(meta.d).toBeEmpty();
    expect(meta.p).toBe("0");
    expect(meta.ref).toBeEmptyObject();
    expect(meta.html).toBe(/* html */ "<div>&#64;</div>");
  });

  test("has empty ref metadata when node marker is not the first character", () => {
    expect.assertions(6);
    const meta = compile(/* html */ "<div a@b></div>", { keepEndTags: true });
    expect(meta.success).toBeTrue();
    expect(meta.k).toBeEmpty();
    expect(meta.d).toBeEmpty();
    expect(meta.p).toBe("0");
    expect(meta.ref).toBeEmptyObject();
    expect(meta.html).toBe(/* html */ "<div a@b></div>");
  });

  test("has empty ref metadata when text marker is not the first character", () => {
    expect.assertions(6);
    const meta = compile(/* html */ "<div>a@b</div>", { keepEndTags: true });
    expect(meta.success).toBeTrue();
    expect(meta.k).toBeEmpty();
    expect(meta.d).toBeEmpty();
    expect(meta.p).toBe("0");
    expect(meta.ref).toBeEmptyObject();
    expect(meta.html).toBe(/* html */ "<div>a@b</div>");
  });

  test("has empty ref metadata when comment marker is not the first character", () => {
    expect.assertions(5);
    const meta = compile(/* html */ "<div><!-- a@b --></div>", { keepEndTags: true });
    expect(meta.success).toBeTrue();
    expect(meta.k).toBeEmpty();
    expect(meta.d).toBeEmpty();
    expect(meta.p).toBe("0");
    expect(meta.html).toBe(/* html */ "<div></div>");
  });

  test("uses the last node ref when an element has several", () => {
    expect.assertions(4);
    // @ts-expect-error - multiple ref markers
    const meta = compile(/* html */ "<div @a @b></div>", { keepEndTags: true });
    expect(meta.k).toEqual(["b"]);
    expect(meta.d).toEqual([0]);
    expect(meta.ref).toHaveProperty("b", 0);
    expect(meta.html).toBe(/* html */ "<div></div>");
  });

  test.each(REF_CASES)("finds the refs in %j", (template, _root, refs) => {
    expect.assertions(2);
    const meta = compileNoMacro(template);
    expect(meta.success).toBeTrue();
    expect(meta.k).toEqual(Object.keys(refs));
  });

  // HTMLRewriter lowercases attribute names, so a node ref key can't be non-lowercase.
  test.each([/* html */ "<div @Foo></div>", /* html */ "<div @fOo></div>"])(
    "lowercases the node ref key in %j",
    (template) => {
      expect.assertions(2);
      const meta = compileNoMacro(template);
      expect(meta.success).toBeTrue();
      expect(meta.k).toEqual(["foo"]);
    },
  );

  const invalidRefKeys = ["", "1", "_", "-", "@", "🙂"];
  const validRefKeys = ["a1", "a_", "a-", "a1_-"];

  // Invalid names still compile fully, with success false, so the output can be debugged.
  // Serial: spies on the global console.error.
  describe.serial.each(invalidRefKeys)('invalid ref key "%s"', (refKey) => {
    test("collects node ref", () => {
      expect.assertions(5);
      // oxlint-disable-next-line no-underscore-dangle
      using _consoleSpy = spyOn(console, "error").mockImplementation(() => {});
      const meta = compileNoMacro(/* html */ `<div @${refKey}></div>`, { keepEndTags: true });
      expect(meta.success).toBeFalse();
      expect(meta.k).toEqual([refKey]);
      expect(meta.d).toEqual([0]);
      expect(meta.ref).toEqual({ [refKey]: 0 });
      expect(meta.html).toBe(/* html */ "<div></div>");
    });

    test("collects text ref", () => {
      expect.assertions(5);
      // oxlint-disable-next-line no-underscore-dangle
      using _consoleSpy = spyOn(console, "error").mockImplementation(() => {});
      const meta = compileNoMacro(/* html */ `<div>@${refKey}</div>`, { keepEndTags: true });
      expect(meta.success).toBeFalse();
      expect(meta.k).toEqual([refKey]);
      expect(meta.d).toEqual([1]);
      expect(meta.ref).toEqual({ [refKey]: 0 });
      expect(meta.html).toBe(/* html */ "<div> </div>");
    });

    test("collects comment ref", () => {
      expect.assertions(5);
      // oxlint-disable-next-line no-underscore-dangle
      using _consoleSpy = spyOn(console, "error").mockImplementation(() => {});
      const meta = compileNoMacro(/* html */ `<div><!-- @${refKey} --></div>`, {
        keepEndTags: true,
      });
      expect(meta.success).toBeFalse();
      expect(meta.k).toEqual([refKey]);
      expect(meta.d).toEqual([1]);
      expect(meta.ref).toEqual({ [refKey]: 0 });
      expect(meta.html).toBe(/* html */ "<div><!></div>");
    });
  });

  describe.each(validRefKeys)('valid ref key "%s"', (refKey) => {
    test("collects node ref", () => {
      expect.assertions(5);
      const meta = compileNoMacro(/* html */ `<div @${refKey}></div>`, { keepEndTags: true });
      expect(meta.success).toBeTrue();
      expect(meta.k).toEqual([refKey]);
      expect(meta.d).toEqual([0]);
      expect(meta.ref).toEqual({ [refKey]: 0 });
      expect(meta.html).toBe(/* html */ "<div></div>");
    });

    test("collects text ref", () => {
      expect.assertions(5);
      const meta = compileNoMacro(/* html */ `<div>@${refKey}</div>`, { keepEndTags: true });
      expect(meta.success).toBeTrue();
      expect(meta.k).toEqual([refKey]);
      expect(meta.d).toEqual([1]);
      expect(meta.ref).toEqual({ [refKey]: 0 });
      expect(meta.html).toBe(/* html */ "<div> </div>");
    });

    test("collects comment ref", () => {
      expect.assertions(5);
      const meta = compileNoMacro(/* html */ `<div><!-- @${refKey} --></div>`, {
        keepEndTags: true,
      });
      expect(meta.success).toBeTrue();
      expect(meta.k).toEqual([refKey]);
      expect(meta.d).toEqual([1]);
      expect(meta.ref).toEqual({ [refKey]: 0 });
      expect(meta.html).toBe(/* html */ "<div><!></div>");
    });
  });

  test("collects node ref with value", () => {
    expect.assertions(5);
    const meta = compileNoMacro(/* html */ '<div @a="x"></div>', { keepEndTags: true });
    expect(meta.success).toBeTrue();
    expect(meta.k).toEqual(["a"]);
    expect(meta.d).toEqual([0]);
    expect(meta.ref).toHaveProperty("a", 0);
    expect(meta.html).toBe(/* html */ "<div></div>");
  });

  test("has correct meta properties when 3 node refs", () => {
    expect.assertions(7);
    const meta = compile(/* html */ "<div @a><div @b></div><div @c></div></div>");
    expect(meta.success).toBeTrue();
    expect(meta.k).toEqual(["a", "b", "c"]);
    expect(meta.d).toEqual([0, 1, 1]);
    expect(meta.ref).toHaveProperty("a", 0);
    expect(meta.ref).toHaveProperty("b", 1);
    expect(meta.ref).toHaveProperty("c", 2);
    expect(Object.keys(meta.ref)).toHaveLength(3);
  });

  test("has correct meta properties when 3 text refs", () => {
    expect.assertions(7);
    const meta = compile(/* html */ "<div>@a<div>@b</div><div>@c</div></div>");
    expect(meta.success).toBeTrue();
    expect(meta.k).toEqual(["a", "b", "c"]);
    expect(meta.d).toEqual([1, 2, 2]);
    expect(meta.ref).toHaveProperty("a", 0);
    expect(meta.ref).toHaveProperty("b", 1);
    expect(meta.ref).toHaveProperty("c", 2);
    expect(Object.keys(meta.ref)).toHaveLength(3);
  });

  test("has correct meta properties when 3 comment refs", () => {
    expect.assertions(7);
    const meta = compile(/* html */ "<div><!-- @a --><!-- @b --><!-- @c --></div>");
    expect(meta.success).toBeTrue();
    expect(meta.k).toEqual(["a", "b", "c"]);
    expect(meta.d).toEqual([1, 1, 1]);
    expect(meta.ref).toHaveProperty("a", 0);
    expect(meta.ref).toHaveProperty("b", 1);
    expect(meta.ref).toHaveProperty("c", 2);
    expect(Object.keys(meta.ref)).toHaveLength(3);
  });

  test("has correct meta properties when node + text + comment refs", () => {
    expect.assertions(7);
    const meta = compile(/* html */ "<div @a><div>@b</div><!-- @c --></div>");
    expect(meta.success).toBeTrue();
    expect(meta.k).toEqual(["a", "b", "c"]);
    expect(meta.d).toEqual([0, 2, 1]);
    expect(meta.ref).toHaveProperty("a", 0);
    expect(meta.ref).toHaveProperty("b", 1);
    expect(meta.ref).toHaveProperty("c", 2);
    expect(Object.keys(meta.ref)).toHaveLength(3);
  });

  test("has correct meta properties when 3 node refs with whitespace", () => {
    expect.assertions(7);
    const meta = compile(/* html */ `
      <div>
        <div @a></div>
        <div @b></div>
        <div @c></div>
      </div>
    `);
    expect(meta.success).toBeTrue();
    expect(meta.k).toEqual(["a", "b", "c"]);
    expect(meta.d).toEqual([1, 1, 1]);
    expect(meta.ref).toHaveProperty("a", 0);
    expect(meta.ref).toHaveProperty("b", 1);
    expect(meta.ref).toHaveProperty("c", 2);
    expect(Object.keys(meta.ref)).toHaveLength(3);
  });

  test("has correct meta properties when 3 text refs with whitespace", () => {
    expect.assertions(7);
    const meta = compile(/* html */ `
      <div>
        <div> @a</div>
        <div>@b </div>
        <div>
          @c
        </div>
      </div>
    `);
    expect(meta.success).toBeTrue();
    expect(meta.k).toEqual(["a", "b", "c"]);
    expect(meta.d).toEqual([2, 2, 2]);
    expect(meta.ref).toHaveProperty("a", 0);
    expect(meta.ref).toHaveProperty("b", 1);
    expect(meta.ref).toHaveProperty("c", 2);
    expect(Object.keys(meta.ref)).toHaveLength(3);
  });

  test("has correct meta properties when 3 comment refs with whitespace", () => {
    expect.assertions(7);
    const meta = compile(/* html */ `
      <div>
        <div><!--  @a --></div>
        <div><!-- @b  --></div>
        <div><!--
          @c
        --></div>
      </div>
    `);
    expect(meta.success).toBeTrue();
    expect(meta.k).toEqual(["a", "b", "c"]);
    expect(meta.d).toEqual([2, 2, 2]);
    expect(meta.ref).toHaveProperty("a", 0);
    expect(meta.ref).toHaveProperty("b", 1);
    expect(meta.ref).toHaveProperty("c", 2);
    expect(Object.keys(meta.ref)).toHaveLength(3);
  });

  test("has correct meta properties when 3 node refs with messy whitespace", () => {
    expect.assertions(7);
    const meta = compile(
      /* html */ "\n\n\t<div><div     @a  ></div> \t\t\n\n\n<div \f\r\t\v\u0020\u00A0\u1680\u2000\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF @b></  div> <div @c></\n\tdiv>\n\n</div>\n",
    );
    expect(meta.success).toBeTrue();
    expect(meta.k).toEqual(["a", "b", "c"]);
    expect(meta.d).toEqual([1, 1, 1]);
    expect(meta.ref).toHaveProperty("a", 0);
    expect(meta.ref).toHaveProperty("b", 1);
    expect(meta.ref).toHaveProperty("c", 2);
    expect(Object.keys(meta.ref)).toHaveLength(3);
  });

  // A single backslash is a useless JS escape, so these templates contain a plain "@a".
  test("has correct meta properties when wrong escaped node ref", () => {
    expect.assertions(5);
    // oxlint-disable-next-line no-useless-escape
    const meta = compile(/* html */ "<div \@a></div>");
    expect(meta.success).toBeTrue();
    expect(meta.k).toEqual(["a"]);
    expect(meta.d).toEqual([0]);
    expect(meta.ref).toHaveProperty("a", 0);
    expect(Object.keys(meta.ref)).toHaveLength(1);
  });

  test("has correct meta properties when wrong escaped text ref", () => {
    expect.assertions(5);
    // oxlint-disable-next-line no-useless-escape
    const meta = compile(/* html */ "<div>\@a</div>");
    expect(meta.success).toBeTrue();
    expect(meta.k).toEqual(["a"]);
    expect(meta.d).toEqual([1]);
    expect(meta.ref).toHaveProperty("a", 0);
    expect(Object.keys(meta.ref)).toHaveLength(1);
  });

  test("has correct meta properties when wrong escaped comment ref", () => {
    expect.assertions(5);
    // oxlint-disable-next-line no-useless-escape
    const meta = compile(/* html */ "<div><!-- \@a --></div>");
    expect(meta.success).toBeTrue();
    expect(meta.k).toEqual(["a"]);
    expect(meta.d).toEqual([1]);
    expect(meta.ref).toHaveProperty("a", 0);
    expect(Object.keys(meta.ref)).toHaveLength(1);
  });

  describe("path steps", () => {
    test.each([
      [/* html */ "<div></div>", "0"],
      [/* html */ "<div @a></div>", "1r"],
      [/* html */ "<!-- @a -->", "1r"],
      [/* html */ "<div>@a</div>", "1f"],
      [/* html */ "<div><i @a></i><i></i></div>", "1f"],
      // Entered from whichever end of the children is closer
      [/* html */ "<div><i></i><b></b>@a</div>", "1l"],
      [/* html */ "<div><i></i><b @a></b><i></i><i></i></div>", "1Fn"],
      [/* html */ "<div><i></i><i></i><b @a></b><i></i></div>", "1Lp"],
      [/* html */ "<div><p><i>@a</i></p></div>", "1FFf"],
      [/* html */ "<div><i @a></i><b @b></b></div>", "2fn"],
      // Skips the ref-free <p> subtree with one step
      [/* html */ "<div><p><i></i><i></i></p><b @a></b><i></i></div>", "1Fn"],
      // Climbs from the previous ref
      [/* html */ "<div><p><i @a></i></p><b @b></b><i></i></div>", "2FfUn"],
      // Climbs to the parent and enters from the far end
      [
        /* html */ "<div><section><i @a></i><b></b><b></b><b></b><b @b></b></section></div>",
        "2FfUl",
      ],
      // Restarts from the root rather than climb back out
      [/* html */ "<div><p><i @a></i></p><b @b></b></div>", "2FfRl"],
      [/* html */ "<div @a><p @b>@c</p></div>", "3rff"],
      // Takes a route that costs as much or more now when the siblings it
      // visits make later refs cheaper
      [/* html */ "<div><i></i><b @a></b><i @b></i></div>", "2Lpn"],
      [/* html */ "<div><i></i><b @a></b><i @b></i><i @c></i></div>", "3LPpnn"],
    ])("encodes %j as %j", (template, steps) => {
      expect.assertions(2);
      const meta = compileNoMacro(template);
      expect(meta.success).toBeTrue();
      expect(meta.p).toBe(encode(steps));
    });

    test("reaches a ref past a long run of siblings from the nearer end", () => {
      expect.assertions(2);
      const meta = compileNoMacro(
        `<div>${"<i></i>".repeat(5000)}<b @a></b>${"<i></i>".repeat(10)}</div>`,
      );
      expect(meta.success).toBeTrue();
      expect(meta.p).toBe(encode(`1L${"P".repeat(9)}p`));
    });

    // A chain 20 deep with the second ref beside the chain at depth 8.
    // Climbing 12 levels and stepping across costs as much as going back to
    // the root and down 7 visited levels, in 4 fewer steps.
    const chain = (depth: number): string =>
      depth === 20 ? "<i @a></i>" : `<i>${chain(depth + 1)}${depth === 7 ? "<b @b></b>" : ""}</i>`;

    test("takes the shorter of two equally cheap routes", () => {
      expect.assertions(2);
      const meta = compileNoMacro(`<div>${chain(1)}</div>`);
      expect(meta.success).toBeTrue();
      expect(meta.p).toBe(encode(`2${"F".repeat(19)}fR${"F".repeat(7)}l`));
    });

    const deep = (depth: number): string =>
      depth === 30 ? "<i @end></i>" : `<div><b></b>${deep(depth + 1)}<b @r${depth}></b></div>`;

    // Regression: ends that cost the same at every level once doubled the walks
    // to compare per level, taking seconds by 12 levels
    test("plans a 30 level template in under a second", () => {
      expect.assertions(2);
      const start = performance.now();
      const meta = compileNoMacro(deep(0));
      expect(meta.success).toBeTrue();
      expect(performance.now() - start).toBeLessThan(1000);
    });

    test("writes a ref count past 78 as a character above ASCII", () => {
      expect.assertions(2);
      const meta = compileNoMacro(
        `<div>${Array.from({ length: 100 }, (_, index) => `<i @r${index}></i>`).join("")}</div>`,
      );
      expect(meta.success).toBeTrue();
      expect(meta.p.codePointAt(0)).toBe(48 + 100);
    });
  });

  describe("end tags", () => {
    test("accepts constructor as an element name", () => {
      expect.assertions(1);
      expect(compileNoMacro("<div><constructor>x</constructor><br></div>").success).toBe(true);
    });

    test("canonicalizes retained end tags", () => {
      expect.assertions(1);
      expect(compileNoMacro("<div></DIV   >", { keepEndTags: true }).html).toBe("<div></div>");
    });

    const parse = (html: string) => {
      const template = document.createElement("template");
      template.innerHTML = html;
      return template.innerHTML;
    };

    test.each(END_TAG_CASES)("compiles %j to %j", (template, html) => {
      expect.assertions(2);
      const meta = compileNoMacro(template);
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(html);
    });

    test.each(END_TAG_CASES)(
      "parses the output for %j like the full html in happy-dom",
      (template) => {
        expect.assertions(1);
        expect(parse(compileNoMacro(template).html)).toBe(
          parse(compileNoMacro(template, { keepEndTags: true }).html),
        );
      },
    );

    test("keeps every end tag with keepEndTags", () => {
      expect.assertions(1);
      const meta = compile(/* html */ "<ul><li>a</li><li>b</li></ul>", { keepEndTags: true });
      expect(meta.html).toBe(/* html */ "<ul><li>a</li><li>b</li></ul>");
    });

    test("throws on a NUL character, which marks end tags while compiling", () => {
      expect.assertions(1);
      expect(() => compileNoMacro("<div>\0</div>")).toThrow(TypeError);
    });
  });

  describe("adjacent text", () => {
    test("merges text left beside text by a removed comment", () => {
      expect.assertions(4);
      const meta = compileNoMacro(/* html */ "<div>a<!-- note -->b<span @x></span></div>");
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<div>ab<span>");
      expect(meta.d).toEqual([2]);
      expect(meta.p).toBe(encode("1l"));
    });

    // Serial: spies on the global console.error.
    describe.serial.each([
      /* html */ "<div>@a<!-- note -->@b</div>",
      /* html */ "<div>a<!-- note -->@b</div>",
      /* html */ "<div>@a<!-- note -->b</div>",
    ])("%j", (template) => {
      test("fails as the text ref merges with its neighbour", () => {
        expect.assertions(2);
        using consoleSpy = spyOn(console, "error").mockImplementation(() => {});
        const meta = compileNoMacro(template);
        expect(meta.success).toBeFalse();
        expect(consoleSpy).toHaveBeenCalledWith(
          expect.stringContaining("merges with adjacent text"),
        );
      });
    });
  });

  describe("markup the parser restructures", () => {
    // Serial: spies on the global console.error.
    describe.serial.each([
      // Implied end tags
      [/* html */ "<p><div></div></p>", "<div> closes the open <p>"],
      [/* html */ "<p><span><ul></ul></span></p>", "<ul> closes the open <p>"],
      [/* html */ "<div><p><table></table></p></div>", "<table> closes the open <p>"],
      [/* html */ "<ul><li><li></li></li></ul>", "<li> cannot be inside <li>"],
      [/* html */ "<ul><li><div><li></li></div></li></ul>", "<li> cannot be inside <li>"],
      [/* html */ "<dl><dt><dd></dd></dt></dl>", "<dd> cannot be inside <dt>"],
      [/* html */ "<div><h1><h2></h2></h1></div>", "<h2> closes the open <h1>"],
      [/* html */ "<div><a><span><a></a></span></a></div>", "<a> cannot be inside <a>"],
      [/* html */ "<button><button></button></button>", "<button> cannot be inside <button>"],
      [/* html */ "<form><div><form></form></div></form>", "<form> cannot be inside <form>"],
      [
        /* html */ "<select><option><option></option></option></select>",
        "<option> cannot be inside <option>",
      ],
      [/* html */ "<select><input></select>", "<input> cannot be inside <select>"],
      [/* html */ "<ruby><rt><rp></rp></rt></ruby>", "<rp> closes the open <rt>"],
      [/* html */ "<ruby><dl><dd><rp></rp></dd></dl></ruby>", "<rp> closes the open <dd>"],
      [/* html */ "<ruby><p><rtc></rtc></p></ruby>", "<rtc> closes the open <p>"],
      // Formatting elements closed by another end tag are reopened
      [/* html */ "<div><b><i></b></i></div>", "Unclosed <i>"],
      [/* html */ "<div><p><b></p>x</div>", "Unclosed <b>"],
      // Stray end tags which create elements
      [/* html */ "<div></p></div>", "Unmatched </p>"],
      [/* html */ "<div><p></p></p></div>", "Unmatched </p>"],
      [/* html */ "<div></br></div>", "Unsupported </br>"],
      [/* html */ '<div title="</p>"></p></div>', "Unmatched </p>"],
      // SVG <title> holds markup, unlike the HTML one
      [/* html */ "<svg><title></p></title></svg>", "Unmatched </p>"],
      // Tables
      [/* html */ "<table><tr><td></td></tr></table>", "<tr> is not allowed in <table>"],
      [/* html */ "<table><tbody><td></td></tbody></table>", "<td> is not allowed in <tbody>"],
      [/* html */ "<table><col></table>", "<col> is not allowed in <table>"],
      [/* html */ "<table><div></div></table>", "<div> is not allowed in <table>"],
      [/* html */ "<tr><span></span></tr>", "<span> is not allowed in <tr>"],
      [/* html */ "<div><td></td></div>", "<td> is not allowed in <div>"],
      [
        /* html */ "<table><tbody><tr><td><tr></tr></td></tr></tbody></table>",
        "<tr> is not allowed in <td>",
      ],
      [/* html */ "<table>text</table>", "Text is not allowed in <table>"],
      [/* html */ "<tr>text<td></td></tr>", "Text is not allowed in <tr>"],
      // Foreign content
      [/* html */ "<svg><div></div></svg>", "<div> breaks out of <svg>"],
      [/* html */ "<svg><g><p></p></g></svg>", "<p> breaks out of <g>"],
      [/* html */ "<math><mrow><span></span></mrow></math>", "<span> breaks out of <mrow>"],
      [/* html */ "<svg><math><mi></mi></math></svg>", "<math> cannot be inside <svg>"],
      [/* html */ "<p><foreignobject><div></div></foreignobject></p>", "<div> closes the open <p>"],
      // The parser ignores the end tag of a foreign element with an HTML one open in it
      [
        /* html */ "<p><math><mtext><span/></mtext></math>@a</p>",
        "</mtext> does not close the open <span>",
      ],
      [
        /* html */ "<p><svg><title><span></title></svg>@a</p>",
        "</title> does not close the open <span>",
      ],
      [
        /* html */ "<p><svg><section><title><p></section></svg>@a</p>",
        "</section> does not close the open <p>",
      ],
      // HTMLRewriter reads these as HTML in MathML text, where the parser does not
      [/* html */ "<math><mi><mglyph/>@a</mi></math>", "Unsupported <mglyph> element"],
      [/* html */ "<math><mi><malignmark/>@a</mi></math>", "Unsupported <malignmark> element"],
      // Ignored or unsupported elements
      [/* html */ "<div><body></body></div>", "The parser ignores <body>"],
      [/* html */ "<div><noscript><b></b></noscript></div>", "Unsupported <noscript> element"],
      // Accepted tradeoff: legacy parsers drop rich <select> content, which
      // moves refs in it
      [
        /* html */ "<select><option><b>x</b>@a</option></select>",
        "Ref inside <select> with rich content",
      ],
      [
        /* html */ "<select><div><option @a></option></div></select>",
        "Ref inside <select> with rich content",
      ],
    ])("%j", (template, message) => {
      test(`fails with "${message}"`, () => {
        expect.assertions(2);
        using consoleSpy = spyOn(console, "error").mockImplementation(() => {});
        const meta = compileNoMacro(template);
        expect(meta.success).toBeFalse();
        expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining(message));
      });
    });

    test.each(ACCEPTED_TEMPLATES)("accepts %j", (template) => {
      expect.assertions(1);
      const meta = compileNoMacro(template);
      expect(meta.success).toBeTrue();
    });
  });

  describe("comments", () => {
    test("removes comments", () => {
      expect.assertions(2);
      const meta = compile(/* html */ "<div><!-- comment --></div>", { keepEndTags: true });
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<div></div>");
    });

    test("removes multiple comments", () => {
      expect.assertions(2);
      const meta = compile(
        /* html */ "<div><!-- comment --><!-- comment --><!-- comment --></div>",
        { keepEndTags: true },
      );
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<div></div>");
    });

    test("removes comment when template is only comment", () => {
      expect.assertions(2);
      const meta = compile(/* html */ "<!-- comment -->");
      expect(meta.success).toBeFalse(); // empty html string is invalid
      expect(meta.html).toBe(/* html */ "");
    });

    test.each([
      /* html */ "<div><!-- comment --></div>",
      /* html */ "<div><!-- --></div>",
      /* html */ "<div><!--  --></div>",
      /* html */ "<div><!--   --></div>",
      /* html */ "<div><!-----></div>",
      /* html */ "<div><!----></div>",
      /* html */ "<div><!---></div>",
      /* html */ "<div><!--></div>",
      /* html */ "<div><!-></div>",
      /* html */ "<div><!></div>",
      /* html */ "<div><!-- <!-- --></div>",
      /* html */ "<div><!--  \f\n\r\t\v\u0020\u00A0\u1680\u2000\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF --></div>",
      /* html */ "<div><!-- comment --!></div>",
      /* html */ "<div><!--   --!></div>",
      /* html */ "<div><!--  --!></div>",
      /* html */ "<div><!-- --!></div>",
      /* html */ "<div><!-----!></div>",
      /* html */ "<div><!----!></div>",
      /* html */ "<div><!-!></div>",
      /* html */ "<div><!!></div>",
      /* html */ "<div><!-- !-----></div>",
      /* html */ "<div><!-- !----></div>",
      /* html */ "<div><!-- !---></div>",
      /* html */ "<div><!-- !--></div>",
      /* html */ "<div><!-- <div> --></div>",
      /* html */ "<div><!-- </div> --></div>",
      /* html */ "<div><!-- <div></div> --></div>",
      /* html */ "<div><!--<div>--></div>",
      /* html */ "<div><!--</div>--></div>",
      /* html */ "<div><!--<div></div>--></div>",
      /* html */ "<div><!bogus></div>", // https://html.spec.whatwg.org/#bogus-comment-state
    ])("removes comment for %j", (template) => {
      expect.assertions(2);
      const meta = compileNoMacro(template, { keepEndTags: true });
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<div></div>");
    });

    // Characterization: per the WHATWG comment start states these never close, so the comment runs to the end.
    test.each([/* html */ "<div><!---!></div>", /* html */ "<div><!--!></div>"])(
      "removes the rest of the template after the unclosed comment in %j",
      (template) => {
        expect.assertions(2);
        const meta = compileNoMacro(template);
        expect(meta.success).toBeTrue();
        expect(meta.html).toBe(/* html */ "<div>");
      },
    );

    test("removes comments for complex mixed template", () => {
      expect.assertions(2);
      const meta = compile(
        /* html */ `
          <div>
            <span>
              </span>
            <!-- comment -->
            <!-- -->
            <!--  -->
            <!--   -->
            <!----->
            <!---->
            <!--->
            <!-->
            <!->
            <!>
            <!-- <!-- -->
            <!--  \f\n\r\t\v\u0020\u00A0\u1680\u2000\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF -->
            <!-- comment --!>
            <!--   --!>
            <!--  --!>
            <!-- --!>
            <!-----!>
            <!----!>
            <!---!>
            <!--!>
            <!-- !----->
            <!-- !---->
            <!-- !--->
            <!-- !-->
            <!-- <div> -->
            <!-- </div> -->
            <!-- <div></div> -->
            <!--<div>-->
            <!--</div>-->
            <!--<div></div>-->
            <span></span>
          </div>
        `,
        { keepEndTags: true },
      );
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<div><span></span><span></span></div>");
    });

    test("returns expected html for template with comment ref", () => {
      expect.assertions(2);
      const meta = compile(/* html */ "<div><!-- @a --></div>", { keepEndTags: true });
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<div><!></div>");
    });

    test("returns expected html for template with multiline comment ref", () => {
      expect.assertions(2);
      const meta = compile(/* html */ "<div><!--\n@a\n--></div>", { keepEndTags: true });
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<div><!></div>");
    });

    test("returns expected html for template with no whitespace comment ref", () => {
      expect.assertions(2);
      const meta = compile(/* html */ "<div><!--@a--></div>", { keepEndTags: true });
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<div><!></div>");
    });

    test("returns expected html for template with only comment ref", () => {
      expect.assertions(2);
      const meta = compile(/* html */ "<!-- @a -->");
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<!>");
    });

    // Regression: a second top-level comment ref was accepted as a second root.
    test("returns success false for two top-level comment refs", () => {
      expect.assertions(1);
      const meta = compile(/* html */ "<!-- @a --><!-- @b -->");
      expect(meta.success).toBeFalse();
    });
  });

  test("does not minify in whitespace-sensitive blocks", () => {
    expect.assertions(2);
    const meta = compile(
      /* html */ `
      <div>
        <pre>
          a
           b
          c


          &lt;span&gt; Foo  &lt;/span&gt;
        </pre>
        <span>
          Bar
        </span>
        <code>
          &lt;span&gt;
            Baz
          &lt;/span&gt;
        </code>

      </div>
    `,
      { keepEndTags: true },
    );
    expect(meta.success).toBeTrue();
    expect(meta.html).toBe(
      /* html */ "<div><pre>\n          a\n           b\n          c\n\n\n          &lt;span&gt; Foo  &lt;/span&gt;\n        </pre><span>Bar</span><code>\n          &lt;span&gt;\n            Baz\n          &lt;/span&gt;\n        </code></div>",
    );
  });

  // Regression: an inner </code> re-enabled minification for the rest of the <pre>.
  test("does not minify after a nested whitespace-sensitive block closes", () => {
    expect.assertions(2);
    const meta = compile(/* html */ "<div><pre>a  b<code>c  d</code>  e  f</pre></div>", {
      keepEndTags: true,
    });
    expect(meta.success).toBeTrue();
    expect(meta.html).toBe(/* html */ "<div><pre>a  b<code>c  d</code>  e  f</pre></div>");
  });

  test("does not minify in a textarea", () => {
    expect.assertions(2);
    const meta = compile(/* html */ "<div><textarea>  a   b</textarea></div>", {
      keepEndTags: true,
    });
    expect(meta.success).toBeTrue();
    expect(meta.html).toBe(/* html */ "<div><textarea>  a   b</textarea></div>");
  });

  // Regression: whitespace-only text kept in <pre> wasn't counted towards the walk distance.
  test("counts kept whitespace-only text in a whitespace-sensitive block", () => {
    expect.assertions(3);
    const meta = compile(/* html */ "<div><pre>   </pre><!-- @a --></div>", { keepEndTags: true });
    expect(meta.success).toBeTrue();
    expect(meta.html).toBe(/* html */ "<div><pre>   </pre><!></div>");
    expect(meta.d).toEqual([3]);
  });

  // Regression: text refs in pre/code/textarea stopped being collected; only script/style opt out.
  describe("refs in whitespace-sensitive blocks", () => {
    test("collects a node ref on a script", () => {
      expect.assertions(5);
      const meta = compile(/* html */ "<div><script @a></script></div>", { keepEndTags: true });
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<div><script></script></div>");
      expect(meta.k).toEqual(["a"]);
      expect(meta.d).toEqual([1]);
      expect(meta.ref).toHaveProperty("a", 0);
    });

    test("collects a node ref on a style", () => {
      expect.assertions(5);
      const meta = compile(/* html */ "<div><style @a></style></div>", { keepEndTags: true });
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<div><style></style></div>");
      expect(meta.k).toEqual(["a"]);
      expect(meta.d).toEqual([1]);
      expect(meta.ref).toHaveProperty("a", 0);
    });

    test("collects a text ref in a pre", () => {
      expect.assertions(5);
      const meta = compile(/* html */ "<div><pre>@a</pre></div>", { keepEndTags: true });
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<div><pre> </pre></div>");
      expect(meta.k).toEqual(["a"]);
      expect(meta.d).toEqual([2]);
      expect(meta.ref).toHaveProperty("a", 0);
    });

    test("collects a comment ref in a pre", () => {
      expect.assertions(5);
      const meta = compile(/* html */ "<div><pre><!-- @a --></pre></div>", { keepEndTags: true });
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<div><pre><!></pre></div>");
      expect(meta.k).toEqual(["a"]);
      expect(meta.d).toEqual([2]);
      expect(meta.ref).toHaveProperty("a", 0);
    });

    test("collects a node ref in a nested whitespace-sensitive block", () => {
      expect.assertions(5);
      const meta = compile(/* html */ "<div><pre><code @a></code></pre></div>", {
        keepEndTags: true,
      });
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<div><pre><code></code></pre></div>");
      expect(meta.k).toEqual(["a"]);
      expect(meta.d).toEqual([2]);
      expect(meta.ref).toHaveProperty("a", 0);
    });

    test("collects a text ref in a nested whitespace-sensitive block", () => {
      expect.assertions(5);
      const meta = compile(/* html */ "<div><pre><code>@a</code></pre></div>", {
        keepEndTags: true,
      });
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<div><pre><code> </code></pre></div>");
      expect(meta.k).toEqual(["a"]);
      expect(meta.d).toEqual([3]);
      expect(meta.ref).toHaveProperty("a", 0);
    });

    test("collects a comment ref in a nested whitespace-sensitive block", () => {
      expect.assertions(5);
      const meta = compile(/* html */ "<div><pre><code><!-- @a --></code></pre></div>", {
        keepEndTags: true,
      });
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<div><pre><code><!></code></pre></div>");
      expect(meta.k).toEqual(["a"]);
      expect(meta.d).toEqual([3]);
      expect(meta.ref).toHaveProperty("a", 0);
    });

    test("collects a text ref in a textarea", () => {
      expect.assertions(5);
      const meta = compile(/* html */ "<div><textarea>@a</textarea></div>", { keepEndTags: true });
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<div><textarea> </textarea></div>");
      expect(meta.k).toEqual(["a"]);
      expect(meta.d).toEqual([2]);
      expect(meta.ref).toHaveProperty("a", 0);
    });

    test("does not collect a comment ref in a textarea", () => {
      expect.assertions(5);
      const meta = compile(/* html */ "<div><textarea><!-- @a --></textarea></div>", {
        keepEndTags: true,
      });
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<div><textarea><!-- @a --></textarea></div>");
      expect(meta.k).toBeEmpty();
      expect(meta.d).toBeEmpty();
      expect(meta.ref).toBeEmptyObject();
    });

    test("does not collect a node ref in a script", () => {
      expect.assertions(5);
      const meta = compile(/* html */ "<div><script>// <div @a></div></script></div>", {
        keepEndTags: true,
      });
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<div><script>// <div @a></div></script></div>");
      expect(meta.k).toBeEmpty();
      expect(meta.d).toBeEmpty();
      expect(meta.ref).toBeEmptyObject();
    });

    test("does not collect a comment ref in a script", () => {
      expect.assertions(5);
      const meta = compile(/* html */ "<div><script>// <!-- @a --></script></div>", {
        keepEndTags: true,
      });
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<div><script>// <!-- @a --></script></div>");
      expect(meta.k).toBeEmpty();
      expect(meta.d).toBeEmpty();
      expect(meta.ref).toBeEmptyObject();
    });

    test("does not collect a node ref in a style", () => {
      expect.assertions(5);
      const meta = compile(/* html */ "<div><style>// <div @a></div></style></div>", {
        keepEndTags: true,
      });
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<div><style>// <div @a></div></style></div>");
      expect(meta.k).toBeEmpty();
      expect(meta.d).toBeEmpty();
      expect(meta.ref).toBeEmptyObject();
    });

    test("does not collect a comment ref in a style", () => {
      expect.assertions(5);
      const meta = compile(/* html */ "<div><style>/* <!-- @a --> */</style></div>", {
        keepEndTags: true,
      });
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<div><style>/* <!-- @a --> */</style></div>");
      expect(meta.k).toBeEmpty();
      expect(meta.d).toBeEmpty();
      expect(meta.ref).toBeEmptyObject();
    });
  });

  // Regression: script/style text was minified and read as refs, though "@" there is CSS or JS.
  describe("raw text elements", () => {
    test("does not treat style text as a ref", () => {
      expect.assertions(5);
      const meta = compile(/* html */ "<div><style>@a</style></div>", { keepEndTags: true });
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<div><style>@a</style></div>");
      expect(meta.k).toBeEmpty();
      expect(meta.d).toBeEmpty();
      expect(meta.ref).toBeEmptyObject();
    });

    test("does not treat script text as a ref", () => {
      expect.assertions(5);
      const meta = compile(/* html */ "<div><script>@a</script></div>", { keepEndTags: true });
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<div><script>@a</script></div>");
      expect(meta.k).toBeEmpty();
      expect(meta.d).toBeEmpty();
      expect(meta.ref).toBeEmptyObject();
    });

    test("keeps style content verbatim", () => {
      expect.assertions(5);
      const meta = compile(/* html */ "<div><style>@media print{a{color:red}}</style></div>", {
        keepEndTags: true,
      });
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<div><style>@media print{a{color:red}}</style></div>");
      expect(meta.k).toBeEmpty();
      expect(meta.d).toBeEmpty();
      expect(meta.ref).toBeEmptyObject();
    });

    test("keeps script content verbatim", () => {
      expect.assertions(5);
      const meta = compile(/* html */ "<div><script>const a = 1;  const b = 2;</script></div>", {
        keepEndTags: true,
      });
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<div><script>const a = 1;  const b = 2;</script></div>");
      expect(meta.k).toBeEmpty();
      expect(meta.d).toBeEmpty();
      expect(meta.ref).toBeEmptyObject();
    });

    test("does not treat a script comment as a ref", () => {
      expect.assertions(5);
      const meta = compile(/* html */ "<div><script><!-- @a --></script></div>", {
        keepEndTags: true,
      });
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<div><script><!-- @a --></script></div>");
      expect(meta.k).toBeEmpty();
      expect(meta.d).toBeEmpty();
      expect(meta.ref).toBeEmptyObject();
    });
  });

  // Regression: a bare "<" splits one Text node into chunks, which compile() counted as several nodes.
  describe("text split across chunks", () => {
    test("keeps text either side of a bare less-than", () => {
      expect.assertions(4);
      const meta = compile(/* html */ "<div>a < b</div>", { keepEndTags: true });
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<div>a < b</div>");
      expect(meta.d).toBeEmpty();
      expect(meta.ref).toBeEmptyObject();
    });

    test("counts split text as one node", () => {
      expect.assertions(4);
      const meta = compile(/* html */ "<div>a < b<!-- @x --></div>", { keepEndTags: true });
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<div>a < b<!></div>");
      expect(meta.k).toEqual(["x"]);
      expect(meta.d).toEqual([2]);
    });

    test("counts split text in a nested element as one node", () => {
      expect.assertions(4);
      const meta = compile(/* html */ "<div><b>i < 10</b><!-- @x --></div>", { keepEndTags: true });
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<div><b>i < 10</b><!></div>");
      expect(meta.k).toEqual(["x"]);
      expect(meta.d).toEqual([3]);
    });
  });

  // Regression: a root with no end tag threw "No end tag." while compiling.
  describe("void root element", () => {
    test("compiles a void root element with a ref", () => {
      expect.assertions(4);
      const meta = compile(/* html */ "<input @a>");
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<input>");
      expect(meta.k).toEqual(["a"]);
      expect(meta.d).toEqual([0]);
    });

    test("compiles a self-closing root element", () => {
      expect.assertions(2);
      const meta = compile(/* html */ "<svg/>");
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<svg/>");
    });
  });

  // Regression: collect() can't walk into <template> content, so templates crashed at runtime; now rejected.
  describe("template element", () => {
    // Serial: spies on the global console.error.
    test.serial("logs error for a nested template element", () => {
      expect.assertions(2);
      using consoleSpy = spyOn(console, "error").mockImplementation(() => {});
      const template = /* html */ "<div><template><span @a></span></template><b @b></b></div>";
      compileNoMacro(template);
      expect(consoleSpy).toHaveBeenCalledWith(
        `Unsupported <template> element in template:\n${template}`,
      );
      expect(consoleSpy).toHaveBeenCalledTimes(1);
    });

    test("returns success false for a nested template element", () => {
      expect.assertions(1);
      const meta = compile(/* html */ "<div><template><span @a></span></template><b @b></b></div>");
      expect(meta.success).toBeFalse();
    });

    test("returns success false for a root template element", () => {
      expect.assertions(1);
      const meta = compile(/* html */ "<template><div @a></div></template>");
      expect(meta.success).toBeFalse();
    });

    // Rejected too: an empty <template> only worked by accident.
    test("returns success false for an empty template element", () => {
      expect.assertions(1);
      const meta = compile(/* html */ "<div><template></template></div>");
      expect(meta.success).toBeFalse();
    });

    test("returns success true without a template element", () => {
      expect.assertions(1);
      const meta = compile(/* html */ "<div><span @a></span><b @b></b></div>");
      expect(meta.success).toBeTrue();
    });
  });

  // Regression: "/>" on an HTML element was taken as closing it, but the parser ignores it and keeps it open.
  describe("self-closing slash in HTML content", () => {
    test("does not treat a slashed element as a closed root", () => {
      expect.assertions(2);
      const meta = compile(/* html */ "<div/><span></span>", { keepEndTags: true });
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<div/><span></span>");
    });

    test("collects refs across a slashed element", () => {
      expect.assertions(7);
      const meta = compile(/* html */ "<div @a/><span @b></span>", { keepEndTags: true });
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<div/><span></span>");
      expect(meta.k).toEqual(["a", "b"]);
      expect(meta.d).toEqual([0, 1]);
      expect(meta.ref).toHaveProperty("a", 0);
      expect(meta.ref).toHaveProperty("b", 1);
      expect(Object.keys(meta.ref)).toHaveLength(2);
    });

    test("does not treat a slashed unknown element as a closed root", () => {
      expect.assertions(1);
      const meta = compile(/* html */ "<circle/><div></div>");
      expect(meta.success).toBeTrue();
    });

    test("keeps whitespace after a slashed pre", () => {
      expect.assertions(2);
      const meta = compile(/* html */ "<pre/>a  b");
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<pre/>a  b");
    });

    test("keeps a slashed script raw", () => {
      expect.assertions(5);
      const meta = compile(/* html */ "<script/>@media a  b");
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<script/>@media a  b");
      expect(meta.k).toBeEmpty();
      expect(meta.d).toBeEmpty();
      expect(meta.ref).toBeEmptyObject();
    });

    test("keeps a slashed style raw", () => {
      expect.assertions(5);
      const meta = compile(/* html */ "<style/>@media a  b");
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<style/>@media a  b");
      expect(meta.k).toBeEmpty();
      expect(meta.d).toBeEmpty();
      expect(meta.ref).toBeEmptyObject();
    });

    // Foreign content DOES self-close, so this must still be two roots.
    test("still reports multiple roots for a self-closing foreign element", () => {
      expect.assertions(1);
      const meta = compile(/* html */ "<svg/><span></span>");
      expect(meta.success).toBeFalse();
    });
  });

  test("does not escape HTML entities", () => {
    expect.assertions(2);
    const template = /* html */ "<div>&lt;span&gt;Foo&lt;/span&gt;</div>";
    const meta = compileNoMacro(template, { keepEndTags: true }); // TODO: use compile() once bun supports passing UTF8 into macros.
    expect(meta.html).toBe(template);
    expect(meta.success).toBeTrue();
  });

  // Serial: spies on the global console.error and toggles Bun.enableANSIColors.
  describe.serial("errors", () => {
    test("throws when input template is not a string", () => {
      expect.assertions(10);
      const expectedError = new TypeError("Template must be a string literal");
      // @ts-expect-error - template must be a string
      expect(() => compileNoMacro(123)).toThrowError(expectedError);
      // @ts-expect-error - template must be a string
      expect(() => compileNoMacro(123n)).toThrowError(expectedError);
      // @ts-expect-error - template must be a string
      expect(() => compileNoMacro(true)).toThrowError(expectedError);
      // @ts-expect-error - template must be a string
      expect(() => compileNoMacro()).toThrowError(expectedError);
      // @ts-expect-error - template must be a string
      expect(() => compileNoMacro(null)).toThrowError(expectedError);
      // @ts-expect-error - template must be a string
      expect(() => compileNoMacro(Symbol("test"))).toThrowError(expectedError);
      // @ts-expect-error - template must be a string
      expect(() => compileNoMacro(["<div></div>"])).toThrowError(expectedError);
      // @ts-expect-error - template must be a string
      expect(() => compileNoMacro(() => "<div></div>")).toThrowError(expectedError);
      // @ts-expect-error - template must be a string
      expect(() => compileNoMacro({ template: "<div></div>" })).toThrowError(expectedError);
      // @ts-expect-error - template must be a string
      expect(() => compileNoMacro(String)).toThrowError(expectedError);
    });

    test("logs error when empty string", () => {
      expect.assertions(2);
      using consoleSpy = spyOn(console, "error").mockImplementation(() => {});
      const template = /* html */ "";
      compileNoMacro(template);
      expect(consoleSpy).toHaveBeenCalledWith(`Empty html string in template:\n${template}`);
      expect(consoleSpy).toHaveBeenCalledTimes(1);
    });

    test("logs error when template compiles to empty string", () => {
      expect.assertions(2);
      using consoleSpy = spyOn(console, "error").mockImplementation(() => {});
      const template = /* html */ "  <!-- comment -->\n\n";
      compileNoMacro(template);
      expect(consoleSpy).toHaveBeenCalledWith(`Empty html string in template:\n${template}`);
      expect(consoleSpy).toHaveBeenCalledTimes(1);
    });

    test("logs error when more than one root element", () => {
      expect.assertions(2);
      using consoleSpy = spyOn(console, "error").mockImplementation(() => {});
      const template = /* html */ "<div></div><div></div>";
      compileNoMacro(template);
      expect(consoleSpy).toHaveBeenCalledWith(`Multiple root nodes in template:\n${template}`);
      expect(consoleSpy).toHaveBeenCalledTimes(1);
    });

    // Regression: the pre's end tag handler replaced the root's, hiding the second root.
    test("logs error when more than one root element and the root is a pre", () => {
      expect.assertions(2);
      using consoleSpy = spyOn(console, "error").mockImplementation(() => {});
      const template = /* html */ "<pre>a</pre><div>b</div>";
      compileNoMacro(template);
      expect(consoleSpy).toHaveBeenCalledWith(`Multiple root nodes in template:\n${template}`);
      expect(consoleSpy).toHaveBeenCalledTimes(1);
    });

    test("logs error when more than one root element and the root is void", () => {
      expect.assertions(2);
      using consoleSpy = spyOn(console, "error").mockImplementation(() => {});
      const template = /* html */ "<input><input>";
      compileNoMacro(template);
      expect(consoleSpy).toHaveBeenCalledWith(`Multiple root nodes in template:\n${template}`);
      expect(consoleSpy).toHaveBeenCalledTimes(1);
    });

    // Regression: every element after the first root logged its own error.
    test("logs error once when a second root element has children", () => {
      expect.assertions(2);
      using consoleSpy = spyOn(console, "error").mockImplementation(() => {});
      const template = /* html */ "<div></div><div><span></span><b></b></div>";
      compileNoMacro(template);
      expect(consoleSpy).toHaveBeenCalledWith(`Multiple root nodes in template:\n${template}`);
      expect(consoleSpy).toHaveBeenCalledTimes(1);
    });

    test("logs error once when there are three top-level root elements", () => {
      expect.assertions(2);
      using consoleSpy = spyOn(console, "error").mockImplementation(() => {});
      const template = /* html */ "<div></div><div></div><div></div>";
      compileNoMacro(template);
      expect(consoleSpy).toHaveBeenCalledWith(`Multiple root nodes in template:\n${template}`);
      expect(consoleSpy).toHaveBeenCalledTimes(1);
    });

    test("logs error for text before the root element", () => {
      expect.assertions(2);
      using consoleSpy = spyOn(console, "error").mockImplementation(() => {});
      const template = /* html */ "lead text<div @a></div>";
      compileNoMacro(template);
      expect(consoleSpy).toHaveBeenCalledWith(`Multiple root nodes in template:\n${template}`);
      expect(consoleSpy).toHaveBeenCalledTimes(1);
    });

    test("returns success false for empty string", () => {
      expect.assertions(1);
      const meta = compile(/* html */ "");
      expect(meta.success).toBeFalse();
    });

    test("returns success false for whitespace-only string", () => {
      expect.assertions(1);
      const meta = compile(
        /* html */ " \f\n\r\t\v\u0020\u00A0\u1680\u2000\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF",
      );
      expect(meta.success).toBeFalse();
    });

    test("returns success false for template that compiles to empty string", () => {
      expect.assertions(1);
      const meta = compile(/* html */ "  <!-- comment -->\n\n");
      expect(meta.success).toBeFalse();
    });

    test("returns success false for text after the root element", () => {
      expect.assertions(1);
      const meta = compile(/* html */ "<div></div>tail text");
      expect(meta.success).toBeFalse();
    });

    test("returns success false for a ref comment after the root element", () => {
      expect.assertions(1);
      const meta = compile(/* html */ "<div></div><!-- @after -->");
      expect(meta.success).toBeFalse();
    });

    // Guard: a non-ref comment is removed before render, so it can't become a second root.
    test("returns success true for a plain comment after the root element", () => {
      expect.assertions(1);
      const meta = compile(/* html */ "<div></div><!-- hi -->");
      expect(meta.success).toBeTrue();
    });

    // Guard: a lone text ref is the root itself, not a stray node.
    test("returns success true for a template with only a text ref", () => {
      expect.assertions(1);
      const meta = compile(/* html */ "@a");
      expect(meta.success).toBeTrue();
    });

    // Regression: leading text was silently dropped, with the element taken as root.
    test("returns success false for text before the root element", () => {
      expect.assertions(1);
      const meta = compile(/* html */ "lead text<div @a></div>");
      expect(meta.success).toBeFalse();
    });

    test("logs error when doctype found", () => {
      expect.assertions(2);
      using consoleSpy = spyOn(console, "error").mockImplementation(() => {});
      const template = /* html */ "<!DOCTYPE html><div></div>";
      compileNoMacro(template);
      expect(consoleSpy).toHaveBeenCalledWith(`Doctype not allowed in template:\n${template}`);
      expect(consoleSpy).toHaveBeenCalledTimes(1);
    });

    test("logs error when duplicate ref keys found", () => {
      expect.assertions(2);
      using consoleSpy = spyOn(console, "error").mockImplementation(() => {});
      const template = /* html */ "<div><span>@a</span><span>@a</span></div>";
      // @ts-expect-error - duplicate ref key
      compileNoMacro(template);
      expect(consoleSpy).toHaveBeenCalledWith(`Duplicate ref key "a" in template:\n${template}`);
      expect(consoleSpy).toHaveBeenCalledTimes(1);
    });

    test("logs error for each duplicate ref key", () => {
      expect.assertions(3);
      using consoleSpy = spyOn(console, "error").mockImplementation(() => {});
      const template = /* html */ "<div>@a<span>@a</span><span @b-two></span><span>@a</span></div>";
      // @ts-expect-error - duplicate ref key
      compileNoMacro(template);
      expect(consoleSpy).toHaveBeenCalledWith(`Duplicate ref key "a" in template:\n${template}`);
      expect(consoleSpy).not.toHaveBeenCalledWith(
        `Duplicate ref key "b-two" in template:\n${template}`,
      );
      expect(consoleSpy).toHaveBeenCalledTimes(2);
    });

    test("logs error when an element has multiple ref markers", () => {
      expect.assertions(2);
      using consoleSpy = spyOn(console, "error").mockImplementation(() => {});
      const template = /* html */ "<div @a @b></div>";
      // @ts-expect-error - multiple ref markers
      compileNoMacro(template);
      expect(consoleSpy).toHaveBeenCalledWith(
        `Multiple ref markers on one element in template:\n${template}`,
      );
      expect(consoleSpy).toHaveBeenCalledTimes(1);
    });

    const invalidRefCases: [template: string, refKey: string][] = [
      // spaces
      [/* html */ "<div>@a and more</div>", "a and more"],
      [/* html */ "<div><!-- @a and more --></div>", "a and more"],

      // no ref key
      [/* html */ "<div @></div>", ""],
      [/* html */ "<div>@</div>", ""],
      [/* html */ "@", ""],
      [/* html */ "<div><!-- @ --></div>", ""],
      [/* html */ "<!-- @ -->", ""],

      // double @
      [/* html */ "<div @@></div>", "@"],
      [/* html */ "<div>@@</div>", "@"],
      [/* html */ "@@", "@"],
      [/* html */ "<div><!-- @@ --></div>", "@"],
      [/* html */ "<!-- @@ -->", "@"],

      [/* html */ "<div @@a></div>", "@a"],
      [/* html */ "<div>@@a</div>", "@a"],
      [/* html */ "@@a", "@a"],
      [/* html */ "<div><!-- @@a --></div>", "@a"],
      [/* html */ "<!-- @@a -->", "@a"],

      // capital character; attribute names arrive lowercased, so only text and comment refs can fail
      [/* html */ "<div>@Foo</div>", "Foo"],
      [/* html */ "@Foo", "Foo"],
      [/* html */ "<div><!-- @Foo --></div>", "Foo"],
      [/* html */ "<!-- @Foo -->", "Foo"],

      [/* html */ "<div>@fOo</div>", "fOo"],
      [/* html */ "@fOo", "fOo"],
      [/* html */ "<div><!-- @fOo --></div>", "fOo"],
      [/* html */ "<!-- @fOo -->", "fOo"],

      // number as first character
      [/* html */ "<div @1></div>", "1"],
      [/* html */ "<div>@1</div>", "1"],
      [/* html */ "@1", "1"],
      [/* html */ "<div><!-- @1 --></div>", "1"],
      [/* html */ "<!-- @1 -->", "1"],

      [/* html */ "<div @1a></div>", "1a"],
      [/* html */ "<div>@1a</div>", "1a"],
      [/* html */ "@1a", "1a"],
      [/* html */ "<div><!-- @1a --></div>", "1a"],
      [/* html */ "<!-- @1a -->", "1a"],

      // underscore as first character
      [/* html */ "<div @_></div>", "_"],
      [/* html */ "<div>@_</div>", "_"],
      [/* html */ "@_", "_"],
      [/* html */ "<div><!-- @_ --></div>", "_"],
      [/* html */ "<!-- @_ -->", "_"],

      [/* html */ "<div @_a></div>", "_a"],
      [/* html */ "<div>@_a</div>", "_a"],
      [/* html */ "@_a", "_a"],
      [/* html */ "<div><!-- @_a --></div>", "_a"],
      [/* html */ "<!-- @_a -->", "_a"],

      // dash as first character
      [/* html */ "<div @-></div>", "-"],
      [/* html */ "<div>@-</div>", "-"],
      [/* html */ "@-", "-"],
      [/* html */ "<div><!-- @- --></div>", "-"],
      [/* html */ "<!-- @- -->", "-"],

      [/* html */ "<div @-a></div>", "-a"],
      [/* html */ "<div>@-a</div>", "-a"],
      [/* html */ "@-a", "-a"],
      [/* html */ "<div><!-- @-a --></div>", "-a"],
      [/* html */ "<!-- @-a -->", "-a"],

      // non-alphanumeric/dash/underscore character
      [/* html */ "<div @.></div>", "."],
      [/* html */ "<div>@.</div>", "."],
      [/* html */ "@.", "."],
      [/* html */ "<div><!-- @. --></div>", "."],
      [/* html */ "<!-- @. -->", "."],

      [/* html */ "<div @!></div>", "!"],
      [/* html */ "<div>@!</div>", "!"],
      [/* html */ "@!", "!"],
      [/* html */ "<div><!-- @! --></div>", "!"],
      [/* html */ "<!-- @! -->", "!"],

      [/* html */ "<div @$></div>", "$"],
      [/* html */ "<div>@$</div>", "$"],
      [/* html */ "@$", "$"],
      [/* html */ "<div><!-- @$ --></div>", "$"],
      [/* html */ "<!-- @$ -->", "$"],

      [/* html */ "<div @=></div>", ""], // parsed as empty ref key + empty "" attribute
      [/* html */ "<div>@=</div>", "="],
      [/* html */ "@=", "="],
      [/* html */ "<div><!-- @= --></div>", "="],
      [/* html */ "<!-- @= -->", "="],

      [/* html */ "<div @🙂></div>", "🙂"],
      [/* html */ "<div>@🙂</div>", "🙂"],
      [/* html */ "@🙂", "🙂"],
      [/* html */ "<div><!-- @🙂 --></div>", "🙂"],
      [/* html */ "<!-- @🙂 -->", "🙂"],
    ];

    test.each(invalidRefCases)("logs error for invalid ref key in %j", (template, key) => {
      expect.assertions(2);
      using consoleSpy = spyOn(console, "error").mockImplementation(() => {});
      compileNoMacro(template);
      expect(consoleSpy).toHaveBeenCalledWith(`Invalid ref key "${key}" in template:\n${template}`);
      expect(consoleSpy).toHaveBeenCalledTimes(1);
    });

    test.each(invalidRefCases)("returns success false for invalid ref key in %j", (template) => {
      expect.assertions(1);
      // oxlint-disable-next-line no-underscore-dangle
      using _consoleSpy = spyOn(console, "error").mockImplementation(() => {});
      expect(compileNoMacro(template).success).toBeFalse();
    });

    test("returns success false when more than one root element", () => {
      expect.assertions(1);
      const meta = compile(/* html */ "<div></div><div></div>");
      expect(meta.success).toBeFalse();
    });

    test("returns success false when an element has multiple ref markers", () => {
      expect.assertions(1);
      // @ts-expect-error - multiple ref markers
      const meta = compile(/* html */ "<div @a @b></div>");
      expect(meta.success).toBeFalse();
    });

    test("returns success false when doctype found", () => {
      expect.assertions(1);
      const meta = compile(/* html */ "<!DOCTYPE html><div></div>");
      expect(meta.success).toBeFalse();
    });

    test("returns success false when duplicate ref keys found", () => {
      expect.assertions(1);
      // @ts-expect-error - duplicate ref key
      const meta = compile(/* html */ "<div><span>@a</span><span>@a</span></div>");
      expect(meta.success).toBeFalse();
    });

    test("wraps the template in dim escape codes when colors are enabled", () => {
      expect.assertions(1);
      const { enableANSIColors } = Bun;
      // @ts-expect-error - writable at runtime despite readonly type
      Bun.enableANSIColors = true;
      onTestFinished(() => {
        // @ts-expect-error - writable at runtime despite readonly type
        Bun.enableANSIColors = enableANSIColors;
      });
      using consoleSpy = spyOn(console, "error").mockImplementation(() => {});
      const template = /* html */ "<!DOCTYPE html><div></div>";
      compileNoMacro(template);
      expect(consoleSpy).toHaveBeenCalledWith(
        `Doctype not allowed in template:\n\u001B[2m${template}\u001B[0m`,
      );
    });

    test("does not wrap the template when colors are disabled", () => {
      expect.assertions(1);
      const { enableANSIColors } = Bun;
      // @ts-expect-error - writable at runtime despite readonly type
      Bun.enableANSIColors = false;
      onTestFinished(() => {
        // @ts-expect-error - writable at runtime despite readonly type
        Bun.enableANSIColors = enableANSIColors;
      });
      using consoleSpy = spyOn(console, "error").mockImplementation(() => {});
      const template = /* html */ "<!DOCTYPE html><div></div>";
      compileNoMacro(template);
      expect(consoleSpy).toHaveBeenCalledWith(`Doctype not allowed in template:\n${template}`);
    });
  });

  test("returns expected html for basic template", () => {
    expect.assertions(2);
    const meta = compile(
      /* html */ `
        <ul>
          <li>A</li>
          <li>B</li>
          <li>C</li>
        </ul>
      `,
      { keepEndTags: true },
    );
    expect(meta.success).toBeTrue();
    expect(meta.html).toBe(/* html */ "<ul><li>A</li><li>B</li><li>C</li></ul>");
  });

  test("returns expected html for basic template with messy whitespace", () => {
    expect.assertions(2);
    const meta = compile(
      /* html */ `
      <ul  >
        <li\f\n\r\t\u0020
          data-whitespace="\f\n\r\t\v\u0020\u00A0\u1680\u2000\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF"
            >A</li>
        <li
          >
            B</li>
        <li data-value = "test"   >C
          </li>
      </ul>
    `,
      { keepEndTags: true },
    );
    expect(meta.success).toBeTrue();
    expect(meta.html).toBe(
      `<ul  ><li\f\n\r\t\u0020
          data-whitespace="\f\n\r\t\v\u0020\u00A0\u1680\u2000\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF"
            >A</li><li
          >B</li><li data-value = "test"   >C</li></ul>`,
    );
  });

  test("returns expected html for SVG template", () => {
    expect.assertions(2);
    const meta = compile(
      /* html */ `
        <svg>
          <circle cx=10 cy='10' r="10" />
        </svg>
      `,
      { keepEndTags: true },
    );
    expect(meta.success).toBeTrue();
    expect(meta.html).toBe(/* html */ "<svg><circle cx=10 cy='10' r=\"10\" /></svg>");
  });

  describe("keepSpaces option", () => {
    test("removes spaces between tags and text by default", () => {
      expect.assertions(2);
      const meta = compile(
        /* html */ "<div> x   \f\n\r\t\v\u0020\u00A0\u1680\u2000\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF  </div>",
        { keepEndTags: true },
      );
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<div>x</div>");
    });

    test("keeps spaces between tags and text when option is true", () => {
      expect.assertions(2);
      const meta = compile(
        /* html */ "<div> x   \f\n\r\t\v\u0020\u00A0\u1680\u2000\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF  </div>",
        { keepEndTags: true, keepSpaces: true },
      );
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<div> x </div>");
    });

    test("removes spaces between tags and text when option is false", () => {
      expect.assertions(2);
      const meta = compile(
        /* html */ "<div> x   \f\n\r\t\v\u0020\u00A0\u1680\u2000\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF  </div>",
        { keepEndTags: true, keepSpaces: false },
      );
      expect(meta.success).toBeTrue();
      expect(meta.html).toBe(/* html */ "<div>x</div>");
    });
  });
});

// Characterization: HTMLRewriter behaviour that compile() relies on.
describe("HTMLRewriter", () => {
  describe("text chunking", () => {
    test("splits a text node on a bare less-than", () => {
      expect.assertions(1);
      const chunks: [text: string, lastInTextNode: boolean][] = [];
      new HTMLRewriter()
        .onDocument({
          text(chunk) {
            chunks.push([chunk.text, chunk.lastInTextNode]);
          },
        })
        .transform(/* html */ "<div>a < b</div>");
      expect(chunks).toEqual([
        ["a ", false],
        ["<", false],
        [" b", false],
        ["", true],
      ]);
    });

    // Splitting is tokenizer driven, not size or stream driven.
    test("does not split on size", () => {
      expect.assertions(1);
      let chunks = 0;
      new HTMLRewriter()
        .onDocument({
          text(chunk) {
            if (!chunk.lastInTextNode) chunks++;
          },
        })
        .transform(/* html */ `<div>${"y".repeat(1e6)}</div>`);
      expect(chunks).toBe(1);
    });

    test.each([
      [/* html */ "<div>a &lt; b</div>"],
      [/* html */ "<div>a && b</div>"],
      [/* html */ "<div>a --> b</div>"],
      [/* html */ "<div>a </ b</div>"],
      [/* html */ "<div>a <! b</div>"],
    ])("does not split %j", (template) => {
      expect.assertions(1);
      let chunks = 0;
      new HTMLRewriter()
        .onDocument({
          text(chunk) {
            if (!chunk.lastInTextNode) chunks++;
          },
        })
        .transform(template);
      expect(chunks).toBe(1);
    });

    test("terminates every text node with one empty last chunk", () => {
      expect.assertions(1);
      const flags: boolean[] = [];
      new HTMLRewriter()
        .onDocument({
          text(chunk) {
            flags.push(chunk.lastInTextNode);
          },
        })
        .transform(/* html */ "<div>a<span>b</span>c</div>");
      expect(flags).toEqual([false, true, false, true, false, true]);
    });

    test("flushes all chunks of a text node before the next element", () => {
      expect.assertions(1);
      const sequence: string[] = [];
      new HTMLRewriter()
        .onDocument({
          text(chunk) {
            sequence.push(chunk.lastInTextNode ? "END" : `t:${chunk.text}`);
          },
        })
        .on("*", {
          element(node) {
            sequence.push(`el:${node.tagName}`);
          },
        })
        .transform(/* html */ "<div>a < b<span>c</span></div>");
      expect(sequence).toEqual(["el:div", "t:a ", "t:<", "t: b", "END", "el:span", "t:c", "END"]);
    });

    test("reinserts at the right position when replacing the last chunk", () => {
      expect.assertions(1);
      let buffer = "";
      const html = new HTMLRewriter()
        .onDocument({
          text(chunk) {
            buffer += chunk.text;
            if (!chunk.lastInTextNode) {
              chunk.remove();
              return;
            }
            const text = buffer;
            buffer = "";
            chunk.replace(`[${text}]`, { html: true });
          },
        })
        .transform(/* html */ "<div>a < b<span>c</span></div>");
      expect(html).toBe(/* html */ "<div>[a < b]<span>[c]</span></div>");
    });
  });

  describe("end tag handlers", () => {
    test("replaces a previously registered handler", () => {
      expect.assertions(1);
      const fired: string[] = [];
      new HTMLRewriter()
        .on("*", {
          element(node) {
            node.onEndTag(() => {
              fired.push("first");
            });
            node.onEndTag(() => {
              fired.push("second");
            });
          },
        })
        .transform(/* html */ "<div>x</div>");
      expect(fired).toEqual(["second"]);
    });

    test("replaces a handler registered by another on() handler", () => {
      expect.assertions(1);
      const fired: string[] = [];
      new HTMLRewriter()
        .on("*", {
          element(node) {
            node.onEndTag(() => {
              fired.push("star");
            });
          },
        })
        .on("pre", {
          element(node) {
            node.onEndTag(() => {
              fired.push("pre");
            });
          },
        })
        .transform(/* html */ "<pre>x</pre>");
      expect(fired).toEqual(["pre"]);
    });

    // compile() guards onEndTag on canHaveContent alone; the last two rows show selfClosing doesn't predict the throw.
    test.each([
      [/* html */ "<div></div>", true, false, false],
      [/* html */ "<input>", false, false, true],
      [/* html */ "<br>", false, false, true],
      [/* html */ "<svg/>", false, true, true],
      [/* html */ "<div/>", true, true, false],
      [/* html */ "<p/>", true, true, false],
    ])(
      "%j: canHaveContent %p, selfClosing %p, onEndTag throws %p",
      (template, canHaveContent, selfClosing, shouldThrow) => {
        expect.assertions(3);
        let didThrow = false;
        new HTMLRewriter()
          .on("*", {
            element(node) {
              expect(node.canHaveContent).toBe(canHaveContent);
              expect(node.selfClosing).toBe(selfClosing);
              try {
                node.onEndTag(() => {});
              } catch {
                didThrow = true;
              }
            },
          })
          .transform(template);
        expect(didThrow).toBe(shouldThrow);
      },
    );

    // Correct for compile(): the parser also keeps <div/> open, so what follows is a child, not a second root.
    test("never fires for an element written with a self-closing slash", () => {
      expect.assertions(3);
      let wasFired = false;
      new HTMLRewriter()
        .on("*", {
          element(node) {
            expect(node.canHaveContent).toBeTrue();
            expect(node.selfClosing).toBeTrue();
            node.onEndTag(() => {
              wasFired = true;
            });
          },
        })
        .transform(/* html */ "<div/>");
      expect(wasFired).toBeFalse();
    });

    test("fires for implied end tags", () => {
      expect.assertions(1);
      const fired: string[] = [];
      new HTMLRewriter()
        .on("*", {
          element(node) {
            const { tagName } = node;
            if (node.canHaveContent && !node.selfClosing) {
              node.onEndTag(() => {
                fired.push(tagName);
              });
            }
          },
        })
        .transform(/* html */ "<div><pre>a</div>");
      expect(fired).toEqual(["pre", "div"]);
    });
  });

  describe("attributes", () => {
    test("truncates iteration when an attribute is removed", () => {
      expect.assertions(2);
      const iterated: string[] = [];
      const html = new HTMLRewriter()
        .on("*", {
          element(node) {
            for (const [name] of node.attributes) {
              iterated.push(name);
              if (name[0] === "@") node.removeAttribute(name);
            }
          },
        })
        .transform(/* html */ "<div @a x=1 @b y=2 @c></div>");
      expect(iterated).toEqual(["@a"]);
      expect(html).toBe(/* html */ "<div x=1 @b y=2 @c></div>");
    });

    test("lowercases attribute names", () => {
      expect.assertions(1);
      let names: string[] = [];
      new HTMLRewriter()
        .on("*", {
          element(node) {
            names = [...node.attributes].map(([name]) => name);
          },
        })
        .transform(/* html */ '<div @Foo DATA-Bar="x"></div>');
      expect(names).toEqual(["@foo", "data-bar"]);
    });
  });

  describe("comments and doctype", () => {
    test("allows after() on a removed comment", () => {
      expect.assertions(1);
      const html = new HTMLRewriter()
        .onDocument({
          comments(node) {
            node.remove();
            node.after(/* html */ "<!>", { html: true });
          },
        })
        .transform(/* html */ "<div><!-- @a --></div>");
      expect(html).toBe(/* html */ "<div><!></div>");
    });

    test.each([
      [/* html */ "<!DOCTYPE html><div></div>"],
      [/* html */ "<div><!DOCTYPE html></div>"],
      [/* html */ "<div></div><!DOCTYPE html>"],
    ])("reports a doctype in %j", (template) => {
      expect.assertions(1);
      let found = 0;
      new HTMLRewriter()
        .onDocument({
          doctype() {
            found++;
          },
        })
        .transform(template);
      expect(found).toBe(1);
    });
  });
});
