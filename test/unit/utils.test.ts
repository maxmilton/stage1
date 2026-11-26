// oxlint-disable unicorn/no-useless-undefined

import { describe, expect, expectTypeOf, test } from "bun:test";
import {
  $,
  $$,
  append,
  clone,
  create,
  fragment,
  insert,
  noop,
  prepend,
  replace,
  text,
} from "../../src/utils.ts";

// Read-only templates: tests mutate only clones, so no state carries between tests.
const ul = document.createElement("ul");
const liA = document.createElement("li");
liA.className = "a";
const liB = document.createElement("li");
liB.className = "b";
const liC = document.createElement("li");
liC.className = "c";

// oxlint-disable-next-line typescript/no-extraneous-class
class Sample {}

const NOT_DOM_NODES = [
  null,
  undefined,
  "",
  "div",
  "<div>",
  "<div></div>",
  0,
  1,
  -1,
  1n,
  -1n,
  Number.MAX_VALUE,
  Number.MIN_VALUE,
  Infinity,
  -Infinity,
  Number.NaN,
  BigInt(Number.MAX_SAFE_INTEGER + 1),
  true,
  false,
  {},
  [],
  [liA.cloneNode()],
  () => {},
  () => liA.cloneNode(),
  function div() {},
  Sample,
  new Sample(),
  Symbol("test"),
  new Map(),
  new Set(),
  new Int8Array(1),
  new Uint8Array(1),
] as const;

describe("noop", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf(noop).not.toBeAny();
    expectTypeOf(noop).toBeFunction();
    expectTypeOf(noop).parameters.toEqualTypeOf<[]>();
    expectTypeOf(noop).returns.not.toBeAny();
    expectTypeOf(noop).returns.toBeVoid();
    expectTypeOf(noop).returns.not.toBeUndefined();
  });

  test("is a function", () => {
    expect.assertions(2);
    expect(noop).toBeFunction();
    expect(noop).not.toBeClass();
  });

  test("expects no parameters", () => {
    expect.assertions(1);
    expect(noop).toHaveParameters(0, 0);
  });

  test("returns undefined", () => {
    expect.assertions(1);
    // oxlint-disable-next-line typescript/no-confusing-void-expression
    expect(noop()).toBeUndefined();
  });

  test("is an empty function", () => {
    expect.assertions(1);
    expect(noop.toString()).toBe("() => {}");
  });
});

describe("fragment", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf(fragment).not.toBeAny();
    expectTypeOf(fragment).toBeFunction();
    expectTypeOf(fragment).parameters.toEqualTypeOf<[]>();
    expectTypeOf(fragment).returns.not.toBeAny();
    expectTypeOf(fragment).returns.not.toBeNever();
    expectTypeOf(fragment).returns.toEqualTypeOf<DocumentFragment>();
  });

  test("is a function", () => {
    expect.assertions(2);
    expect(fragment).toBeFunction();
    expect(fragment).not.toBeClass();
  });

  test("expects no parameters", () => {
    expect.assertions(1);
    expect(fragment).toHaveParameters(0, 0);
  });

  test("returns a DocumentFragment", () => {
    expect.assertions(1);
    expect(fragment()).toBeInstanceOf(window.DocumentFragment);
  });
});

describe("text", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf(text).not.toBeAny();
    expectTypeOf(text).toBeFunction();
    expectTypeOf(text).parameters.toEqualTypeOf<[string]>();
    expectTypeOf(text).returns.not.toBeAny();
    expectTypeOf(text).returns.not.toBeNever();
    expectTypeOf(text).returns.toEqualTypeOf<Text>();
  });

  test("is a function", () => {
    expect.assertions(2);
    expect(text).toBeFunction();
    expect(text).not.toBeClass();
  });

  test("expects 1 parameter", () => {
    expect.assertions(1);
    expect(text).toHaveParameters(1, 0);
  });

  test("returns a Text node", () => {
    expect.assertions(1);
    expect(text("test")).toBeInstanceOf(window.Text);
  });

  test("sets text content", () => {
    expect.assertions(1);
    expect(text("test").textContent).toBe("test");
  });
});

