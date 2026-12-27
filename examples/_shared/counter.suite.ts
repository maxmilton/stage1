// The behaviour every counter twin promises, whatever its tier: driven only through the DOM, and
// checked only after each action has settled (the tiers differ in how often and in which order
// they repaint, never in what the page ends up showing).

import { describe, expect, test } from "bun:test";

/** Mounts a counter in `parent` and returns its unmount. */
type Mount = (parent: Element) => () => void;

export const counterSuite = (mount: Mount): void => {
  /** A mounted counter that unmounts at the end of the block (`using`). */
  const mounted = () => {
    const parent = document.createElement("main");
    const unmount = mount(parent);
    const [count] = parent.getElementsByTagName("output");
    const [down, up, reset] = parent.getElementsByTagName("button");
    const [step] = parent.getElementsByTagName("select");
    const choose = (value: string): void => {
      step.value = value;
      step.dispatchEvent(new window.Event("change"));
    };
    /** Whether −1 takes a press, as its aria-disabled says. */
    const canGoDown = (): boolean => down.getAttribute("aria-disabled") === "false";
    return { parent, count, down, up, reset, choose, canGoDown, [Symbol.dispose]: unmount };
  };

  describe("counter", () => {
    test("starts at 0, where it cannot go down", () => {
      expect.assertions(2);
      using counter = mounted();
      expect(counter.count.textContent).toBe("0");
      expect(counter.canGoDown()).toBe(false);
    });

    test("−1 at 0 changes nothing", () => {
      expect.assertions(1);
      using counter = mounted();
      counter.down.click();
      expect(counter.count.textContent).toBe("0");
    });

    test("−1 counts down", () => {
      expect.assertions(1);
      using counter = mounted();
      counter.up.click();
      counter.up.click();
      counter.down.click();
      expect(counter.count.textContent).toBe("1");
    });

    test("+1 counts up and lets it go down again", () => {
      expect.assertions(2);
      using counter = mounted();
      counter.up.click();
      expect(counter.count.textContent).toBe("1");
      expect(counter.canGoDown()).toBe(true);
    });

    test("a step of 5 relabels both buttons", () => {
      expect.assertions(1);
      using counter = mounted();
      counter.choose("5");
      expect([counter.down.textContent, counter.up.textContent]).toStrictEqual(["−5", "+5"]);
    });

    test("counts by the step chosen", () => {
      expect.assertions(1);
      using counter = mounted();
      counter.choose("5");
      counter.up.click();
      counter.up.click();
      expect(counter.count.textContent).toBe("10");
    });

    test("cannot go down by more than the count", () => {
      expect.assertions(1);
      using counter = mounted();
      counter.up.click();
      counter.up.click();
      counter.choose("5");
      expect(counter.canGoDown()).toBe(false);
    });

    test("reset goes back to 0 with a step of 1", () => {
      expect.assertions(1);
      using counter = mounted();
      counter.choose("10");
      counter.up.click();
      counter.reset.click();
      expect([
        counter.count.textContent,
        counter.up.textContent,
        counter.canGoDown(),
      ]).toStrictEqual(["0", "+1", false]);
    });

    test("unmounting removes it", () => {
      expect.assertions(1);
      const counter = mounted();
      counter[Symbol.dispose]();
      expect(counter.parent.childElementCount).toBe(0);
    });
  });
};
