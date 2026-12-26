// The rules of tic-tac-toe, apart from any view: pure functions over immutable values, with no DOM
// and no signals. A position is a board and the line that won it, judged once, by the move that
// makes it. A game is every position so far and the one shown: going back is choosing a position,
// and a move from there drops the positions after it.

export type Mark = "X" | "O";
/** Each square's mark, "" while it is empty: nine, row by row from the top left. */
export type Board = readonly (Mark | "")[];
/** Three squares (indices into a board) in a row, a column, or a diagonal. */
export type Line = readonly [number, number, number];

export interface Position {
  readonly board: Board;
  /** The line one player filled, or undefined while nobody has. */
  readonly line: Line | undefined;
}

export interface Game {
  /** Every position so far, the empty board first: position i follows move i. */
  readonly history: readonly Position[];
  /** The position shown and played from, an index into `history`. */
  readonly step: number;
}

const LINES: readonly Line[] = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];

export const START: Position = { board: ["", "", "", "", "", "", "", "", ""], line: undefined };
export const NEW_GAME: Game = { history: [START], step: 0 };

/** Whose move it is: X moves first, then the players take turns. */
export const turn = (board: Board): Mark => {
  let marked = 0;
  for (const square of board) if (square !== "") marked++;
  return marked % 2 === 0 ? "X" : "O";
};

/** The line one player has filled on `board`, if any. */
export const winningLine = (board: Board): Line | undefined =>
  LINES.find(([first, second, third]) => {
    const mark = board[first];
    return mark !== "" && mark === board[second] && mark === board[third];
  });

/** Whether the game ended level: every square is marked and nobody filled a line. */
export const drawn = ({ board, line }: Position): boolean =>
  line === undefined && !board.includes("");

/** Whether the player to move may mark `square`: it is empty and nobody has won. */
export const legal = ({ board, line }: Position, square: number): boolean =>
  line === undefined && board[square] === "";

/** The position after the player to move marks `square`, or undefined if that is not legal. */
export const play = (position: Position, square: number): Position | undefined => {
  if (!legal(position, square)) return undefined;
  const board = position.board.with(square, turn(position.board));
  return { board, line: winningLine(board) };
};

/**
 * The game after the player to move marks `square` in the position shown, or undefined if that is
 * not legal. The new position replaces every position after the one it was played from.
 */
export const move = ({ history, step }: Game, square: number): Game | undefined => {
  const next = play(history[step], square);
  if (next === undefined) return undefined;
  return { history: history.toSpliced(step + 1, Infinity, next), step: step + 1 };
};
