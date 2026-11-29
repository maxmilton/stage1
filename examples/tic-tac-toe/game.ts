export type Player = "X" | "O";
export type Board = readonly (Player | null)[];

const lines = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
] as const;

export function winner(board: Board): Player | null {
  for (const [first, second, third] of lines) {
    const player = board[first];
    if (player && player === board[second] && player === board[third]) return player;
  }
  return null;
}
