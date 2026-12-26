// The bridge's promises: a component shows the source's latest value while mounted, and unmounting
// ends its subscription. `act` flushes Preact's renders and effects.
import { describe, expect, test } from "bun:test";
import { createElement, render } from "preact";
import { act } from "preact/test-utils";
import { computed, get, set, signal } from "stage1";
import { useSignal } from "./bridge.ts";

/** A component showing a computed that counts its runs, mounted. */
const mounted = async () => {
  const count = signal(1);
  let runs = 0;
  const doubled = computed(() => {
    runs++;
    return get(count) * 2;
  });
  const Doubled = () => createElement("output", null, useSignal(doubled));
  const parent = document.createElement("div");
  await act(() => {
    render(createElement(Doubled, null), parent);
  });
  return {
    count,
    parent,
    get runs() {
      return runs;
    },
    unmount: () =>
      act(() => {
        render(null, parent);
      }),
  };
};

describe("useSignal", () => {
  test("a write renders the new value", async () => {
    expect.assertions(1);
    const shown = await mounted();
    await act(() => {
      set(shown.count, 2);
    });
    expect(shown.parent.textContent).toBe("4");
    await shown.unmount();
  });

  test("unmounting ends the subscription: a write no longer runs the computed", async () => {
    expect.assertions(1);
    const shown = await mounted();
    await shown.unmount();
    const { runs } = shown;
    set(shown.count, 2);
    expect(shown.runs).toBe(runs);
  });
});