describe("create", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf(create).not.toBeAny();
    expectTypeOf(create).toBeFunction();
    expectTypeOf(create).parameters.toEqualTypeOf<
      [keyof HTMLElementTagNameMap] | [`${string}-${string}`]
    >();
    expectTypeOf(create).returns.not.toBeAny();
    expectTypeOf(create).returns.not.toBeNever();
    expectTypeOf(create).returns.toEqualTypeOf<
      HTMLElementTagNameMap[keyof HTMLElementTagNameMap]
    >();
    expectTypeOf(create("div")).not.toBeAny();
    expectTypeOf(create("div")).toEqualTypeOf<HTMLDivElement>();
    expectTypeOf(create("li")).toEqualTypeOf<HTMLLIElement>();
    expectTypeOf(create("x-widget")).toEqualTypeOf<HTMLElement>();
    // @ts-expect-error - neither a known HTML tag nor a hyphenated name
    create("nope");
  });

  test("is a function", () => {
    expect.assertions(2);
    expect(create).toBeFunction();
    expect(create).not.toBeClass();
  });

  test("expects 1 parameter", () => {
    expect.assertions(1);
    expect(create).toHaveParameters(1, 0);
  });

  // Characterization: create() forwards to document.createElement, so this pins happy-dom's tag mapping.
  const inputs: [tag: keyof HTMLElementTagNameMap, ctor: new () => HTMLElement][] = [
    ["div", window.HTMLDivElement],
    ["span", window.HTMLSpanElement],
    ["a", window.HTMLAnchorElement],
    ["img", window.HTMLImageElement],
    ["h1", window.HTMLHeadingElement],
    ["h2", window.HTMLHeadingElement],
    ["h3", window.HTMLHeadingElement],
    ["h4", window.HTMLHeadingElement],
    ["h5", window.HTMLHeadingElement],
    ["h6", window.HTMLHeadingElement],
    ["p", window.HTMLParagraphElement],
    ["input", window.HTMLInputElement],
    ["textarea", window.HTMLTextAreaElement],
    ["button", window.HTMLButtonElement],
    ["select", window.HTMLSelectElement],
    ["option", window.HTMLOptionElement],
    ["optgroup", window.HTMLOptGroupElement],
    ["datalist", window.HTMLDataListElement],
    ["form", window.HTMLFormElement],
    ["fieldset", window.HTMLFieldSetElement],
    ["legend", window.HTMLLegendElement],
    ["label", window.HTMLLabelElement],
    ["ul", window.HTMLUListElement],
    ["ol", window.HTMLOListElement],
    ["li", window.HTMLLIElement],
    ["dl", window.HTMLDListElement],
    ["dt", window.HTMLElement],
    ["dd", window.HTMLElement],
    ["table", window.HTMLTableElement],
    ["caption", window.HTMLTableCaptionElement],
    ["thead", window.HTMLTableSectionElement],
    ["tbody", window.HTMLTableSectionElement],
    ["tfoot", window.HTMLTableSectionElement],
    ["colgroup", window.HTMLTableColElement],
    ["col", window.HTMLTableColElement],
    ["tr", window.HTMLTableRowElement],
    ["td", window.HTMLTableCellElement],
    ["th", window.HTMLTableCellElement],
    ["hr", window.HTMLHRElement],
    ["br", window.HTMLBRElement],
    ["pre", window.HTMLPreElement],
    ["blockquote", window.HTMLQuoteElement],
    ["q", window.HTMLQuoteElement],
    ["ins", window.HTMLModElement],
    ["del", window.HTMLModElement],
    ["iframe", window.HTMLIFrameElement],
    ["embed", window.HTMLEmbedElement],
    ["object", window.HTMLObjectElement],
    ["video", window.HTMLVideoElement],
    ["audio", window.HTMLAudioElement],
    ["source", window.HTMLSourceElement],
    ["track", window.HTMLTrackElement],
    ["canvas", window.HTMLCanvasElement],
    ["map", window.HTMLMapElement],
    ["area", window.HTMLAreaElement],
    ["time", window.HTMLTimeElement],
    ["template", window.HTMLTemplateElement],
    ["slot", window.HTMLSlotElement],
  ];

  test.each(inputs)("returns the expected element for %s argument", (input, expected) => {
    expect.assertions(1);
    expect(create(input)).toBeInstanceOf(expected);
  });

  test("returns the expected element for x argument", () => {
    expect.assertions(1);
    // @ts-expect-error - "x" is neither a known HTML tag nor a hyphenated name
    expect(create("x")).toBeInstanceOf(window.HTMLUnknownElement);
  });

  // Characterization: happy-dom's validation of an empty tag name.
  test("throws when parameter is an empty string", () => {
    expect.assertions(1);
    // @ts-expect-error - intentional invalid parameters
    expect(() => create("")).toThrow(window.DOMException);
  });
});

