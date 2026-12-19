import { describe, expect, expectTypeOf, spyOn, test } from "bun:test";
import { reconcile as reconcileKeyed } from "../../../src/legacy/reconcile/keyed.ts";
import { reconcile as reconcileNonKeyed } from "../../../src/legacy/reconcile/non-keyed.ts";
import { reconcile as reconcileReuseLite } from "../../../src/legacy/reconcile/reuse-lite.ts";
import { reconcile as reconcileReuseNodes } from "../../../src/legacy/reconcile/reuse-nodes.ts";

interface Item {
  readonly id: string;
  readonly label: string;
}

const ITEMS: readonly Item[] = [
  { id: "a", label: "A" },
  { id: "b", label: "B" },
  { id: "c", label: "C" },
  { id: "d", label: "D" },
];
const REORDERED_ITEMS: readonly Item[] = [
  { id: "d", label: "Delta" },
  { id: "b", label: "Beta" },
  { id: "e", label: "Epsilon" },
  { id: "a", label: "Alpha" },
];
const REPLACEMENT_ITEMS: readonly Item[] = [
  { id: "x", label: "X" },
  { id: "y", label: "Y" },
];
const SHUFFLE_FROM_IDS = ["a", "b", "c", "d", "e", "f"] as const;
const SHUFFLE_TO_IDS = ["c", "a", "b", "f", "d", "e"] as const;
// oxfmt-ignore
const SHUFFLE_FROM: readonly Item[] = SHUFFLE_FROM_IDS.map((id) => ({ id, label: id.toUpperCase() }));
const SHUFFLE_TO: readonly Item[] = SHUFFLE_TO_IDS.map((id) => ({ id, label: id.toUpperCase() }));
const IDS = ["a", "b", "c", "d"] as const;
const REORDERED_IDS = ["d", "b", "e", "a"] as const;

const createRow = (item: Item): HTMLSpanElement => {
  const row = document.createElement("span");
  row.dataset["id"] = item.id;
  row.textContent = item.label;
  return row;
};

const updateRow = (row: HTMLSpanElement, item: Item): void => {
  row.dataset["id"] = item.id;
  row.textContent = item.label;
};

const createStringRow = (id: string): HTMLSpanElement => createRow({ id, label: id });
const updateStringRow = (row: HTMLSpanElement, id: string): void => {
  updateRow(row, { id, label: id });
};

const itemOrder = (parent: Element): readonly string[] =>
  [...parent.children].map((node) => (node as HTMLElement).dataset["id"] ?? "");

/** Create a parent element with boundary nodes the reconcilers must not touch. */
const createBoundedParent = (): [
  parent: HTMLDivElement,
  before: HTMLElement,
  after: HTMLElement,
] => {
  const parent = document.createElement("div");
  const before = document.createElement("i");
  const after = document.createElement("i");
  parent.append(before, after);
  return [parent, before, after];
};

