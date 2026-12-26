import { describe, expect, test } from "bun:test";
import { computed, dispose, get, scope } from "stage1";
import { fails } from "./formula.ts";
import { Sheet } from "./sheet.ts";

/** A sheet holding `entries`, entered in order. */
const sheetOf = (entries: Record<string, string>): Sheet => {
  const sheet = new Sheet();
  for (const [name, text] of Object.entries(entries)) sheet.enter(name, text);
  return sheet;
};

/** What the cell at `name` shows: its value, or its failure's message. */
const shown = (sheet: Sheet, name: string): number | string => {
  try {
    return sheet.value(name);
  } catch (error) {
    if (!fails(error)) throw error;
    return error.message;
  }
};

/** The values computed while `names` are read after `edit`. */
const recalculated = (sheet: Sheet, names: readonly string[], edit: () => void): number => {
  for (const name of names) shown(sheet, name);
  const before = sheet.runs;
  edit();
  for (const name of names) shown(sheet, name);
  return sheet.runs - before;
};

describe("Sheet", () => {
  test.each([
    { entered: "42", reads: 42 },
    { entered: "-2.5", reads: -2.5 },
    { entered: "hello", reads: "hello" },
    { entered: "  ", reads: "" },
  ])("$entered entered reads as $reads", ({ entered, reads }) => {
    expect.assertions(1);
    expect(sheetOf({ A1: entered }).value("A1")).toBe(reads);
  });

  test("a cell never written reads blank", () => {
    expect.assertions(1);
    expect(new Sheet().value("C3")).toBe("");
  });

  test("reading a cell never written makes nothing", () => {
    expect.assertions(2);
    const sheet = new Sheet();
    sheet.value("C3");
    expect(sheet.has("C3")).toBe(false);
    expect(sheet.made.v).toBe(0);
  });

  test("a cell entered under another owner outlives it", () => {
    expect.assertions(1);
    const sheet = new Sheet();
    // As a handler run under a row's scope would enter it
    const owner = scope(() => {
      sheet.enter("B1", "=A1*2");
    });
    dispose(owner);
    sheet.enter("A1", "3");
    expect(sheet.value("B1")).toBe(6);
  });

  test("clearing a cell never written makes nothing", () => {
    expect.assertions(1);
    const sheet = new Sheet();
    sheet.enter("C3", "");
    expect(sheet.has("C3")).toBe(false);
  });

  test("a computed that reads the sheet makes nothing", () => {
    expect.assertions(2);
    const sheet = new Sheet();
    const read = computed(() => sheet.value("Q9"));
    expect(get(read)).toBe("");
    expect(sheet.has("Q9")).toBe(false);
  });

  test("a computed over the value of a cell never written follows it once written", () => {
    expect.assertions(1);
    const sheet = new Sheet();
    const read = computed(() => sheet.value("Q9"));
    get(read);
    sheet.enter("Q9", "=1+1");
    expect(get(read)).toBe(2);
  });

  test("a computed over the formula of a cell never written follows it once written", () => {
    expect.assertions(1);
    const sheet = new Sheet();
    const read = computed(() => sheet.formula("Q9"));
    get(read);
    sheet.enter("Q9", "=1+1");
    expect(get(read)).toBe("=1+1");
  });

  test.each([
    ["=1+2*3", 7],
    ["=(1+2)*3", 9],
    ["=10-4-3", 3],
    ["=12/3/2", 2],
    ["=-2*3", -6],
    ["= 1.5 + .5", 2],
  ])("%p is %p", (text, value) => {
    expect.assertions(1);
    expect(sheetOf({ A1: text }).value("A1")).toBe(value);
  });

  test("a formula reads the cells it names, lowercase too", () => {
    expect.assertions(1);
    expect(sheetOf({ A1: "2", B2: "5", C3: "=a1*B2" }).value("C3")).toBe(10);
  });

  test("a formula follows a cell it reads", () => {
    expect.assertions(1);
    const sheet = sheetOf({ A1: "2", B1: "=A1*3" });
    sheet.enter("A1", "5");
    expect(sheet.value("B1")).toBe(15);
  });

  test("a cell never written counts as 0, and a formula over it follows it once written", () => {
    expect.assertions(2);
    const sheet = sheetOf({ B1: "=A1+1" });
    expect(sheet.value("B1")).toBe(1);
    sheet.enter("A1", "4");
    expect(sheet.value("B1")).toBe(5);
  });

  test("SUM adds a block", () => {
    expect.assertions(1);
    const sheet = sheetOf({ A1: "1", A2: "2", B1: "3", B2: "4", C1: "=SUM(A1:B2)" });
    expect(sheet.value("C1")).toBe(10);
  });

  test("SUM adds a range given either way round, or of one cell", () => {
    expect.assertions(1);
    const sheet = sheetOf({ A1: "1", A2: "2", B1: "3", B2: "4", C2: "=SUM(B2:A1)+SUM(A1)" });
    expect(sheet.value("C2")).toBe(11);
  });

  test.each([
    ["text in arithmetic", "=A9+1", "#VALUE!"],
    ["division by zero", "=1/(2-2)", "#DIV/0!"],
    ["a formula that does not parse", "=1+", "#ERROR!"],
    ["a bare decimal point", "=.", "#ERROR!"],
    ["a decimal point without digits after an operator", "=1+.", "#ERROR!"],
    ["an unknown function", "=MAX(1)", "#ERROR!"],
    ["two numbers in a row", "=1 2", "#ERROR!"],
    ["a row below the grid", "=A101", "#REF!"],
    ["a column past Z", "=AA1", "#REF!"],
    ["a range leaving the grid", "=SUM(A99:A101)", "#REF!"],
  ])("%s fails with %p", (_, text, code) => {
    expect.assertions(1);
    expect(shown(sheetOf({ A9: "text", B1: text }), "B1")).toBe(code);
  });

  test("an error that only shares a failure's message is no cell's failure", () => {
    expect.assertions(1);
    expect(fails(new Error("#REF!"))).toBe(false);
  });

  test("a failed cell keeps its formula", () => {
    expect.assertions(1);
    expect(sheetOf({ A1: "=1/0" }).formula("A1")).toBe("=1/0");
  });

  test("a cell over a failed cell fails with its error", () => {
    expect.assertions(1);
    const sheet = sheetOf({ A1: "=1/0", B1: "=A1+1", C1: "=SUM(B1:B2)" });
    expect(shown(sheet, "C1")).toBe("#DIV/0!");
  });

  test("a cell over a failed cell recovers with it", () => {
    expect.assertions(1);
    const sheet = sheetOf({ A1: "=1/0", B1: "=A1+1", C1: "=SUM(B1:B2)" });
    shown(sheet, "C1");
    sheet.enter("A1", "1");
    expect(shown(sheet, "C1")).toBe(2);
  });

  describe("cycles", () => {
    test("a formula naming its own cell fails with #CYCLE!", () => {
      expect.assertions(1);
      expect(shown(sheetOf({ A1: "=A1+1" }), "A1")).toBe("#CYCLE!");
    });

    test("a range holding its own cell fails with #CYCLE!", () => {
      expect.assertions(1);
      expect(shown(sheetOf({ A3: "=SUM(A1:A5)" }), "A3")).toBe("#CYCLE!");
    });

    test("every cell on a loop fails with #CYCLE!", () => {
      expect.assertions(1);
      const sheet = sheetOf({ A1: "=C1", B1: "=A1", C1: "=B1" });
      expect(["A1", "B1", "C1"].map((name) => shown(sheet, name))).toEqual([
        "#CYCLE!",
        "#CYCLE!",
        "#CYCLE!",
      ]);
    });

    test("a cell over a loop fails with #CYCLE!", () => {
      expect.assertions(1);
      expect(shown(sheetOf({ A1: "=C1", B1: "=A1", D1: "=B1*2", C1: "=B1" }), "D1")).toBe(
        "#CYCLE!",
      );
    });

    test("a cell on a loop keeps its formula", () => {
      expect.assertions(1);
      expect(sheetOf({ A1: "=B1", B1: "=A1" }).formula("B1")).toBe("=A1");
    });

    test("editing the cell that closed a loop clears every cell on it", () => {
      expect.assertions(1);
      const sheet = sheetOf({ A1: "=B1", B1: "=A1" });
      shown(sheet, "A1");
      sheet.enter("B1", "4");
      expect([sheet.value("A1"), sheet.value("B1")]).toEqual([4, 4]);
    });

    test("editing another cell on a loop clears it too", () => {
      expect.assertions(1);
      const sheet = sheetOf({ A1: "=B1+1", B1: "=A1" });
      shown(sheet, "A1");
      sheet.enter("A1", "4");
      expect([sheet.value("A1"), sheet.value("B1")]).toEqual([4, 4]);
    });

    test("a cell on two loops stays failed while one remains", () => {
      expect.assertions(1);
      const sheet = sheetOf({ A1: "=B1+C1", B1: "=A1", C1: "=A1" });
      sheet.enter("B1", "1");
      expect(shown(sheet, "A1")).toBe("#CYCLE!");
    });
  });

  describe("recalculation", () => {
    test("an edit computes nothing until a value is read", () => {
      expect.assertions(1);
      const sheet = sheetOf({ A1: "1", B1: "=A1*2" });
      sheet.enter("A1", "2");
      expect(sheet.runs).toBe(0);
    });

    test("an edit recalculates the edited cell and the cells that depend on it, and no others", () => {
      expect.assertions(1);
      const sheet = sheetOf({ A1: "1", A2: "2", A3: "3", B1: "=A3*2", C1: "=B1+A1", D1: "=A1+A2" });
      expect(
        recalculated(sheet, ["A1", "A2", "A3", "B1", "C1", "D1"], () => {
          sheet.enter("A3", "7");
        }),
      ).toBe(3);
    });

    test("a cell whose value did not change stops the recalculation there", () => {
      expect.assertions(1);
      const sheet = sheetOf({ A1: "1", B1: "=A1*0", C1: "=B1+1" });
      expect(
        recalculated(sheet, ["C1"], () => {
          sheet.enter("A1", "2");
        }),
      ).toBe(2);
    });

    test("a SUM over hundreds of cells does not run again for an edit outside its range", () => {
      expect.assertions(2);
      const sheet = new Sheet();
      for (let row = 1; row <= 10; row++) {
        for (const column of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") sheet.enter(`${column}${row}`, "1");
      }
      sheet.enter("B20", "=SUM(A1:Z10)");
      expect(sheet.value("B20")).toBe(260);
      expect(
        recalculated(sheet, ["B20", "C30"], () => {
          sheet.enter("C30", "5");
        }),
      ).toBe(1);
    });

    test("editing a formula moves its dependencies to what it now reads", () => {
      expect.assertions(1);
      const sheet = sheetOf({ A1: "1", A2: "2", B1: "=A1" });
      shown(sheet, "B1");
      sheet.enter("B1", "=A2");
      expect(
        recalculated(sheet, ["A1", "B1"], () => {
          sheet.enter("A1", "9");
        }),
      ).toBe(1);
    });
  });
});