describe("clone", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf(clone).not.toBeAny();
    expectTypeOf(clone).toBeFunction();
    expectTypeOf(clone).parameters.toEqualTypeOf<[Node]>();
    expectTypeOf(clone).returns.not.toBeAny();
    expectTypeOf(clone).returns.not.toBeNever();
    expectTypeOf(clone).returns.toEqualTypeOf<Node>();
    expectTypeOf(clone<HTMLLIElement>).toEqualTypeOf<(node: HTMLLIElement) => HTMLLIElement>();
    expectTypeOf((li: HTMLLIElement) => clone(li)).returns.toEqualTypeOf<HTMLLIElement>();
  });

  test("is a function", () => {
    expect.assertions(2);
    expect(clone).toBeFunction();
    expect(clone).not.toBeClass();
  });

  test("expects 1 parameter", () => {
    expect.assertions(1);
    expect(clone).toHaveParameters(1, 0);
  });

  test("returns new node (with same properties)", () => {
    expect.assertions(2);
    const newNode = liA.cloneNode() as HTMLLIElement;
    const result = clone(newNode);
    expect(result).not.toBe(newNode);
    expect(result).toEqual(newNode);
  });

  // Characterization: happy-dom's argument validation.
  test("throws without parameters", () => {
    expect.assertions(3);
    // @ts-expect-error - intentional invalid parameters
    expect(() => clone()).toThrow(window.TypeError);
    // @ts-expect-error - intentional invalid parameters
    expect(() => clone(null)).toThrow(window.TypeError);
    // @ts-expect-error - intentional invalid parameters
    expect(() => clone(undefined)).toThrow(window.TypeError);
  });

  test("clones descendant nodes", () => {
    expect.assertions(4);
    const root = ul.cloneNode() as HTMLUListElement;
    root.append(liA.cloneNode());
    root.append(liB.cloneNode());
    const result = clone(root);
    expect(result.children).toHaveLength(2);
    expect(result.firstChild).not.toBe(root.firstChild);
    expect(result.lastChild).not.toBe(root.lastChild);
    expect(result.outerHTML).toBe(root.outerHTML);
  });

  // Characterization: happy-dom's cloneNode across element types.
  test.each(["div", "span", "p", "a", "button", "input", "textarea", "select"] as const)(
    "returns a cloned %s element",
    (tag) => {
      expect.assertions(2);
      const input = document.createElement(tag);
      const result = clone(input);
      expect(result).not.toBe(input);
      expect(result.tagName).toBe(input.tagName);
    },
  );
});