describe("keyed", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf(reconcileKeyed).not.toBeAny();
    expectTypeOf(reconcileKeyed).toBeFunction();
    // Erased: the unconstrained `T` -> `unknown` ∴ `keyof T` -> `never`.
    expectTypeOf(reconcileKeyed).parameters.toEqualTypeOf<
      [
        key: never,
        parent: Element,
        items: readonly unknown[],
        next: readonly unknown[],
        create: (item: unknown) => Node,
        update?: ((row: Node, item: unknown) => void) | undefined,
        beforeNode?: Node | undefined,
        afterNode?: Node | null | undefined,
      ]
    >();
    // Characterization: `ReturnType` (behind `.returns`) can't match a `never` parameter ∴ `any`.
    expectTypeOf(reconcileKeyed).returns.toBeAny();
    // Erased above; instantiated to pin item and node types flowing through together.
    expectTypeOf(reconcileKeyed<Item, HTMLSpanElement>).parameters.toEqualTypeOf<
      [
        key: keyof Item,
        parent: Element,
        items: readonly Item[],
        next: readonly Item[],
        create: (item: Item) => HTMLSpanElement,
        update?: ((row: HTMLSpanElement, item: Item) => void) | undefined,
        beforeNode?: Node | undefined,
        afterNode?: Node | null | undefined,
      ]
    >();
    expectTypeOf(reconcileKeyed<Item, HTMLSpanElement>).returns.toBeVoid();
    expectTypeOf(reconcileKeyed<Item, HTMLSpanElement>).returns.not.toBeUndefined();
    // Unannotated callbacks infer the item type from the items and the row type from create.
    expectTypeOf((parent: Element, items: readonly Item[]) => {
      reconcileKeyed(
        "id",
        parent,
        items,
        items,
        (item) => {
          expectTypeOf(item).toEqualTypeOf<Item>();
          return document.createElement("span");
        },
        (row, item) => {
          expectTypeOf(row).toEqualTypeOf<HTMLSpanElement>();
          expectTypeOf(item).toEqualTypeOf<Item>();
        },
      );
      // @ts-expect-error - key must be a property of the items
      reconcileKeyed("missing", parent, items, items, createRow);
    }).toBeFunction();
  });

  test("is a function", () => {
    expect.assertions(2);
    expect(reconcileKeyed).toBeFunction();
    expect(reconcileKeyed).not.toBeClass();
  });

  test("expects 8 parameters (3 optional)", () => {
    expect.assertions(1);
    expect(reconcileKeyed).toHaveParameters(5, 3);
  });

  test("returns undefined", () => {
    expect.assertions(1);
    const parent = document.createElement("div");
    const create = () => document.createElement("div");
    // oxlint-disable-next-line typescript/no-confusing-void-expression
    expect(reconcileKeyed("id", parent, [], [], create)).toBeUndefined();
  });

  test("creates nodes for initial data", () => {
    expect.assertions(2);
    const parent = document.createElement("div");
    reconcileKeyed("id", parent, [], ITEMS, createRow, updateRow);
    expect(itemOrder(parent)).toEqual(["a", "b", "c", "d"]);
    expect(parent.textContent).toBe("ABCD");
  });

  test("reorders existing nodes", () => {
    expect.assertions(1);
    const parent = document.createElement("div");
    reconcileKeyed("id", parent, [], ITEMS, createRow, updateRow);
    reconcileKeyed("id", parent, ITEMS, REORDERED_ITEMS, createRow, updateRow);
    expect(itemOrder(parent)).toEqual(["d", "b", "e", "a"]);
  });

  test("preserves both input arrays when reordering", () => {
    expect.assertions(2);
    const parent = document.createElement("div");
    const items = [
      { id: "b", label: "B" },
      { id: "a", label: "A" },
      { id: "c", label: "C" },
    ] as const;
    const next = [
      { id: "c", label: "C" },
      { id: "b", label: "B" },
      { id: "a", label: "A" },
    ] as const;
    const originalItems = [...items] as const;
    const originalNext = [...next] as const;
    reconcileKeyed("id", parent, [], items, createRow, updateRow);
    reconcileKeyed("id", parent, items, next, createRow, updateRow);
    expect(items).toEqual(originalItems);
    expect(next).toEqual(originalNext);
  });

  test("reorders frozen arrays of frozen items", () => {
    expect.assertions(2);
    const parent = document.createElement("div");
    const items = Object.freeze([
      Object.freeze({ id: "b", label: "B" }),
      Object.freeze({ id: "a", label: "A" }),
      Object.freeze({ id: "c", label: "C" }),
    ]);
    const next = Object.freeze([
      Object.freeze({ id: "c", label: "Sea" }),
      Object.freeze({ id: "b", label: "Bee" }),
      Object.freeze({ id: "a", label: "Aye" }),
    ]);
    reconcileKeyed("id", parent, [], items, createRow, updateRow);
    reconcileKeyed("id", parent, items, next, createRow, updateRow);
    expect(itemOrder(parent)).toEqual(["c", "b", "a"]);
    expect(parent.textContent).toBe("SeaBeeAye");
  });

  test("reuses nodes with matching keys", () => {
    expect.assertions(3);
    const parent = document.createElement("div");
    reconcileKeyed("id", parent, [], ITEMS, createRow, updateRow);
    const nodes = [...parent.children];
    reconcileKeyed("id", parent, ITEMS, REORDERED_ITEMS, createRow, updateRow);
    const [firstNode, secondNode, , fourthNode] = [...parent.children];
    expect(firstNode).toBe(nodes[3]);
    expect(secondNode).toBe(nodes[1]);
    expect(fourthNode).toBe(nodes[0]);
  });

  test("updates reused nodes with the new item", () => {
    expect.assertions(1);
    const parent = document.createElement("div");
    reconcileKeyed("id", parent, [], ITEMS, createRow, updateRow);
    reconcileKeyed("id", parent, ITEMS, REORDERED_ITEMS, createRow, updateRow);
    expect(parent.textContent).toBe("DeltaBetaEpsilonAlpha");
  });

  test("creates nodes for keys not previously rendered", () => {
    expect.assertions(2);
    const parent = document.createElement("div");
    reconcileKeyed("id", parent, [], ITEMS, createRow, updateRow);
    const nodes = [...parent.children];
    reconcileKeyed("id", parent, ITEMS, REORDERED_ITEMS, createRow, updateRow);
    const [_firstNode, _secondNode, thirdNode] = [...parent.children];
    expect(nodes).not.toContain(thirdNode);
    expect(thirdNode.textContent).toBe("Epsilon");
  });

  test("removes nodes for keys absent from new data", () => {
    expect.assertions(2);
    const parent = document.createElement("div");
    reconcileKeyed("id", parent, [], ITEMS, createRow, updateRow);
    const nodes = [...parent.children];
    reconcileKeyed("id", parent, ITEMS, REORDERED_ITEMS, createRow, updateRow);
    expect(nodes[2].parentNode).toBeNull(); // "c"
    expect(itemOrder(parent)).not.toContain("c");
  });

  test("clears all nodes when data is empty", () => {
    expect.assertions(3);
    const parent = document.createElement("div");
    reconcileKeyed("id", parent, [], ITEMS, createRow, updateRow);
    const nodes = [...parent.children];
    reconcileKeyed("id", parent, ITEMS, [], createRow, updateRow);
    expect(parent.childNodes).toHaveLength(0);
    expect(nodes[0].parentNode).toBeNull();
    expect(nodes[3].parentNode).toBeNull();
  });

  test("reorders with the fewest moves when the fast paths cannot match", () => {
    expect.assertions(4);
    const parent = document.createElement("div");
    reconcileKeyed("id", parent, [], SHUFFLE_FROM, createRow, updateRow);
    const nodes = new Set(parent.children);
    using insertBeforeSpy = spyOn(parent, "insertBefore");
    reconcileKeyed("id", parent, SHUFFLE_FROM, SHUFFLE_TO, createRow, updateRow);
    expect(itemOrder(parent)).toEqual(SHUFFLE_TO_IDS);
    expect(parent.textContent).toBe("CABFDE");
    expect([...parent.children].every((node) => nodes.has(node))).toBeTrue();
    expect(insertBeforeSpy).toHaveBeenCalledTimes(2);
  });

  test("removes trailing nodes when data shrinks", () => {
    expect.assertions(3);
    const parent = document.createElement("div");
    reconcileKeyed("id", parent, [], ITEMS, createRow, updateRow);
    const nodes = [...parent.children];
    reconcileKeyed("id", parent, ITEMS, ITEMS.slice(0, 2), createRow, updateRow);
    expect(itemOrder(parent)).toEqual(["a", "b"]);
    expect(nodes[2].parentNode).toBeNull();
    expect(nodes[3].parentNode).toBeNull();
  });

  test("removes the leading node when data shrinks from the front", () => {
    expect.assertions(3);
    const parent = document.createElement("div");
    const first = ITEMS.slice(0, 2);
    reconcileKeyed("id", parent, [], first, createRow, updateRow);
    const nodes = [...parent.children];
    reconcileKeyed("id", parent, first, ITEMS.slice(1, 2), createRow, updateRow);
    expect(itemOrder(parent)).toEqual(["b"]);
    expect(nodes[0].parentNode).toBeNull();
    expect(parent.firstElementChild).toBe(nodes[1]);
  });

  test("reuses the trailing nodes when only the first item changes", () => {
    expect.assertions(4);
    const parent = document.createElement("div");
    const first = ITEMS.slice(0, 3);
    reconcileKeyed("id", parent, [], first, createRow, updateRow);
    const nodes = [...parent.children];
    const next = [{ id: "x", label: "X" }, ...first.slice(1)];
    reconcileKeyed("id", parent, first, next, createRow, updateRow);
    expect(itemOrder(parent)).toEqual(["x", "b", "c"]);
    const [, secondNode, thirdNode] = [...parent.children];
    expect(secondNode).toBe(nodes[1]);
    expect(thirdNode).toBe(nodes[2]);
    expect(nodes[0].parentNode).toBeNull();
  });

  test("appends nodes when data grows", () => {
    expect.assertions(3);
    const parent = document.createElement("div");
    reconcileKeyed("id", parent, [], ITEMS.slice(0, 2), createRow, updateRow);
    const nodes = [...parent.children];
    reconcileKeyed("id", parent, ITEMS.slice(0, 2), ITEMS, createRow, updateRow);
    expect(itemOrder(parent)).toEqual(["a", "b", "c", "d"]);
    expect(parent.firstElementChild).toBe(nodes[0]);
    expect(parent.textContent).toBe("ABCD");
  });

  test("adds trailing nodes before the after boundary", () => {
    expect.assertions(6);
    const [parent, before, after] = createBoundedParent();
    const first = ITEMS.slice(0, 2);
    reconcileKeyed("id", parent, [], first, createRow, updateRow, before, after);
    const [, firstRow, secondRow] = parent.children;
    reconcileKeyed("id", parent, first, ITEMS, createRow, updateRow, before, after);
    expect(parent.firstChild).toBe(before);
    expect(parent.lastChild).toBe(after);
    expect(itemOrder(parent).slice(1, -1) as readonly string[]).toEqual(IDS);
    expect(parent.children[1]).toBe(firstRow);
    expect(parent.children[2]).toBe(secondRow);
    expect(parent.textContent).toBe("ABCD");
  });

  test("replaces every node when no keys match", () => {
    expect.assertions(4);
    const parent = document.createElement("div");
    reconcileKeyed("id", parent, [], ITEMS.slice(0, 2), createRow, updateRow);
    const nodes = [...parent.children];
    reconcileKeyed("id", parent, ITEMS.slice(0, 2), REPLACEMENT_ITEMS, createRow, updateRow);
    expect(itemOrder(parent)).toEqual(["x", "y"]);
    expect(nodes[0].parentNode).toBeNull();
    expect(nodes[1].parentNode).toBeNull();
    expect(parent.textContent).toBe("XY");
  });

  test("replaces every node between boundary nodes when no keys match", () => {
    expect.assertions(4);
    const [parent, before, after] = createBoundedParent();
    const first = ITEMS.slice(0, 2);
    reconcileKeyed("id", parent, [], first, createRow, updateRow, before, after);
    const nodes = [...parent.children].slice(1, -1);
    reconcileKeyed("id", parent, first, REPLACEMENT_ITEMS, createRow, updateRow, before, after);
    expect(parent.firstChild).toBe(before);
    expect(parent.lastChild).toBe(after);
    expect(parent.textContent).toBe("XY");
    expect(nodes[0].parentNode).toBeNull();
  });

  test("creates nodes between boundary nodes", () => {
    expect.assertions(3);
    const [parent, before, after] = createBoundedParent();
    reconcileKeyed("id", parent, [], ITEMS, createRow, updateRow, before, after);
    expect(parent.firstChild).toBe(before);
    expect(parent.lastChild).toBe(after);
    expect(parent.textContent).toBe("ABCD");
  });

  test("reorders nodes between boundary nodes", () => {
    expect.assertions(3);
    const [parent, before, after] = createBoundedParent();
    reconcileKeyed("id", parent, [], ITEMS, createRow, updateRow, before, after);
    reconcileKeyed("id", parent, ITEMS, REORDERED_ITEMS, createRow, updateRow, before, after);
    expect(parent.firstChild).toBe(before);
    expect(parent.lastChild).toBe(after);
    expect(itemOrder(parent).slice(1, -1)).toEqual(["d", "b", "e", "a"]);
  });

  test("clears only nodes between boundary nodes", () => {
    expect.assertions(3);
    const [parent, before, after] = createBoundedParent();
    reconcileKeyed("id", parent, [], ITEMS, createRow, updateRow, before, after);
    reconcileKeyed("id", parent, ITEMS, [], createRow, updateRow, before, after);
    expect([...parent.children]).toEqual([before, after]);
    expect(before.parentNode).toBe(parent);
    expect(after.parentNode).toBe(parent);
  });
});

