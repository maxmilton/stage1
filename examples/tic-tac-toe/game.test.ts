// The rules and the history, without a DOM.
import { describe, expect, test } from "bun:test";
import {
  type Board,
  drawn,
  legal,
  type Mark,
  move,
  NEW_GAME,
  play,
  type Position,
  turn,
  winningLine,
} from "./game.ts";

/**
 * A board drawn as its three rows, top first, "." for an empty square: `boardOf("X..", ".O.",
 * "...")`.
 */
const boardOf = (...rows: string[]): Board =>
  Array.from(rows.join(""), (square) => (square === "." ? "" : (square as Mark)));

/** A position nobody has won. */
const open = (...rows: string[]): Position => ({ board: boardOf(...rows), line: undefined });

describe("turn", () => {
  test("X moves first", () => {
    expect.assertions(1);
    expect(turn(boardOf("...", "...", "..."))).toBe("X");
  });

  test("O moves after X", () => {
    expect.assertions(1);
    expect(turn(boardOf("...", ".X.", "..."))).toBe("O");
  });

  test("X moves after X and O", () => {
    expect.assertions(1);
    expect(turn(boardOf("O..", ".X.", "..."))).toBe("X");
  });
});

describe("winningLine", () => {
  test.each([
    [
      [0, 1, 2],
      ["XXX", "OO.", "..."],
    ],
    [
      [3, 4, 5],
      ["OO.", "XXX", "..."],
    ],
    [
      [6, 7, 8],
      ["OO.", "...", "XXX"],
    ],
    [
      [0, 3, 6],
      ["XO.", "XO.", "X.."],
    ],
    [
      [1, 4, 7],
      ["XO.", "XO.", ".OX"],
    ],
    [
      [2, 5, 8],
      ["O.X", "O.X", "..X"],
    ],
    [
      [0, 4, 8],
      ["XO.", "OX.", "..X"],
    ],
    [
      [2, 4, 6],
      ["XXO", ".O.", "OX."],
    ],
  ] as const)("%p filled by one player is the line", (line, rows) => {
    expect.assertions(1);
    expect(winningLine(boardOf(...rows))).toEqual(line);
  });

  test("three squares in a row with both marks are no line", () => {
    expect.assertions(1);
    expect(winningLine(boardOf("XOX", "...", "..."))).toBeUndefined();
  });

  test("an empty board has no line", () => {
    expect.assertions(1);
    expect(winningLine(boardOf("...", "...", "..."))).toBeUndefined();
  });
});

describe("drawn", () => {
  test("a full board without a line is a draw", () => {
    expect.assertions(1);
    expect(drawn(open("XOX", "XOO", "OXX"))).toBe(true);
  });

  test("a full board with a line is a win, not a draw", () => {
    expect.assertions(1);
    expect(drawn({ board: boardOf("XOX", "OXO", "OXX"), line: [0, 4, 8] })).toBe(false);
  });

  test("a board with an empty square is no draw yet", () => {
    expect.assertions(1);
    expect(drawn(open("XOX", "XOO", "OX."))).toBe(false);
  });
});

describe("legal", () => {
  test("an empty square may be marked", () => {
    expect.assertions(1);
    expect(legal(open("X..", "...", "..."), 1)).toBe(true);
  });

  test("a marked square may not be marked", () => {
    expect.assertions(1);
    expect(legal(open("X..", "...", "..."), 0)).toBe(false);
  });

  test("once a line is won, no square may be marked", () => {
    expect.assertions(1);
    expect(legal({ board: boardOf("XXX", "OO.", "..."), line: [0, 1, 2] }, 5)).toBe(false);
  });
});

describe("play", () => {
  test("marks the square for the player to move", () => {
    expect.assertions(1);
    expect(play(open("X..", "...", "..."), 4)?.board).toEqual(boardOf("X..", ".O.", "..."));
  });

  test("leaves the position it was given as it was", () => {
    expect.assertions(1);
    const before = open("X..", "...", "...");
    play(before, 4);
    expect(before.board).toEqual(boardOf("X..", "...", "..."));
  });

  test("a move that fills a line gives a position won on that line", () => {
    expect.assertions(1);
    expect(play(open("XX.", "OO.", "..."), 2)?.line).toEqual([0, 1, 2]);
  });

  test("a move that fills no line gives a position nobody has won", () => {
    expect.assertions(1);
    expect(play(open("XX.", "OO.", "..."), 6)?.line).toBeUndefined();
  });

  test("a move that is not legal gives no position", () => {
    expect.assertions(1);
    expect(play(open("X..", "...", "..."), 0)).toBeUndefined();
  });
});

describe("move", () => {
  test("adds the new position after the one shown, and shows it", () => {
    expect.assertions(2);
    const game = move(NEW_GAME, 4)!;
    expect(game.history.map((position) => position.board)).toEqual([
      boardOf("...", "...", "..."),
      boardOf("...", ".X.", "..."),
    ]);
    expect(game.step).toBe(1);
  });

  test("from an earlier position, replaces the positions after it", () => {
    expect.assertions(1);
    const played = move(move(move(NEW_GAME, 0)!, 4)!, 8)!;
    const game = move({ history: played.history, step: 1 }, 2)!;
    expect(game.history.map((position) => position.board)).toEqual([
      boardOf("...", "...", "..."),
      boardOf("X..", "...", "..."),
      boardOf("X.O", "...", "..."),
    ]);
  });

  test("a move that is not legal gives no game", () => {
    expect.assertions(1);
    expect(move(move(NEW_GAME, 4)!, 4)).toBeUndefined();
  });
});