describe("append", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf(append).not.toBeAny();
    expectTypeOf(append).toBeFunction();
    expectTypeOf(append).parameters.toEqualTypeOf<[Node, Node]>();
    expectTypeOf(append).returns.not.toBeAny();
    expectTypeOf(append).returns.not.toBeNever();
    expectTypeOf(append).returns.toEqualTypeOf<Node>();
    expectTypeOf(append<HTMLLIElement>).toEqualTypeOf<
      (node: HTMLLIElement, parent: Node) => HTMLLIElement
    >();
    expectTypeOf((li: HTMLLIElement, parent: Node) =>
      append(li, parent),
    ).returns.toEqualTypeOf<HTMLLIElement>();
  });

  test("is a function", () => {
    expect.assertions(2);
    expect(append).toBeFunction();
    expect(append).not.toBeClass();
  });

  test("expects 2 parameters", () => {
    expect.assertions(1);
    expect(append).toHaveParameters(2, 0);
  });

  test("returns appended node", () => {
    expect.assertions(1);
    const root = ul.cloneNode() as HTMLUListElement;
    const newNode = liA.cloneNode() as HTMLLIElement;
    const result = append(newNode, root);
    expect(result).toBe(newNode);
  });

  // Characterization: happy-dom's argument validation.
  test("throws without parameters", () => {
    expect.assertions(5);
    // @ts-expect-error - intentional invalid parameters
    expect(() => append()).toThrow(window.TypeError);
    // @ts-expect-error - intentional invalid parameters
    expect(() => append(null)).toThrow(window.TypeError);
    // @ts-expect-error - intentional invalid parameters
    expect(() => append(undefined)).toThrow(window.TypeError);
    // @ts-expect-error - intentional invalid parameters
    expect(() => append(null, null)).toThrow(window.TypeError);
    // @ts-expect-error - intentional invalid parameters
    expect(() => append(undefined, undefined)).toThrow(window.TypeError);
  });

  // Characterization: happy-dom's argument validation.
  test("throws when parameters are not an element", () => {
    expect.assertions(NOT_DOM_NODES.length * 2);
    for (const input of NOT_DOM_NODES) {
      // @ts-expect-error - intentional invalid parameters
      expect(() => append(ul.cloneNode(), input)).toThrow(window.TypeError);
      // @ts-expect-error - intentional invalid parameters
      expect(() => append(input, ul.cloneNode())).toThrow(window.TypeError);
    }
  });

  test("appends child element", () => {
    expect.assertions(1);
    const root = ul.cloneNode() as HTMLUListElement;
    append(liA.cloneNode(), root);
    append(liB.cloneNode(), root);
    append(liC.cloneNode(), root);
    expect(root.outerHTML).toBe(
      /* html */ '<ul><li class="a"></li><li class="b"></li><li class="c"></li></ul>',
    );
  });

  test("moves existing child element to new parent", () => {
    expect.assertions(3);
    const root = ul.cloneNode() as HTMLUListElement;
    const newParent = ul.cloneNode() as HTMLUListElement;
    const node = liA.cloneNode() as HTMLLIElement;
    root.append(node);
    append(node, newParent);
    expect(root.childNodes).toHaveLength(0);
    expect(newParent.firstChild).toBe(node);
    expect(node.parentNode).toBe(newParent);
  });
});

describe("prepend", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf(prepend).not.toBeAny();
    expectTypeOf(prepend).toBeFunction();
    expectTypeOf(prepend).parameters.toEqualTypeOf<[Node, Node]>();
    expectTypeOf(prepend).returns.not.toBeAny();
    expectTypeOf(prepend).returns.not.toBeNever();
    expectTypeOf(prepend).returns.toEqualTypeOf<Node>();
    expectTypeOf(prepend<HTMLLIElement>).toEqualTypeOf<
      (node: HTMLLIElement, parent: Node) => HTMLLIElement
    >();
    expectTypeOf((li: HTMLLIElement, parent: Node) =>
      prepend(li, parent),
    ).returns.toEqualTypeOf<HTMLLIElement>();
  });

  test("is a function", () => {
    expect.assertions(2);
    expect(prepend).toBeFunction();
    expect(prepend).not.toBeClass();
  });

  test("expects 2 parameters", () => {
    expect.assertions(1);
    expect(prepend).toHaveParameters(2, 0);
  });

  test("returns prepended node", () => {
    expect.assertions(1);
    const root = ul.cloneNode() as HTMLUListElement;
    const newNode = liA.cloneNode() as HTMLLIElement;
    const result = prepend(newNode, root);
    expect(result).toBe(newNode);
  });

  // Characterization: happy-dom's argument validation.
  test("throws without parameters", () => {
    expect.assertions(5);
    // @ts-expect-error - intentional invalid parameters
    expect(() => prepend()).toThrow(window.TypeError);
    // @ts-expect-error - intentional invalid parameters
    expect(() => prepend(null)).toThrow(window.TypeError);
    // @ts-expect-error - intentional invalid parameters
    expect(() => prepend(undefined)).toThrow(window.TypeError);
    // @ts-expect-error - intentional invalid parameters
    expect(() => prepend(null, null)).toThrow(window.TypeError);
    // @ts-expect-error - intentional invalid parameters
    expect(() => prepend(undefined, undefined)).toThrow(window.TypeError);
  });

  // Characterization: happy-dom's argument validation.
  test("throws when parameters are not an element", () => {
    expect.assertions(NOT_DOM_NODES.length * 2);
    for (const input of NOT_DOM_NODES) {
      // @ts-expect-error - intentional invalid parameters
      expect(() => prepend(ul.cloneNode(), input)).toThrow(window.TypeError);
      // @ts-expect-error - intentional invalid parameters
      expect(() => prepend(input, ul.cloneNode())).toThrow(window.TypeError);
    }
  });

  test("prepends child element", () => {
    expect.assertions(1);
    const root = ul.cloneNode() as HTMLUListElement;
    prepend(liA.cloneNode(), root);
    prepend(liB.cloneNode(), root);
    prepend(liC.cloneNode(), root);
    expect(root.outerHTML).toBe(
      /* html */ '<ul><li class="c"></li><li class="b"></li><li class="a"></li></ul>',
    );
  });

  test("moves existing child element to start of new parent", () => {
    expect.assertions(3);
    const root = ul.cloneNode() as HTMLUListElement;
    const newParent = ul.cloneNode() as HTMLUListElement;
    const node = liA.cloneNode() as HTMLLIElement;
    newParent.append(liB.cloneNode());
    root.append(node);
    prepend(node, newParent);
    expect(root.childNodes).toHaveLength(0);
    expect(newParent.firstChild).toBe(node);
    expect(node.parentNode).toBe(newParent);
  });
});