describe("non-keyed", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf(reconcileNonKeyed).not.toBeAny();
    expectTypeOf(reconcileNonKeyed).toBeFunction();
    expectTypeOf(reconcileNonKeyed).parameters.toEqualTypeOf<
      [
        parent: Element,
        items: readonly unknown[],
        next: readonly unknown[],
        create: (item: unknown) => Node,
        update?: ((row: Node, item: unknown) => void) | undefined,
        beforeNode?: Node | undefined,
        afterNode?: Node | null | undefined,
      ]
    >();
    expectTypeOf(reconcileNonKeyed).returns.not.toBeAny();
    expectTypeOf(reconcileNonKeyed).returns.toBeVoid();
    expectTypeOf(reconcileNonKeyed).returns.not.toBeUndefined();
    // Erased above; instantiated to pin item and node types flowing through together.
    expectTypeOf(reconcileNonKeyed<Item, HTMLSpanElement>).parameters.toEqualTypeOf<
      [
        parent: Element,
        items: readonly Item[],
        next: readonly Item[],
        create: (item: Item) => HTMLSpanElement,
        update?: ((row: HTMLSpanElement, item: Item) => void) | undefined,
        beforeNode?: Node | undefined,
        afterNode?: Node | null | undefined,
      ]
    >();
    expectTypeOf(reconcileNonKeyed<Item, HTMLSpanElement>).returns.toBeVoid();
    expectTypeOf(reconcileNonKeyed<Item, HTMLSpanElement>).returns.not.toBeUndefined();
    // Unannotated callbacks infer the item type from the items and the row type from create.
    expectTypeOf((parent: Element, items: readonly Item[]) => {
      reconcileNonKeyed(
        parent,
        items,
        items,
        (item) => {
          expectTypeOf(item).toEqualTypeOf<Item>();
          return document.createElement("span");
        },
        (row, item) => {
          expectTypeOf(row).toEqualTypeOf<HTMLSpanElement>();
          expectTypeOf(item).toEqualTypeOf<Item>();
        },
      );
    }).toBeFunction();
  });

  test("is a function", () => {
    expect.assertions(2);
    expect(reconcileNonKeyed).toBeFunction();
    expect(reconcileNonKeyed).not.toBeClass();
  });

  test("expects 7 parameters (3 optional)", () => {
    expect.assertions(1);
    expect(reconcileNonKeyed).toHaveParameters(4, 3);
  });

  test("returns undefined", () => {
    expect.assertions(1);
    const parent = document.createElement("div");
    const create = () => document.createElement("div");
    // oxlint-disable-next-line typescript/no-confusing-void-expression
    expect(reconcileNonKeyed(parent, [], [], create)).toBeUndefined();
  });

  test("creates nodes for initial data", () => {
    expect.assertions(2);
    const parent = document.createElement("div");
    reconcileNonKeyed(parent, [], IDS, createStringRow, updateStringRow);
    expect(itemOrder(parent)).toEqual(["a", "b", "c", "d"]);
    expect(parent.textContent).toBe("abcd");
  });

  test("reorders existing nodes", () => {
    expect.assertions(1);
    const parent = document.createElement("div");
    reconcileNonKeyed(parent, [], IDS, createStringRow, updateStringRow);
    reconcileNonKeyed(parent, IDS, REORDERED_IDS, createStringRow, updateStringRow);
    expect(itemOrder(parent)).toEqual(["d", "b", "e", "a"]);
  });

  test("preserves both input arrays when reordering", () => {
    expect.assertions(2);
    const parent = document.createElement("div");
    const items = ["b", "a", "c"] as const;
    const next = ["c", "b", "a"] as const;
    const originalItems = [...items] as const;
    const originalNext = [...next] as const;
    reconcileNonKeyed(parent, [], items, createStringRow, updateStringRow);
    reconcileNonKeyed(parent, items, next, createStringRow, updateStringRow);
    expect(items).toEqual(originalItems);
    expect(next).toEqual(originalNext);
  });

  test("reorders frozen input arrays", () => {
    expect.assertions(2);
    const parent = document.createElement("div");
    const items = Object.freeze(["b", "a", "c"]);
    const next = Object.freeze(["c", "b", "a"]);
    reconcileNonKeyed(parent, [], items, createStringRow, updateStringRow);
    reconcileNonKeyed(parent, items, next, createStringRow, updateStringRow);
    expect(itemOrder(parent)).toEqual(["c", "b", "a"]);
    expect(parent.textContent).toBe("cba");
  });

  test("reuses nodes for equal data", () => {
    expect.assertions(3);
    const parent = document.createElement("div");
    reconcileNonKeyed(parent, [], IDS, createStringRow, updateStringRow);
    const nodes = [...parent.children];
    reconcileNonKeyed(parent, IDS, REORDERED_IDS, createStringRow, updateStringRow);
    const [firstNode, secondNode, , fourthNode] = [...parent.children];
    expect(firstNode).toBe(nodes[3]);
    expect(secondNode).toBe(nodes[1]);
    expect(fourthNode).toBe(nodes[0]);
  });

  test("removes nodes for data absent from new data", () => {
    expect.assertions(2);
    const parent = document.createElement("div");
    reconcileNonKeyed(parent, [], IDS, createStringRow, updateStringRow);
    const nodes = [...parent.children];
    reconcileNonKeyed(parent, IDS, REORDERED_IDS, createStringRow, updateStringRow);
    expect(nodes[2].parentNode).toBeNull(); // "c"
    expect(itemOrder(parent)).not.toContain("c");
  });

  test("removes surplus nodes when data shrinks", () => {
    expect.assertions(3);
    const parent = document.createElement("div");
    reconcileNonKeyed(parent, [], IDS, createStringRow, updateStringRow);
    const nodes = [...parent.children];
    reconcileNonKeyed(parent, IDS, ["a", "b"], createStringRow, updateStringRow);
    expect(itemOrder(parent)).toEqual(["a", "b"]);
    const [firstNode, secondNode] = [...parent.children];
    expect(firstNode).toBe(nodes[0]);
    expect(secondNode).toBe(nodes[1]);
  });

  test("reorders with the fewest moves when the fast paths cannot match", () => {
    expect.assertions(3);
    const parent = document.createElement("div");
    reconcileNonKeyed(parent, [], SHUFFLE_FROM_IDS, createStringRow, updateStringRow);
    const nodes = new Set(parent.children);
    using insertBeforeSpy = spyOn(parent, "insertBefore");
    reconcileNonKeyed(parent, SHUFFLE_FROM_IDS, SHUFFLE_TO_IDS, createStringRow, updateStringRow);
    expect(itemOrder(parent)).toEqual(SHUFFLE_TO_IDS);
    expect([...parent.children].every((node) => nodes.has(node))).toBeTrue();
    expect(insertBeforeSpy).toHaveBeenCalledTimes(2);
  });

  test("reuses the trailing nodes when only the first item changes", () => {
    expect.assertions(4);
    const parent = document.createElement("div");
    const first = ["a", "b", "c"];
    reconcileNonKeyed(parent, [], first, createStringRow, updateStringRow);
    const nodes = [...parent.children];
    reconcileNonKeyed(parent, first, ["x", "b", "c"], createStringRow, updateStringRow);
    expect(itemOrder(parent)).toEqual(["x", "b", "c"]);
    const [, secondNode, thirdNode] = [...parent.children];
    expect(secondNode).toBe(nodes[1]);
    expect(thirdNode).toBe(nodes[2]);
    expect(nodes[0].parentNode).toBeNull();
  });

  test("appends nodes when data grows", () => {
    expect.assertions(2);
    const parent = document.createElement("div");
    reconcileNonKeyed(parent, [], ["a", "b"], createStringRow, updateStringRow);
    const nodes = [...parent.children];
    reconcileNonKeyed(parent, ["a", "b"], IDS, createStringRow, updateStringRow);
    expect(itemOrder(parent)).toEqual(["a", "b", "c", "d"]);
    expect(parent.firstElementChild).toBe(nodes[0]);
  });

  test("replaces every node when no data matches", () => {
    expect.assertions(3);
    const parent = document.createElement("div");
    reconcileNonKeyed(parent, [], ["a", "b"], createStringRow, updateStringRow);
    const nodes = [...parent.children];
    reconcileNonKeyed(parent, ["a", "b"], ["x", "y"], createStringRow, updateStringRow);
    expect(itemOrder(parent)).toEqual(["x", "y"]);
    expect(nodes[0].parentNode).toBeNull();
    expect(nodes[1].parentNode).toBeNull();
  });

  test("removes the leading node when data shrinks from the front", () => {
    expect.assertions(3);
    const parent = document.createElement("div");
    reconcileNonKeyed(parent, [], ["a", "b"], createStringRow, updateStringRow);
    const nodes = [...parent.children];
    reconcileNonKeyed(parent, ["a", "b"], ["b"], createStringRow, updateStringRow);
    expect(itemOrder(parent)).toEqual(["b"]);
    expect(nodes[0].parentNode).toBeNull();
    expect(parent.firstElementChild).toBe(nodes[1]);
  });

  test("appends nodes between boundary nodes when data grows", () => {
    expect.assertions(3);
    const [parent, before, after] = createBoundedParent();
    reconcileNonKeyed(parent, [], ["a", "b"], createStringRow, undefined, before, after);
    reconcileNonKeyed(parent, ["a", "b"], IDS, createStringRow, updateStringRow, before, after);
    expect(parent.firstChild).toBe(before);
    expect(parent.lastChild).toBe(after);
    expect(parent.textContent).toBe("abcd");
  });

  test("replaces every node between boundary nodes when no data matches", () => {
    expect.assertions(4);
    const [parent, before, after] = createBoundedParent();
    reconcileNonKeyed(parent, [], ["a", "b"], createStringRow, undefined, before, after);
    const nodes = [...parent.children].slice(1, -1);
    reconcileNonKeyed(
      parent,
      ["a", "b"],
      ["x", "y"],
      createStringRow,
      updateStringRow,
      before,
      after,
    );
    expect(parent.firstChild).toBe(before);
    expect(parent.lastChild).toBe(after);
    expect(parent.textContent).toBe("xy");
    expect(nodes[0].parentNode).toBeNull();
  });

  test("creates nodes between boundary nodes", () => {
    expect.assertions(3);
    const [parent, before, after] = createBoundedParent();
    reconcileNonKeyed(parent, [], IDS, createStringRow, undefined, before, after);
    expect(parent.firstChild).toBe(before);
    expect(parent.lastChild).toBe(after);
    expect(parent.textContent).toBe("abcd");
  });

  test("clears all nodes when data is empty", () => {
    expect.assertions(3);
    const parent = document.createElement("div");
    reconcileNonKeyed(parent, [], IDS, createStringRow, updateStringRow);
    const nodes = [...parent.children];
    reconcileNonKeyed(parent, IDS, [], createStringRow, updateStringRow);
    expect(parent.childNodes).toHaveLength(0);
    expect(nodes[0].parentNode).toBeNull();
    expect(nodes[3].parentNode).toBeNull();
  });

  test("reorders nodes between boundary nodes", () => {
    expect.assertions(3);
    const [parent, before, after] = createBoundedParent();
    reconcileNonKeyed(parent, [], IDS, createStringRow, undefined, before, after);
    reconcileNonKeyed(parent, IDS, REORDERED_IDS, createStringRow, updateStringRow, before, after);
    expect(parent.firstChild).toBe(before);
    expect(parent.lastChild).toBe(after);
    expect(itemOrder(parent).slice(1, -1)).toEqual(["d", "b", "e", "a"]);
  });

  test("clears only nodes between boundary nodes", () => {
    expect.assertions(3);
    const [parent, before, after] = createBoundedParent();
    reconcileNonKeyed(parent, [], IDS, createStringRow, undefined, before, after);
    reconcileNonKeyed(parent, IDS, [], createStringRow, undefined, before, after);
    expect([...parent.children]).toEqual([before, after]);
    expect(before.parentNode).toBe(parent);
    expect(after.parentNode).toBe(parent);
  });
});

