import { describe, expect, test } from "bun:test";
import { batch, dispose, set, type Signal, signal } from "stage1";
import { Picker, type Item as PickerItem } from "./list-selection.ts";

describe("examples/list-selection/list-selection.ts: Picker", () => {
  /** Items with these ids, each labelled `#id`. */
  const picks = (...ids: number[]): PickerItem[] => ids.map((id) => ({ id, label: `#${id}` }));
  /** A Picker in a new ul over new signals; disposed at the end of the block (`using`). */
  const picker = (
    initial: readonly PickerItem[],
    id = 0,
  ): {
    ul: HTMLUListElement;
    items: Signal<readonly PickerItem[]>;
    selected: Signal<number>;
    on: () => string[];
  } & Disposable => {
    const ul = document.createElement("ul");
    const items = signal(initial);
    const selected = signal(id);
    const s = Picker(ul, items, selected);
    return {
      ul,
      items,
      selected,
      on: () => [...ul.children].filter((li) => li.className === "on").map((li) => li.textContent),
      [Symbol.dispose]: () => {
        dispose(s);
      },
    };
  };

  test("marks the selected id's row, and only it", () => {
    expect.assertions(1);
    using p = picker(picks(1, 2, 3), 2);
    expect(p.on()).toEqual(["#2"]);
  });

  test("moves the mark when the selection changes", () => {
    expect.assertions(1);
    using p = picker(picks(1, 2, 3), 2);
    set(p.selected, 3);
    expect(p.on()).toEqual(["#3"]);
  });

  test("marks nothing for an id no row has, and unmarks the row before", () => {
    expect.assertions(1);
    using p = picker(picks(1, 2, 3), 2);
    set(p.selected, 9);
    expect(p.on()).toEqual([]);
  });

  test("marks a row made later for the selected id", () => {
    expect.assertions(2);
    using p = picker(picks(1, 2), 9);
    expect(p.on()).toEqual([]);
    set(p.items, picks(1, 9, 2));
    expect(p.on()).toEqual(["#9"]);
  });

  test("keeps the mark on its row through a reorder and a new item with the same id", () => {
    expect.assertions(1);
    using p = picker(picks(1, 2, 3), 2);
    const [, row] = p.ul.children;
    set(p.items, [...picks(3), { id: 2, label: "two" }, ...picks(1)]);
    expect([p.on(), p.ul.children[1] === row]).toEqual([["two"], true]);
  });

  test("lets a removed selected row go and never touches it again", () => {
    expect.assertions(2);
    using p = picker(picks(1, 2, 3), 2);
    const [, removed] = p.ul.children;
    set(p.items, picks(1, 3));
    expect(p.on()).toEqual([]);
    set(p.selected, 3);
    // Out of the DOM, so never unmarked
    expect([p.on(), removed.className]).toEqual([["#3"], "on"]);
  });

  test("marks the row made again for the selected id after a clear", () => {
    expect.assertions(2);
    using p = picker(picks(1, 2), 2);
    set(p.items, []);
    expect(p.on()).toEqual([]);
    set(p.items, picks(2, 3));
    expect(p.on()).toEqual(["#2"]);
  });

  // Either sub may run first at the batch's end; each write order, over each kind of change
  test.each([
    ["the new id's row is new", picks(1, 2), picks(1, 2, 3), 3],
    ["the new id's row is kept", picks(1, 2, 3), picks(3, 2), 3],
    ["the old id's row goes and the new id's row is new", picks(1, 2), picks(1, 4), 4],
    ["the old id's row goes and the new id has no row", picks(1, 2), picks(1), 9],
  ])(
    "a batch that writes the items and the selection marks one right row: %s",
    (_name, from, to, id) => {
      expect.assertions(2);
      const expected = to.some((item) => item.id === id) ? [`#${id}`] : [];
      for (const itemsFirst of [true, false]) {
        using p = picker(from, 2);
        batch(() => {
          if (itemsFirst) set(p.items, to);
          set(p.selected, id);
          if (!itemsFirst) set(p.items, to);
        });
        expect(p.on()).toEqual(expected);
      }
    },
  );

  test("stops following the selection once disposed, and leaves the rows", () => {
    expect.assertions(1);
    const p = picker(picks(1, 2), 1);
    p[Symbol.dispose]();
    set(p.selected, 2);
    set(p.items, picks(3));
    expect([p.on(), p.ul.textContent]).toEqual([["#1"], "#1#2"]);
  });
});