describe("insert", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf(insert).not.toBeAny();
    expectTypeOf(insert).toBeFunction();
    expectTypeOf(insert).parameters.toEqualTypeOf<[Node, Node]>();
    expectTypeOf(insert).returns.not.toBeAny();
    expectTypeOf(insert).returns.not.toBeNever();
    expectTypeOf(insert).returns.toEqualTypeOf<Node>();
    expectTypeOf(insert<HTMLLIElement>).toEqualTypeOf<
      (node: HTMLLIElement, target: Node) => HTMLLIElement
    >();
    expectTypeOf((li: HTMLLIElement, target: Node) =>
      insert(li, target),
    ).returns.toEqualTypeOf<HTMLLIElement>();
  });

  test("is a function", () => {
    expect.assertions(2);
    expect(insert).toBeFunction();
    expect(insert).not.toBeClass();
  });

  test("expects 2 parameters", () => {
    expect.assertions(1);
    expect(insert).toHaveParameters(2, 0);
  });

  test("returns inserted node", () => {
    expect.assertions(1);
    const root = ul.cloneNode() as HTMLUListElement;
    const target = liA.cloneNode() as HTMLLIElement;
    root.append(target);
    const newNode = liB.cloneNode() as HTMLLIElement;
    const result = insert(newNode, target);
    expect(result).toBe(newNode);
  });

  // Characterization: happy-dom's argument validation.
  test("throws without parameters", () => {
    expect.assertions(5);
    // @ts-expect-error - intentional invalid parameters
    expect(() => insert()).toThrow(window.TypeError);
    // @ts-expect-error - intentional invalid parameters
    expect(() => insert(null)).toThrow(window.TypeError);
    // @ts-expect-error - intentional invalid parameters
    expect(() => insert(undefined)).toThrow(window.TypeError);
    // @ts-expect-error - intentional invalid parameters
    expect(() => insert(null, null)).toThrow(window.TypeError);
    // @ts-expect-error - intentional invalid parameters
    expect(() => insert(undefined, undefined)).toThrow(window.TypeError);
  });

  // Characterization: happy-dom's argument validation.
  test("throws when parameters are not an element", () => {
    expect.assertions(NOT_DOM_NODES.length * 2);
    for (const input of NOT_DOM_NODES) {
      // @ts-expect-error - intentional invalid parameters
      expect(() => insert(ul.cloneNode(), input)).toThrow(window.TypeError);
      // @ts-expect-error - intentional invalid parameters
      expect(() => insert(input, ul.cloneNode())).toThrow(window.TypeError);
    }
  });

  test("throws when target element has no parent", () => {
    expect.assertions(1);
    const target = ul.cloneNode() as HTMLUListElement;
    const node = liA.cloneNode() as HTMLLIElement;
    expect(() => insert(node, target)).toThrow(window.TypeError);
  });

  test("inserts child element after target element", () => {
    expect.assertions(1);
    const root = ul.cloneNode() as HTMLUListElement;
    const target = liA.cloneNode() as HTMLLIElement;
    root.append(target);
    insert(liB.cloneNode(), target);
    insert(liC.cloneNode(), target);
    expect(root.outerHTML).toBe(
      /* html */ '<ul><li class="a"></li><li class="c"></li><li class="b"></li></ul>',
    );
  });

  test("moves existing child element after target element", () => {
    expect.assertions(3);
    const root = ul.cloneNode() as HTMLUListElement;
    const newParent = ul.cloneNode() as HTMLUListElement;
    const target = liA.cloneNode() as HTMLLIElement;
    const node = liB.cloneNode() as HTMLLIElement;
    root.append(node);
    newParent.append(target);
    insert(node, target);
    expect(root.childNodes).toHaveLength(0);
    expect(target.nextSibling).toBe(node);
    expect(node.parentNode).toBe(newParent);
  });
});

