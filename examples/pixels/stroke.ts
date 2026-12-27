// A patch stores each changed pixel's previous palette index. Applying a patch swaps its saved
// colours with the image, so undo and redo can move the same patch between their two histories.
// Each stroke uses its patch as the preview's rollback record too.

import type { Scope } from "stage1";
import type { Editor, Point } from "./editor.ts";

/** Colours to put back, by pixel index. */
export type Patch = Map<number, number>;

/** Swaps each colour `patch` holds with its pixel's: applied twice, it changes nothing. */
export const swap = (editor: Editor, patch: Patch): void => {
  const pixels = editor.image.v;
  for (const [index, colour] of patch) {
    patch.set(index, pixels[index]);
    pixels[index] = colour;
    editor.dirty.add(index);
  }
};

/** A stroke under way, made by `Editor.begin` with the scope it lives in. */
export class Stroke {
  public readonly colour: number;
  public readonly start: Point;
  /** Where the stroke last went. */
  public last: Point;
  /** Each pixel the preview changed, with its colour before the stroke: its history step. */
  public readonly patch: Patch = new Map();
  /** The scope the stroke lives in: disposing it rolls the stroke back. */
  public readonly scope: Scope;
  readonly #editor: Editor;

  public constructor(editor: Editor, start: Point, scope: Scope) {
    this.#editor = editor;
    this.scope = scope;
    this.colour = editor.colour.v;
    this.start = start;
    this.last = start;
  }

  /** Paints the pixel at `column`, `row` in the stroke's colour; nothing outside the image. */
  public put(column: number, row: number): void {
    const { width, height, image, dirty } = this.#editor;
    if (column < 0 || row < 0 || column >= width || row >= height) return;
    const index = row * width + column;
    const pixels = image.v;
    // Keep the first previous colour. Later visits to this pixel belong to the same undo step
    if (pixels[index] === this.colour) return;
    this.patch.set(index, pixels[index]);
    pixels[index] = this.colour;
    dirty.add(index);
  }

  /** Puts back what the stroke changed, for a tool that draws its preview again from the start. */
  public revert(): void {
    swap(this.#editor, this.patch);
    this.patch.clear();
  }
}
