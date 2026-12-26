// What the players see, driven through the DOM.
import { describe, expect, test } from "bun:test";
import { TicTacToe } from "./tic-tac-toe.ts";

const PLACES = [
  "Top left",
  "Top middle",
  "Top right",
  "Middle left",
  "Center",
  "Middle right",
  "Bottom left",
  "Bottom middle",
  "Bottom right",
];

/** A game in the document (focus needs it), unmounted at the end of the block (`using`). */
const mounted = () => {
  const parent = document.body.appendChild(document.createElement("main"));
  const unmount = TicTacToe(parent);
  const board = parent.querySelector('[role="group"]')!;
  const squares = [...board.getElementsByTagName("button")];
  const square = (place: string): HTMLButtonElement => {
    const index = PLACES.indexOf(place);
    if (index === -1) throw new Error(`no square ${place}`);
    return squares[index];
  };
  const moveButton = (name: string): HTMLButtonElement => {
    const found = Array.prototype.find.call(
      parent.querySelectorAll("ol button"),
      (button: Element) => button.textContent === name,
    ) as HTMLButtonElement | undefined;
    if (!found) throw new Error(`no move ${name}`);
    return found;
  };
  return {
    parent,
    square,
    moveButton,
    /** Clicks the squares at `places`, in turn. */
    play: (...places: string[]): void => {
      for (const place of places) square(place).click();
    },
    /** Clicks the move named `name`. */
    choose: (name: string): void => {
      moveButton(name).click();
    },
    /** The marks shown, row by row, "." for an empty square. */
    marks: (): string[] =>
      [0, 3, 6].map((start) =>
        squares
          .slice(start, start + 3)
          .map((each) => each.textContent || ".")
          .join(""),
      ),
    /** Each square's name, row by row. */
    names: (): (string | null)[] => squares.map((each) => each.getAttribute("aria-label")),
    /** Which squares take a move, as their aria-disabled says. */
    open: (): boolean[] => squares.map((each) => each.getAttribute("aria-disabled") === "false"),
    /** The places of the squares shown as the winning line. */
    won: (): string[] =>
      squares.flatMap((each, i) => (each.classList.contains("won") ? [PLACES[i]] : [])),
    status: () => parent.querySelector('[role="status"]')?.textContent,
    moves: (): string[] =>
      Array.from(parent.querySelectorAll("ol button"), (button) => button.textContent),
    /** The moves marked current. */
    current: (): string[] =>
      Array.from(parent.querySelectorAll("[aria-current]"), (button) => button.textContent),
    /** The places of the squares whose DOM `action` changes. */
    repainted: (action: () => void): string[] => {
      const observer = new window.MutationObserver(() => {});
      observer.observe(board, {
        attributes: true,
        characterData: true,
        childList: true,
        subtree: true,
      });
      action();
      const records = observer.takeRecords();
      observer.disconnect();
      const changed = new Set(
        records.map((record) => squares.indexOf(record.target as HTMLButtonElement)),
      );
      return PLACES.filter((_, i) => changed.has(i));
    },
    /** What has the focus: its name, or its text. */
    focused: () =>
      document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent,
    [Symbol.dispose]: () => {
      unmount();
      parent.remove();
    },
  };
};

// X fills the top row on its third move
const X_WINS = ["Top left", "Center", "Top middle", "Bottom left", "Top right"];
// Nine moves, no line
const DRAW = [
  "Top left",
  "Top middle",
  "Top right",
  "Center",
  "Middle left",
  "Middle right",
  "Bottom middle",
  "Bottom left",
  "Bottom right",
];