describe("replace", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf(replace).not.toBeAny();
    expectTypeOf(replace).toBeFunction();
    expectTypeOf(replace).parameters.toEqualTypeOf<[Node, Node]>();
    expectTypeOf(replace).returns.not.toBeAny();
    expectTypeOf(replace).returns.not.toBeNever();
    expectTypeOf(replace).returns.toEqualTypeOf<Node>();
    expectTypeOf(replace<HTMLLIElement>).toEqualTypeOf<
      (node: HTMLLIElement, target: Node) => HTMLLIElement
    >();
    expectTypeOf((li: HTMLLIElement, target: Node) =>
      replace(li, target),
    ).returns.toEqualTypeOf<HTMLLIElement>();
  });

  test("is a function", () => {
    expect.assertions(2);
    expect(replace).toBeFunction();
    expect(replace).not.toBeClass();
  });

  test("expects 2 parameters", () => {
    expect.assertions(1);
    expect(replace).toHaveParameters(2, 0);
  });

  test("returns new node", () => {
    expect.assertions(1);
    const root = ul.cloneNode() as HTMLUListElement;
    const target = liA.cloneNode() as HTMLLIElement;
    root.append(target);
    const newNode = liB.cloneNode() as HTMLLIElement;
    const result = replace(newNode, target);
    expect(result).toBe(newNode);
  });

  // Characterization: happy-dom's argument validation.
  test("throws without parameters", () => {
    expect.assertions(5);
    // @ts-expect-error - intentional invalid parameters
    expect(() => replace()).toThrow(window.TypeError);
    // @ts-expect-error - intentional invalid parameters
    expect(() => replace(null)).toThrow(window.TypeError);
    // @ts-expect-error - intentional invalid parameters
    expect(() => replace(undefined)).toThrow(window.TypeError);
    // @ts-expect-error - intentional invalid parameters
    expect(() => replace(null, null)).toThrow(window.TypeError);
    // @ts-expect-error - intentional invalid parameters
    expect(() => replace(undefined, undefined)).toThrow(window.TypeError);
  });

  // Characterization: happy-dom's argument validation.
  test("throws when parameters are not an element", () => {
    expect.assertions(NOT_DOM_NODES.length * 2);
    for (const input of NOT_DOM_NODES) {
      // @ts-expect-error - intentional invalid parameters
      expect(() => replace(ul.cloneNode(), input)).toThrow(window.TypeError);
      // @ts-expect-error - intentional invalid parameters
      expect(() => replace(input, ul.cloneNode())).toThrow(window.TypeError);
    }
  });

  test("throws when target element has no parent", () => {
    expect.assertions(1);
    const target = ul.cloneNode() as HTMLUListElement;
    const node = liA.cloneNode() as HTMLLIElement;
    expect(() => replace(node, target)).toThrow(window.TypeError);
  });

  test("replaces target element with child element", () => {
    expect.assertions(1);
    const root = ul.cloneNode() as HTMLUListElement;
    const target = liA.cloneNode() as HTMLLIElement;
    root.append(target);
    replace(liB.cloneNode(), target);
    expect(root.outerHTML).toBe(/* html */ '<ul><li class="b"></li></ul>');
  });

  test("adopts a detached node into the target's parent", () => {
    expect.assertions(3);
    const parent = ul.cloneNode() as HTMLUListElement;
    const target = liA.cloneNode() as HTMLLIElement;
    parent.append(target);
    const newNode = liB.cloneNode() as HTMLLIElement;
    expect(newNode.parentNode).toBeNull(); // guard: not in the DOM before the call
    replace(newNode, target);
    expect(newNode.parentNode).toBe(parent);
    expect(target.parentNode).toBeNull();
  });

  test("moves an already-attached node to the target's parent", () => {
    expect.assertions(3);
    const parentX = ul.cloneNode() as HTMLUListElement;
    const parentY = ul.cloneNode() as HTMLUListElement;
    const node = liB.cloneNode() as HTMLLIElement;
    const target = liC.cloneNode() as HTMLLIElement;
    parentX.append(node);
    parentY.append(target);
    replace(node, target);
    expect(node.parentNode).toBe(parentY);
    expect(parentX.childNodes).toHaveLength(0);
    expect(target.parentNode).toBeNull();
  });

  test("moves the replacement's descendants with it", () => {
    expect.assertions(3);
    const root = document.createElement("div");
    const parentX = ul.cloneNode() as HTMLUListElement;
    parentX.id = "x";
    const parentY = ul.cloneNode() as HTMLUListElement;
    parentY.id = "y";
    root.append(parentX, parentY);
    const child = liB.cloneNode() as HTMLLIElement;
    parentY.append(child);
    replace(parentY, parentX);
    expect(root.outerHTML).toBe(/* html */ '<div><ul id="y"><li class="b"></li></ul></div>');
    expect(child.parentNode).toBe(parentY);
    expect(parentX.parentNode).toBeNull();
  });
});

