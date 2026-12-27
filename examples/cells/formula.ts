// This module parses the text in a cell into a formula function. Parsing records every referenced
// cell, and running the formula reads those cells so Stage1 can track its dependencies.

import { type Computed, get, type Signal } from "stage1";

export const COLUMNS = 26;
export const ROWS = 100;

/** A cell's value: a number, text, or "" when blank. */
export type Value = number | string;

// Formula failures use these errors so the grid can display their messages
export const CYCLE = new Error("#CYCLE!");
const DIV0 = new Error("#DIV/0!");
const OFF_GRID = new Error("#REF!");
const SYNTAX = new Error("#ERROR!");
const NOT_A_NUMBER = new Error("#VALUE!");
const FAILURES = new Set<unknown>([CYCLE, DIV0, OFF_GRID, SYNTAX, NOT_A_NUMBER]);

/** Whether `error`, thrown by a read, is a cell's failure (not a bug): its message is what it shows. */
export const fails = (error: unknown): error is Error => FAILURES.has(error);

export interface Formula {
  readonly text: string;
  /** The cells it names, for the cycle check. */
  readonly refs: readonly Cell[];
  readonly run: () => Value;
}

export interface Cell {
  readonly formula: Signal<Formula>;
  readonly value: Computed<Value>;
}

/** The address of `column` and `row`, from 0: `address(1, 2)` is "B3". */
export const address = (column: number, row: number): string =>
  String.fromCodePoint(65 + column) + (row + 1);

/** The column and row of `name` ("B3": [1, 2]), or undefined off the grid. */
export const locate = (name: string): [number, number] | undefined => {
  const column = name.codePointAt(0)! - 65;
  const row = Number(name.slice(1)) - 1;
  return /^[A-Z]\d+$/u.test(name) && row >= 0 && row < ROWS ? [column, row] : undefined;
};

export const BLANK: Formula = { text: "", refs: [], run: () => "" };
export const failing = (error: unknown) => (): never => {
  throw error;
};
const TOKENS = /\d+(?:\.\d+)?|\.\d+|[A-Z]+\d+|[A-Z]+|\S/gu;
const OPERATORS: Readonly<Record<string, (left: number, right: number) => number>> = {
  "+": (left, right) => left + right,
  "-": (left, right) => left - right,
  "*": (left, right) => left * right,
  "/": (left, right) => {
    if (right === 0) throw DIV0;
    return left / right;
  },
};

const toNumber = (cell: Cell): number => {
  const value = get(cell.value);
  if (typeof value === "number") return value;
  if (value === "") return 0;
  throw NOT_A_NUMBER;
};

/**
 * `text` as a formula, `cellAt` making the cells it names: a number, text, or `=` then arithmetic
 * over numbers, cells (A1), and sums of ranges (SUM(A1:B9)).
 */
export const parse = (text: string, cellAt: (name: string) => Cell): Formula => {
  if (text[0] !== "=") {
    const number = Number(text);
    let value: Value = text;
    if (text.trim() === "") value = "";
    else if (Number.isFinite(number)) value = number;
    return { text, refs: BLANK.refs, run: () => value };
  }
  const tokens = text.slice(1).toUpperCase().match(TOKENS) ?? [];
  const refs: Cell[] = [];
  let at = 0;
  const take = (expected: string): boolean => tokens[at] === expected && ++at > 0;
  const place = (): [number, number] => {
    const name = tokens[at++] ?? "";
    if (!/^[A-Z]+\d+$/u.test(name)) throw SYNTAX;
    return locate(name) ?? failing(OFF_GRID)();
  };
  // oxlint-disable-next-line prefer-const -- assigned below: it and `operand` call each other
  let expression: () => () => number;
  const operand = (): (() => number) => {
    if (take("-")) {
      const negated = operand();
      return () => -negated();
    }
    if (take("(")) {
      const inner = expression();
      if (!take(")")) throw SYNTAX;
      return inner;
    }
    if (/^\.?\d/u.test(tokens[at] ?? "")) {
      const number = Number(tokens[at++]);
      return () => number;
    }
    // A cell is the sum of a range of one
    const sum = take("SUM");
    if (sum && !take("(")) throw SYNTAX;
    const [left, top] = place();
    const [right, bottom] = sum && take(":") ? place() : [left, top];
    if (sum && !take(")")) throw SYNTAX;
    const cells: Cell[] = [];
    for (let column = Math.min(left, right); column <= Math.max(left, right); column++) {
      for (let row = Math.min(top, bottom); row <= Math.max(top, bottom); row++) {
        cells.push(cellAt(address(column, row)));
      }
    }
    refs.push(...cells);
    return () => {
      let total = 0;
      for (const cell of cells) total += toNumber(cell);
      return total;
    };
  };
  /** Operands joined by any of `operators`, left to right. */
  const chain = (tighter: () => () => number, operators: string) => (): (() => number) => {
    let run = tighter();
    while (at < tokens.length && operators.includes(tokens[at])) {
      const apply = OPERATORS[tokens[at++]];
      const left = run;
      const right = tighter();
      run = () => apply(left(), right());
    }
    return run;
  };
  expression = chain(chain(operand, "*/"), "+-");
  try {
    const run = expression();
    if (at !== tokens.length) throw SYNTAX;
    return { text, refs, run };
  } catch (error) {
    return { text, refs: BLANK.refs, run: failing(error) }; // it names nothing
  }
};
