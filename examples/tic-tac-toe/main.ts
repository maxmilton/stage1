import { batch, computed, get, set, signal, sub } from "stage1";
import { type Board, winner } from "./game.ts";

const empty: Board = Array.from({ length: 9 }, () => null);
const history = signal([empty]);
const turn = signal(0);
const board = computed(() => get(history)[get(turn)]);
const status = computed(() => {
  const cells = get(board);
  const player = winner(cells);
  if (player) return `${player} wins`;
  if (cells.every(Boolean)) return "Draw";
  return `${get(turn) % 2 === 0 ? "X" : "O"} to move`;
});
const output = document.querySelector<HTMLOutputElement>("#status")!;
const grid = document.querySelector<HTMLDivElement>("#board")!;
const undo = document.querySelector<HTMLButtonElement>("#undo")!;
const redo = document.querySelector<HTMLButtonElement>("#redo")!;

const cells = empty.map((_, index) => {
  const button = document.createElement("button");
  button.type = "button";
  button.onclick = () => {
    const current = get(board);
    if (current[index] || winner(current)) return;
    const move = turn.v;
    const next = current.with(index, move % 2 === 0 ? "X" : "O");
    batch(() => {
      set(history, [...history.v.slice(0, move + 1), next]);
      set(turn, move + 1);
    });
  };
  grid.append(button);
  return button;
});
sub(board, (current) => {
  const finished = winner(current) !== null;
  for (const [index, cell] of cells.entries()) {
    cell.textContent = current[index] ?? "";
    cell.setAttribute("aria-label", `Square ${index + 1}: ${current[index] ?? "empty"}`);
    cell.disabled = finished || current[index] !== null;
  }
});
sub(status, (value) => {
  output.value = value;
});
sub(
  computed(() => get(turn) > 0),
  (enabled) => {
    undo.disabled = !enabled;
  },
);
sub(
  computed(() => get(turn) + 1 < get(history).length),
  (enabled) => {
    redo.disabled = !enabled;
  },
);
undo.onclick = () => {
  set(turn, turn.v - 1);
};
redo.onclick = () => {
  set(turn, turn.v + 1);
};
document.querySelector<HTMLButtonElement>("#reset")!.onclick = () => {
  batch(() => {
    set(history, [empty]);
    set(turn, 0);
  });
};
