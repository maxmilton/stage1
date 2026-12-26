// Drawing on the board with a pointer. A press makes its cell the opposite of what it was, and a
// drag paints that on every cell the pointer crosses, until the release.
//
//   strokes(board, width, height, (index) => cells.alive[index].v, (index) => cells.flip(index));

/**
 * Lets a pointer draw on `board`, which shows `width` by `height` cells. `has` says whether the
 * cell at an index (row by row from the top left) is alive, and `flip` changes it.
 */
export const strokes = (
  board: HTMLElement,
  width: number,
  height: number,
  has: (index: number) => boolean,
  flip: (index: number) => void,
): void => {
  let pointer: number | undefined;
  let stroke = false;
  // The board keeps the pointer (capture), so the cell is found from the board's box, not from the
  // event's target
  const at = (event: PointerEvent): number | undefined => {
    const box = board.getBoundingClientRect();
    const column = Math.floor(((event.clientX - box.left) * width) / box.width);
    const row = Math.floor(((event.clientY - box.top) * height) / box.height);
    if (column < 0 || row < 0 || column >= width || row >= height) return undefined;
    return row * width + column;
  };
  const paint = (index: number | undefined): void => {
    if (index !== undefined && has(index) !== stroke) flip(index);
  };
  board.onpointerdown = (event) => {
    const index = at(event);
    // The main button, a touch, or a pen's tip
    if (event.button !== 0 || index === undefined) return;
    board.setPointerCapture(event.pointerId);
    pointer = event.pointerId;
    stroke = !has(index);
    paint(index);
  };
  board.onpointermove = (event) => {
    if (event.pointerId !== pointer) return;
    // No button held: the release went elsewhere (another window)
    if (event.buttons === 0) pointer = undefined;
    else paint(at(event));
  };
  const release = (event: PointerEvent): void => {
    if (event.pointerId === pointer) pointer = undefined;
  };
  board.onpointerup = release;
  board.onpointercancel = release;
};