describe("reuse-nodes", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf(reconcileReuseNodes).not.toBeAny();
    expectTypeOf(reconcileReuseNodes).toBeFunction();
    expectTypeOf(reconcileReuseNodes).parameters.toEqualTypeOf<
      [
        parent: Element,
        items: readonly unknown[],
        next: readonly unknown[],
        create: (item: unknown) => Node,
        update?: ((row: Node, item: unknown) => void) | undefined,
        beforeNode?: Node | undefined,
        afterNode?: Node | null | undefined,
      ]
    >();
    expectTypeOf(reconcileReuseNodes).returns.not.toBeAny();
    expectTypeOf(reconcileReuseNodes).returns.toBeVoid();
    expectTypeOf(reconcileReuseNodes).returns.not.toBeUndefined();
    // Erased above; instantiated to pin item and node types flowing through together.
    expectTypeOf(reconcileReuseNodes<Item, HTMLSpanElement>).parameters.toEqualTypeOf<
      [
        parent: Element,
        items: readonly Item[],
        next: readonly Item[],
        create: (item: Item) => HTMLSpanElement,
        update?: ((row: HTMLSpanElement, item: Item) => void) | undefined,
        beforeNode?: Node | undefined,
        afterNode?: Node | null | undefined,
      ]
    >();
    expectTypeOf(reconcileReuseNodes<Item, HTMLSpanElement>).returns.toBeVoid();
    expectTypeOf(reconcileReuseNodes<Item, HTMLSpanElement>).returns.not.toBeUndefined();
    // Unannotated callbacks infer the item type from the items and the row type from create.
    expectTypeOf((parent: Element, items: readonly Item[]) => {
      reconcileReuseNodes(
        parent,
        items,
        items,
        (item) => {
          expectTypeOf(item).toEqualTypeOf<Item>();
          return document.createElement("span");
        },
        (row, item) => {
          expectTypeOf(row).toEqualTypeOf<HTMLSpanElement>();
          expectTypeOf(item).toEqualTypeOf<Item>();
        },
      );
    }).toBeFunction();
  });

  test("is a function", () => {
    expect.assertions(2);
    expect(reconcileReuseNodes).toBeFunction();
    expect(reconcileReuseNodes).not.toBeClass();
  });

  test("expects 7 parameters (3 optional)", () => {
    expect.assertions(1);
    expect(reconcileReuseNodes).toHaveParameters(4, 3);
  });

  test("returns undefined", () => {
    expect.assertions(1);
    const parent = document.createElement("div");
    const create = () => document.createElement("div");
    // oxlint-disable-next-line typescript/no-confusing-void-expression
    expect(reconcileReuseNodes(parent, [], [], create)).toBeUndefined();
  });

  test("creates nodes for initial data", () => {
    expect.assertions(2);
    const parent = document.createElement("div");
    reconcileReuseNodes(parent, [], ITEMS, createRow, updateRow);
    expect(itemOrder(parent)).toEqual(["a", "b", "c", "d"]);
    expect(parent.textContent).toBe("ABCD");
  });

  test("updates existing nodes in place by position", () => {
    expect.assertions(3);
    const parent = document.createElement("div");
    reconcileReuseNodes(parent, [], ITEMS, createRow, updateRow);
    const nodes = [...parent.children];
    reconcileReuseNodes(parent, ITEMS, REPLACEMENT_ITEMS, createRow, updateRow);
    expect(itemOrder(parent)).toEqual(["x", "y"]);
    const [firstNode, secondNode] = [...parent.children];
    expect(firstNode).toBe(nodes[0]);
    expect(secondNode).toBe(nodes[1]);
  });

  test("preserves both input arrays when shrinking", () => {
    expect.assertions(2);
    const parent = document.createElement("div");
    const items = [
      { id: "c", label: "C" },
      { id: "a", label: "A" },
      { id: "b", label: "B" },
    ] as const;
    const next = [
      { id: "b", label: "B" },
      { id: "a", label: "A" },
    ] as const;
    const originalItems = [...items] as const;
    const originalNext = [...next] as const;
    reconcileReuseNodes(parent, [], items, createRow, updateRow);
    reconcileReuseNodes(parent, items, next, createRow, updateRow);
    expect(items).toEqual(originalItems);
    expect(next).toEqual(originalNext);
  });

  test("shrinks frozen arrays of frozen items", () => {
    expect.assertions(2);
    const parent = document.createElement("div");
    const items = Object.freeze([
      Object.freeze({ id: "c", label: "C" }),
      Object.freeze({ id: "a", label: "A" }),
      Object.freeze({ id: "b", label: "B" }),
    ]);
    const next = Object.freeze([
      Object.freeze({ id: "b", label: "Bee" }),
      Object.freeze({ id: "a", label: "Aye" }),
    ]);
    reconcileReuseNodes(parent, [], items, createRow, updateRow);
    reconcileReuseNodes(parent, items, next, createRow, updateRow);
    expect(itemOrder(parent)).toEqual(["b", "a"]);
    expect(parent.textContent).toBe("BeeAye");
  });

  test("removes surplus nodes", () => {
    expect.assertions(3);
    const parent = document.createElement("div");
    reconcileReuseNodes(parent, [], ITEMS, createRow, updateRow);
    const nodes = [...parent.children];
    reconcileReuseNodes(parent, ITEMS, REPLACEMENT_ITEMS, createRow, updateRow);
    expect(parent.children).toHaveLength(2);
    expect(nodes[2].parentNode).toBeNull();
    expect(nodes[3].parentNode).toBeNull();
  });

  test("appends nodes for added data", () => {
    expect.assertions(4);
    const parent = document.createElement("div");
    reconcileReuseNodes(parent, [], REPLACEMENT_ITEMS, createRow, updateRow);
    const nodes = [...parent.children];
    const expanded = [...REPLACEMENT_ITEMS, { id: "z", label: "Z" }];
    reconcileReuseNodes(parent, REPLACEMENT_ITEMS, expanded, createRow, updateRow);
    expect(itemOrder(parent)).toEqual(["x", "y", "z"]);
    const [firstNode, secondNode, thirdNode] = [...parent.children];
    expect(firstNode).toBe(nodes[0]);
    expect(secondNode).toBe(nodes[1]);
    expect(thirdNode.textContent).toBe("Z");
  });

  test("creates nodes between boundary nodes", () => {
    expect.assertions(3);
    const [parent, before, after] = createBoundedParent();
    reconcileReuseNodes(parent, [], ITEMS, createRow, updateRow, before, after);
    expect(parent.firstChild).toBe(before);
    expect(parent.lastChild).toBe(after);
    expect(parent.textContent).toBe("ABCD");
  });

  test("clears all nodes when data is empty", () => {
    expect.assertions(3);
    const parent = document.createElement("div");
    reconcileReuseNodes(parent, [], ITEMS, createRow, updateRow);
    const nodes = [...parent.children];
    reconcileReuseNodes(parent, ITEMS, [], createRow, updateRow);
    expect(parent.childNodes).toHaveLength(0);
    expect(nodes[0].parentNode).toBeNull();
    expect(nodes[3].parentNode).toBeNull();
  });

  test("removes surplus nodes before the after boundary", () => {
    expect.assertions(3);
    const [parent, before, after] = createBoundedParent();
    reconcileReuseNodes(parent, [], ITEMS, createRow, updateRow, before, after);
    reconcileReuseNodes(parent, ITEMS, REPLACEMENT_ITEMS, createRow, updateRow, before, after);
    expect(parent.firstChild).toBe(before);
    expect(parent.lastChild).toBe(after);
    expect(itemOrder(parent).slice(1, -1)).toEqual(["x", "y"]);
  });

  test("updates nodes between boundary nodes in place", () => {
    expect.assertions(3);
    const [parent, before, after] = createBoundedParent();
    reconcileReuseNodes(parent, [], REPLACEMENT_ITEMS, createRow, updateRow, before, after);
    const [, firstRow, secondRow] = parent.children;
    const next = ITEMS.slice(0, 2);
    reconcileReuseNodes(parent, REPLACEMENT_ITEMS, next, createRow, updateRow, before, after);
    // Boundary nodes carry no data-id, so they read as "".
    expect(itemOrder(parent)).toEqual(["", "a", "b", ""]);
    expect(parent.children[1]).toBe(firstRow);
    expect(parent.children[2]).toBe(secondRow);
  });

  test("clears only nodes between boundary nodes", () => {
    expect.assertions(3);
    const [parent, before, after] = createBoundedParent();
    reconcileReuseNodes(parent, [], ITEMS, createRow, updateRow, before, after);
    reconcileReuseNodes(parent, ITEMS, [], createRow, updateRow, before, after);
    expect([...parent.children]).toEqual([before, after]);
    expect(before.parentNode).toBe(parent);
    expect(after.parentNode).toBe(parent);
  });
});