describe("$", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf($).not.toBeAny();
    expectTypeOf($).toBeFunction();
    expectTypeOf($).parameters.toEqualTypeOf<[selector: string, parent?: ParentNode | undefined]>();
    expectTypeOf($).returns.not.toBeAny();
    expectTypeOf($).returns.not.toBeNever();
    expectTypeOf($).returns.toEqualTypeOf<Element | null>();
    expectTypeOf($<HTMLLIElement>).returns.toEqualTypeOf<HTMLLIElement | null>();
  });

  test("returns the first matching element within parent", () => {
    expect.assertions(1);
    const root = ul.cloneNode() as HTMLUListElement;
    const first = liB.cloneNode() as HTMLLIElement;
    root.append(liA.cloneNode(), first, liC.cloneNode());
    expect($("li.b, li.c", root)).toBe(first);
  });

  test.serial("searches the document by default", () => {
    expect.assertions(1);
    const root = ul.cloneNode() as HTMLUListElement;
    root.id = "dollar-default";
    document.body.append(root);
    try {
      expect($("#dollar-default")).toBe(root);
    } finally {
      root.remove();
    }
  });

  test("returns null when nothing matches", () => {
    expect.assertions(1);
    const root = ul.cloneNode() as HTMLUListElement;
    root.append(liA.cloneNode());
    expect($("li.b", root)).toBeNull();
  });
});

describe("$$", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf($$).not.toBeAny();
    expectTypeOf($$).toBeFunction();
    expectTypeOf($$).parameters.toEqualTypeOf<
      [selector: string, parent?: ParentNode | undefined]
    >();
    expectTypeOf($$).returns.toEqualTypeOf<Element[]>();
    expectTypeOf($$<HTMLLIElement>).returns.toEqualTypeOf<HTMLLIElement[]>();
  });

  test("returns the matching elements within parent as an array, in document order", () => {
    expect.assertions(2);
    const root = ul.cloneNode() as HTMLUListElement;
    const items = [liA, liB, liC].map((li) => root.appendChild(li.cloneNode() as HTMLLIElement));
    const found = $$("li", root);
    expect(Array.isArray(found)).toBe(true);
    expect(found).toEqual(items);
  });

  test("searches the document by default", () => {
    expect.assertions(1);
    const root = ul.cloneNode() as HTMLUListElement;
    root.id = "dollars-default";
    document.body.append(root);
    try {
      expect($$("#dollars-default")).toEqual([root]);
    } finally {
      root.remove();
    }
  });

  test("returns an empty array when nothing matches", () => {
    expect.assertions(1);
    expect($$("li", ul.cloneNode() as HTMLUListElement)).toEqual([]);
  });

  // Chrome < 51 and Safari < 10: NodeList has no Symbol.iterator, so a spread throws there
  test.serial("Regression: works where a NodeList is not iterable", () => {
    expect.assertions(1);
    const proto = Object.getPrototypeOf(ul.querySelectorAll("li")) as object;
    const iterator = Object.getOwnPropertyDescriptor(proto, Symbol.iterator);
    Object.defineProperty(proto, Symbol.iterator, { value: undefined, configurable: true });
    try {
      const root = ul.cloneNode() as HTMLUListElement;
      root.append(liA.cloneNode(), liB.cloneNode());
      expect($$("li", root)).toHaveLength(2);
    } finally {
      if (iterator) Object.defineProperty(proto, Symbol.iterator, iterator);
      else Reflect.deleteProperty(proto, Symbol.iterator);
    }
  });
});