describe("TicTacToe", () => {
  test("starts with nine empty squares, each named by its place", () => {
    expect.assertions(1);
    using game = mounted();
    expect(game.names()).toStrictEqual(PLACES);
  });

  test("starts with X to play", () => {
    expect.assertions(1);
    using game = mounted();
    expect(game.status()).toBe("X to play");
  });

  test("a square played says its mark in its name", () => {
    expect.assertions(1);
    using game = mounted();
    game.play("Top left");
    expect(game.square("Top left").getAttribute("aria-label")).toBe("Top left, X");
  });

  test("after X, O is to play", () => {
    expect.assertions(1);
    using game = mounted();
    game.play("Center");
    expect(game.status()).toBe("O to play");
  });

  test("the players take turns", () => {
    expect.assertions(1);
    using game = mounted();
    game.play("Center", "Top left", "Bottom right");
    expect(game.marks()).toStrictEqual(["O..", ".X.", "..X"]);
  });

  test("a marked square takes no move", () => {
    expect.assertions(1);
    using game = mounted();
    game.play("Center", "Center");
    expect(game.status()).toBe("O to play");
  });

  test("a marked square is aria-disabled, the empty ones are not", () => {
    expect.assertions(1);
    using game = mounted();
    game.play("Center");
    expect(game.open()).toStrictEqual([true, true, true, true, false, true, true, true, true]);
  });

  test("three in a row wins", () => {
    expect.assertions(1);
    using game = mounted();
    game.play(...X_WINS);
    expect(game.status()).toBe("X wins");
  });

  test("a win shows its line", () => {
    expect.assertions(1);
    using game = mounted();
    game.play(...X_WINS);
    expect(game.won()).toStrictEqual(["Top left", "Top middle", "Top right"]);
  });

  test("after a win, no square takes a move", () => {
    expect.assertions(1);
    using game = mounted();
    game.play(...X_WINS);
    expect(game.open()).toStrictEqual(PLACES.map(() => false));
  });

  test("a full board without a line is a draw", () => {
    expect.assertions(1);
    using game = mounted();
    game.play(...DRAW);
    expect(game.status()).toBe("Draw");
  });

  test("the moves list the empty board, then each move", () => {
    expect.assertions(1);
    using game = mounted();
    game.play("Top left", "Center");
    expect(game.moves()).toStrictEqual(["Empty board", "X, top left", "O, center"]);
  });

  test("the last move is the current one", () => {
    expect.assertions(1);
    using game = mounted();
    game.play("Top left", "Center");
    expect(game.current()).toStrictEqual(["O, center"]);
  });

  test("choosing an earlier move shows its position", () => {
    expect.assertions(1);
    using game = mounted();
    game.play("Top left", "Center", "Bottom right");
    game.choose("X, top left");
    expect(game.marks()).toStrictEqual(["X..", "...", "..."]);
  });

  test("choosing the move shown again says nothing new", () => {
    expect.assertions(1);
    using game = mounted();
    game.play("Center");
    const observer = new window.MutationObserver(() => {});
    observer.observe(game.parent.querySelector('[role="status"]')!, {
      characterData: true,
      childList: true,
      subtree: true,
    });
    game.choose("X, center");
    const written = observer.takeRecords().length;
    observer.disconnect();
    expect(written).toBe(0);
  });

  test("going back clears the names of the squares it empties", () => {
    expect.assertions(1);
    using game = mounted();
    game.play("Center");
    game.choose("Empty board");
    expect(game.names()).toStrictEqual(PLACES);
  });

  test("choosing an earlier move says whose turn it is there", () => {
    expect.assertions(1);
    using game = mounted();
    game.play("Top left", "Center", "Bottom right");
    game.choose("O, center");
    expect(game.status()).toBe("X to play");
  });

  test("choosing an earlier move makes it the current one", () => {
    expect.assertions(1);
    using game = mounted();
    game.play("Top left", "Center", "Bottom right");
    game.choose("X, top left");
    expect(game.current()).toStrictEqual(["X, top left"]);
  });

  test("choosing an earlier move keeps the moves after it", () => {
    expect.assertions(1);
    using game = mounted();
    game.play("Top left", "Center");
    game.choose("Empty board");
    expect(game.moves()).toStrictEqual(["Empty board", "X, top left", "O, center"]);
  });

  test("a move from an earlier position replaces the moves after it", () => {
    expect.assertions(1);
    using game = mounted();
    game.play("Top left", "Center", "Bottom right");
    game.choose("X, top left");
    game.play("Top right");
    expect(game.moves()).toStrictEqual(["Empty board", "X, top left", "O, top right"]);
  });

  test("going back from a win opens the empty squares again", () => {
    expect.assertions(1);
    using game = mounted();
    game.play(...X_WINS);
    game.choose("O, bottom left");
    expect(game.open()).toStrictEqual([false, false, true, true, false, true, false, true, true]);
  });

  test("going back from a win stops showing its line", () => {
    expect.assertions(1);
    using game = mounted();
    game.play(...X_WINS);
    game.choose("O, bottom left");
    expect(game.won()).toStrictEqual([]);
  });

  test("a move repaints only its square", () => {
    expect.assertions(1);
    using game = mounted();
    game.play("Top left", "Center");
    expect(
      game.repainted(() => {
        game.play("Bottom right");
      }),
    ).toStrictEqual(["Bottom right"]);
  });

  test("going back repaints only the squares it changes", () => {
    expect.assertions(1);
    using game = mounted();
    game.play("Top left", "Center", "Bottom right", "Top right");
    expect(
      game.repainted(() => {
        game.choose("X, top left");
      }),
    ).toStrictEqual(["Top right", "Center", "Bottom right"]);
  });

  test("a move that removes the focused move hands the focus to the new move", () => {
    expect.assertions(1);
    using game = mounted();
    game.play("Top left", "Center", "Top right");
    game.choose("X, top left");
    // Tabbed to, not chosen: a click on a square leaves it there in Safari
    game.moveButton("X, top right").focus();
    game.play("Bottom left");
    expect(game.focused()).toBe("O, bottom left");
  });

  test("unmounting removes it", () => {
    expect.assertions(1);
    const game = mounted();
    game[Symbol.dispose]();
    expect(game.parent.childElementCount).toBe(0);
  });
});
