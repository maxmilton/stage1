// The twins' behaviour (life.suite.ts), and what this model recalculates: only the cells next to
// one that changed, once each computed has been read.
import { describe, expect, test } from "bun:test";
import { lifeSuite, mounted, type Read } from "../_shared/life.suite.ts";
import { Life } from "./life.ts";

const read: Read = (parent) =>
  Array.from(parent.querySelector(".board")!.children, (cell) =>
    cell.className === "on" ? "#" : ".",
  ).join("");

describe("signal per cell", () => {
  lifeSuite(Life, read);

  describe("cells recalculated", () => {
    test("none for a drawn cell: a computed waits to be read", () => {
      expect.assertions(1);
      using life = mounted(Life, read);
      life.draw([3, 4]);
      expect(life.stat("Cells recalculated")).toBe("0");
    });

    test("every cell at the first step, when each computed is first read", () => {
      expect.assertions(1);
      using life = mounted(Life, read);
      life.click("Step");
      expect(life.stat("Cells recalculated")).toBe(String(40 * 12));
    });

    test("then only the cells next to a change, or changed", () => {
      expect.assertions(1);
      using life = mounted(Life, read);
      life.draw([5, 5], [6, 5], [7, 5]);
      life.click("Step");
      life.click("Step");
      // The four cells the first step flipped, and the cells around them: rows 4 to 6 from column
      // 4 to 8, and columns 5 to 7 of rows 3 and 7
      expect(life.stat("Cells recalculated")).toBe(String(15 + 3 + 3));
    });
  });
});
