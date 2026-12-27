// A tool runs under an effect owned by the page. Changing the selected tool disposes that effect's
// listeners. Each stroke then owns its own move and release listeners on the document, so drawing
// can continue after the pointer leaves the canvas and every cancellation cleans itself up.

import { defer, dispose, listen, owner, sub, trigger, within } from "stage1";
import type { Editor, Point, Tool } from "./editor.ts";
import type { Stroke } from "./stroke.ts";

/** What a stroke draws as it moves to `to`. */
type Draw = (stroke: Stroke, to: Point, editor: Editor) => void;

/** Paints the pixels on the line from `from` to `to` (Bresenham's). */
const paintLine = (stroke: Stroke, from: Point, to: Point): void => {
  const across = Math.abs(to.column - from.column);
  const down = -Math.abs(to.row - from.row);
  const right = from.column < to.column ? 1 : -1;
  const below = from.row < to.row ? 1 : -1;
  let { column, row } = from;
  let error = across + down;
  for (;;) {
    stroke.put(column, row);
    if (column === to.column && row === to.row) return;
    const twice = 2 * error;
    if (twice >= down) {
      error += down;
      column += right;
    }
    if (twice <= across) {
      error += across;
      row += below;
    }
  }
};

/**
 * A tool whose strokes `draw`. A stroke starts with a press on the canvas and ends at its release,
 * or starts with Space at the cursor, follows the cursor, and ends when Space comes up. Escape, or
 * a cancelled pointer, rolls it back.
 */
const tool =
  (draw: Draw): Tool =>
  (editor, input) => {
    const run = owner()!;
    /** Moves `stroke` to `to`; nothing within the pixel it is on, where a pointer moves often. */
    const move = (stroke: Stroke, to: Point): void => {
      if (to.column === stroke.last.column && to.row === stroke.last.row) return;
      draw(stroke, to, editor);
      stroke.last = to;
      // The image changed in place; tell its reactive readers after the tool marks dirty pixels
      trigger(editor.image);
    };
    /** Starts a stroke at `start`; `follow` adds what moves and ends it, in the stroke's scope. */
    const begin = (start: Point, follow: (stroke: Stroke) => void): void => {
      within(run, () => {
        editor.begin(start, (stroke) => {
          draw(stroke, start, editor);
          trigger(editor.image);
          defer(
            listen(input.document, "keydown", (event: KeyboardEvent) => {
              if (event.key === "Escape") dispose(stroke.scope);
            }),
          );
          follow(stroke);
        });
      });
    };

    defer(
      listen(input.canvas, "pointerdown", (down: PointerEvent) => {
        // The main button, a touch, or a pen's tip
        if (down.button !== 0) return;
        const { pointerId } = down;
        begin(input.at(down), (stroke) => {
          defer(
            listen(input.document, "pointermove", (event: PointerEvent) => {
              if (event.pointerId !== pointerId) return;
              // No button down: the release went elsewhere (another window), as good as a cancel
              if (event.buttons === 0) dispose(stroke.scope);
              else move(stroke, input.at(event));
            }),
          );
          defer(
            listen(input.document, "pointerup", (event: PointerEvent) => {
              if (event.pointerId === pointerId) editor.commit();
            }),
          );
          defer(
            listen(input.document, "pointercancel", (event: PointerEvent) => {
              if (event.pointerId === pointerId) dispose(stroke.scope);
            }),
          );
        });
      }),
    );
    defer(
      listen(input.canvas, "keydown", (down: KeyboardEvent) => {
        if (down.key !== " ") return;
        down.preventDefault(); // no scrolling
        if (down.repeat) return;
        begin(input.cursor.v, (stroke) => {
          sub(input.cursor, (to) => {
            move(stroke, to);
          });
          defer(
            listen(input.document, "keyup", (event: KeyboardEvent) => {
              if (event.key === " ") editor.commit();
            }),
          );
          // Space's keyup goes elsewhere once the focus does
          defer(
            listen(input.canvas, "blur", () => {
              dispose(stroke.scope);
            }),
          );
        });
      }),
    );
  };

export const pencil = tool((stroke, to) => {
  paintLine(stroke, stroke.last, to);
});

export const line = tool((stroke, to) => {
  stroke.revert();
  paintLine(stroke, stroke.start, to);
});

/** The pixels a fill has still to look at: one array for every fill. */
const todo: number[] = [];

/** Fills the area of one colour around `to`; dragged, it fills the area under the pointer instead. */
export const fill = tool((stroke, to, { image, width, height }) => {
  const inside = to.column >= 0 && to.row >= 0 && to.column < width && to.row < height;
  const at = to.row * width + to.column;
  // Dragged within the area it filled: the same area, so nothing to repaint
  if (inside && stroke.patch.has(at)) return;
  stroke.revert();
  if (!inside) return;
  const pixels = image.v;
  const from = pixels[at];
  if (from === stroke.colour) return;
  todo.push(at);
  for (let index = todo.pop(); index !== undefined; index = todo.pop()) {
    if (pixels[index] === from) {
      const column = index % width;
      const row = (index - column) / width;
      stroke.put(column, row);
      if (column > 0) todo.push(index - 1);
      if (column < width - 1) todo.push(index + 1);
      if (row > 0) todo.push(index - width);
      if (row < height - 1) todo.push(index + width);
    }
  }
});
