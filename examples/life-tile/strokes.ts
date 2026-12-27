// Drawing on the board with a pointer. A press makes its cell the opposite of what it was, and a
// drag paints that on every cell the pointer crosses, until the release.
//
//   strokes(canvas, held, find, (...cell) => world.has(...cell), (...cell) => world.flip(...cell));

import { type AnySignal, set } from "stage1";

/** A cell's column and row on the plane. */
export type Cell = readonly [column: number, row: number];

/**
 * Lets a pointer draw on `board`. `find` gives the cell at a point of the board, from 0 to 1
 * across and down. `has` says whether a cell is alive, and `flip` changes it. `held` is true while
 * a pointer is down.
 */
export const strokes = (
  board: HTMLElement,
  held: AnySignal<unknown, boolean>,
  find: (across: number, down: number) => Cell,
  has: (...cell: Cell) => boolean,
  flip: (...cell: Cell) => void,
): void => {
  let pointer: number | undefined;
  let stroke = false;
  // The board keeps the pointer (capture), so the cell is found from the board's box, not from the
  // event's target
  const at = (event: PointerEvent): Cell | undefined => {
    const box = board.getBoundingClientRect();
    const across = (event.clientX - box.left) / box.width;
    const down = (event.clientY - box.top) / box.height;
    return across < 0 || down < 0 || across >= 1 || down >= 1 ? undefined : find(across, down);
  };
  const paint = (cell: Cell | undefined): void => {
    if (cell && has(...cell) !== stroke) flip(...cell);
  };
  const release = (event: PointerEvent): void => {
    if (event.pointerId === pointer) {
      pointer = undefined;
      set(held, false);
    }
  };
  board.onpointerdown = (event) => {
    const cell = at(event);
    // The main button, a touch, or a pen's tip
    if (event.button !== 0 || !cell) return;
    board.setPointerCapture(event.pointerId);
    pointer = event.pointerId;
    set(held, true);
    stroke = !has(...cell);
    paint(cell);
  };
  board.onpointermove = (event) => {
    if (event.pointerId !== pointer) return;
    // No button held: the release went elsewhere (another window)
    if (event.buttons === 0) release(event);
    else paint(at(event));
  };
  board.onpointerup = release;
  board.onpointercancel = release;
};
