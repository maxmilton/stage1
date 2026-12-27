// The game view on stage1/ultralite. The compiled template's `@name` markers let `collect` find
// board, status and move-list nodes once. One signal holds the game history and selected position.
// Its subscription updates DOM nodes that differ from the selected position. The rules themselves
// use plain values in game.ts, which makes them independent of the page.
//
// Read next: game.ts (the rules).

import { compile } from "stage1/macro" with { type: "macro" };
import { clone, collect, h, set, signal, sub } from "stage1/ultralite";
import { drawn, type Game, legal, move, NEW_GAME, type Position, START, turn } from "./game.ts";

const meta = compile(`
  <div class=game>
    <div @board class=board role=group aria-label=Board></div>
    <div>
      <p role=status>@status</p>
      <h2>Moves</h2>
      <ol @moves start=0></ol>
    </div>
  </div>
`);
// aria-disabled, not disabled: a browser moves the focus off a button that becomes disabled
const squareView = h<HTMLButtonElement>("<button type=button aria-disabled=false></button>");
const moveView = h<HTMLLIElement>("<li><button type=button></button></li>");

/** The squares' names, row by row from the top left. */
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

/** What the status says of `position`. */
const verdict = (position: Position): string => {
  const { board, line } = position;
  if (line !== undefined) return `${board[line[0]]} wins`;
  return drawn(position) ? "Draw" : `${turn(board)} to play`;
};

/** The move that made position `step` of `history`, as its row names it. */
const moveName = (history: readonly Position[], step: number): string => {
  if (step === 0) return "Empty board";
  const { board } = history[step];
  const before = history[step - 1].board;
  const square = board.findIndex((mark, index) => mark !== before[index]);
  return `${board[square]}, ${PLACES[square].toLowerCase()}`;
};

/** Mounts a game of tic-tac-toe in `parent` and returns its unmount. */
export const TicTacToe = (parent: Element): (() => void) => {
  const root = parent.appendChild(h(meta.html));
  // A template ref marker such as `@board` becomes a node in this refs object.
  const refs = collect(root, meta.p);
  const board = refs[meta.ref.board];
  const status = refs[meta.ref.status];
  const moves = refs[meta.ref.moves];

  // Made showing the empty board. A button's value is its square, or its move's step
  const buttons = PLACES.map((place, square) => {
    const button = board.appendChild(clone(squareView));
    button.value = String(square);
    button.setAttribute("aria-label", place);
    return button;
  });

  // History and the selected position change together, so one signal represents the whole game.
  const game = signal<Game>(NEW_GAME);
  // Remember the rendered position so this subscription can update only squares that changed.
  let shown = START;
  let listed: readonly Position[] = [];
  let current: HTMLButtonElement | undefined;

  sub(game, ({ history, step }) => {
    const position = history[step];
    for (let square = 0; square < 9; square++) {
      const button = buttons[square];
      const mark = position.board[square];
      if (mark !== shown.board[square]) {
        button.textContent = mark;
        button.setAttribute("aria-label", mark ? `${PLACES[square]}, ${mark}` : PLACES[square]);
      }
      const open = legal(position, square);
      if (open !== legal(shown, square)) button.setAttribute("aria-disabled", String(!open));
    }
    if (position.line !== shown.line) {
      if (shown.line) for (const square of shown.line) buttons[square].classList.remove("won");
      if (position.line) for (const square of position.line) buttons[square].classList.add("won");
    }
    shown = position;
    // Rewriting the same text can make a screen reader repeat the announcement.
    const text = verdict(position);
    if (status.nodeValue !== text) status.nodeValue = text;

    // Jumping to an earlier turn keeps the history. Playing from there replaces later turns
    // with the new move. Only the end of the list changes, so we can edit the DOM directly.
    // In Safari a click on a square can leave focus on a history button we're about to remove.
    if (history !== listed) {
      const focused = document.activeElement;
      while (moves.childElementCount > step) moves.lastElementChild!.remove();
      const added = moves.appendChild(clone(moveView)).firstChild as HTMLButtonElement;
      added.value = String(step);
      added.textContent = moveName(history, step);
      if (focused !== null && !focused.isConnected) added.focus();
      listed = history;
    }
    const chosen = moves.children[step].firstChild as HTMLButtonElement;
    if (chosen !== current) {
      current?.removeAttribute("aria-current");
      (current = chosen).setAttribute("aria-current", "step");
    }
  });

  board.onclick = (event) => {
    const button = (event.target as Element).closest("button");
    // The rules refuse a marked square, and every square once a line is won
    const next = button && move(game.v, Number(button.value));
    if (next) set(game, next);
  };
  moves.onclick = (event) => {
    const button = (event.target as Element).closest("button");
    if (button) set(game, { history: game.v.history, step: Number(button.value) });
  };

  return () => {
    root.remove();
  };
};