describe("reuse-lite", () => {
  test("types", () => {
    expect.assertions(0);
    expectTypeOf(reconcileReuseLite).not.toBeAny();
    expectTypeOf(reconcileReuseLite).toBeFunction();
    expectTypeOf(reconcileReuseLite).parameters.toEqualTypeOf<
      [
        parent: Element,
        next: readonly unknown[],
        create: (item: unknown) => Node,
        update?: ((row: Node, item: unknown) => void) | undefined,
      ]
    >();
    expectTypeOf(reconcileReuseLite).returns.not.toBeAny();
    expectTypeOf(reconcileReuseLite).returns.toBeVoid();
    expectTypeOf(reconcileReuseLite).returns.not.toBeUndefined();
    // Erased above; instantiated to pin item and node types flowing through together.
    expectTypeOf(reconcileReuseLite<Item, HTMLSpanElement>).parameters.toEqualTypeOf<
      [
        parent: Element,
        next: readonly Item[],
        create: (item: Item) => HTMLSpanElement,
        update?: ((row: HTMLSpanElement, item: Item) => void) | undefined,
      ]
    >();
    expectTypeOf(reconcileReuseLite<Item, HTMLSpanElement>).returns.toBeVoid();
    expectTypeOf(reconcileReuseLite<Item, HTMLSpanElement>).returns.not.toBeUndefined();
    // Unannotated callbacks infer the item type from the items and the row type from create.
    expectTypeOf((parent: Element, items: readonly Item[]) => {
      reconcileReuseLite(
        parent,
        items,
        (item) => {
          expectTypeOf(item).toEqualTypeOf<Item>();
          return document.createElement("span");
        },
        (row, item) => {
          expectTypeOf(row).toEqualTypeOf<HTMLSpanElement>();
          expectTypeOf(item).toEqualTypeOf<Item>();
        },
      );
    }).toBeFunction();
  });

  test("is a function", () => {
    expect.assertions(2);
    expect(reconcileReuseLite).toBeFunction();
    expect(reconcileReuseLite).not.toBeClass();
  });

  test("expects 4 parameters (1 optional)", () => {
    expect.assertions(1);
    expect(reconcileReuseLite).toHaveParameters(3, 1);
  });

  test("returns undefined", () => {
    expect.assertions(1);
    const parent = document.createElement("div");
    const create = () => document.createElement("div");
    // oxlint-disable-next-line typescript/no-confusing-void-expression
    expect(reconcileReuseLite(parent, [], create)).toBeUndefined();
  });

  test("creates nodes for initial data", () => {
    expect.assertions(2);
    const parent = document.createElement("div");
    reconcileReuseLite(parent, ITEMS, createRow, updateRow);
    expect(itemOrder(parent)).toEqual(["a", "b", "c", "d"]);
    expect(parent.textContent).toBe("ABCD");
  });

  test("updates existing nodes in place by position", () => {
    expect.assertions(3);
    const parent = document.createElement("div");
    reconcileReuseLite(parent, ITEMS, createRow, updateRow);
    const nodes = [...parent.children];
    reconcileReuseLite(parent, REPLACEMENT_ITEMS, createRow, updateRow);
    expect(itemOrder(parent)).toEqual(["x", "y"]);
    const [firstNode, secondNode] = [...parent.children];
    expect(firstNode).toBe(nodes[0]);
    expect(secondNode).toBe(nodes[1]);
  });

  test("updates same-length data without moving any nodes", () => {
    expect.assertions(2);
    const parent = document.createElement("div");
    reconcileReuseLite(parent, ITEMS, createRow, updateRow);
    const nodes = [...parent.children];
    const observer = new MutationObserver(() => {});
    observer.observe(parent, { childList: true });
    reconcileReuseLite(parent, REORDERED_ITEMS, createRow, updateRow);
    const records = observer.takeRecords();
    observer.disconnect();
    expect(records).toHaveLength(0);
    expect([...parent.children]).toEqual(nodes);
  });

  test("preserves input arrays when shrinking", () => {
    expect.assertions(2);
    const parent = document.createElement("div");
    const items = [
      { id: "c", label: "C" },
      { id: "a", label: "A" },
      { id: "b", label: "B" },
    ] as const;
    const next = [
      { id: "b", label: "B" },
      { id: "a", label: "A" },
    ] as const;
    const originalItems = [...items] as const;
    const originalNext = [...next] as const;
    reconcileReuseLite(parent, items, createRow, updateRow);
    reconcileReuseLite(parent, next, createRow, updateRow);
    expect(items).toEqual(originalItems);
    expect(next).toEqual(originalNext);
  });

  test("shrinks frozen arrays of frozen items", () => {
    expect.assertions(2);
    const parent = document.createElement("div");
    const items = Object.freeze([
      Object.freeze({ id: "c", label: "C" }),
      Object.freeze({ id: "a", label: "A" }),
      Object.freeze({ id: "b", label: "B" }),
    ]);
    const next = Object.freeze([
      Object.freeze({ id: "b", label: "Bee" }),
      Object.freeze({ id: "a", label: "Aye" }),
    ]);
    reconcileReuseLite(parent, items, createRow, updateRow);
    reconcileReuseLite(parent, next, createRow, updateRow);
    expect(itemOrder(parent)).toEqual(["b", "a"]);
    expect(parent.textContent).toBe("BeeAye");
  });

  test("removes surplus nodes", () => {
    expect.assertions(3);
    const parent = document.createElement("div");
    reconcileReuseLite(parent, ITEMS, createRow, updateRow);
    const nodes = [...parent.children];
    reconcileReuseLite(parent, REPLACEMENT_ITEMS, createRow, updateRow);
    expect(parent.children).toHaveLength(2);
    expect(nodes[2].parentNode).toBeNull();
    expect(nodes[3].parentNode).toBeNull();
  });

  test("appends nodes for added data", () => {
    expect.assertions(4);
    const parent = document.createElement("div");
    reconcileReuseLite(parent, REPLACEMENT_ITEMS, createRow, updateRow);
    const nodes = [...parent.children];
    const expanded = [...REPLACEMENT_ITEMS, { id: "z", label: "Z" }];
    reconcileReuseLite(parent, expanded, createRow, updateRow);
    expect(itemOrder(parent)).toEqual(["x", "y", "z"]);
    const [firstNode, secondNode, thirdNode] = [...parent.children];
    expect(firstNode).toBe(nodes[0]);
    expect(secondNode).toBe(nodes[1]);
    expect(thirdNode.textContent).toBe("Z");
  });

  test("clears all nodes when data is empty", () => {
    expect.assertions(3);
    const parent = document.createElement("div");
    reconcileReuseLite(parent, ITEMS, createRow, updateRow);
    const nodes = [...parent.children];
    reconcileReuseLite(parent, [], createRow, updateRow);
    expect(parent.childNodes).toHaveLength(0);
    expect(nodes[0].parentNode).toBeNull();
    expect(nodes[3].parentNode).toBeNull();
  });
});
