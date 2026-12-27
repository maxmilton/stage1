// This module owns the image, tools, and undo history without touching the DOM. A stroke changes
// the image's typed array in place, records its original colours as a patch, and triggers readers
// when those pixels change. The painter uses a separate set of dirty pixel indexes to limit its work.
//
// Every stroke has a scope. Its cleanup restores the patch unless commit moves it into the undo
// history. Switching tools, pressing Escape, cancelling a pointer, and undoing during a stroke can
// therefore all end the preview through the same disposal path.
//
// Read next: stroke.ts, tools.ts, and pixels.ts (the page).
//
//   const editor = new Editor(32, 32, 7, pencil); // white, drawn on with the pencil
//   scope(() => editor.use(input)); // runs the current tool on the canvas `input` describes
//   set(editor.tool, fill);

import {
  type AnySignal,
  batch,
  computed,
  defer,
  dispose,
  effect,
  get,
  owner,
  type ReadonlySignal,
  type Scope,
  scope,
  set,
  type Signal,
  signal,
  type Source,
  trigger,
} from "stage1";
import { type Patch, Stroke, swap } from "./stroke.ts";

/** A pixel's place; outside the image too, as a pointer's may be. */
export interface Point {
  readonly column: number;
  readonly row: number;
}

/** Where a tool takes its input. */
export interface Input {
  /** Where strokes start: `pointerdown`, and Space's `keydown` at the cursor. */
  readonly canvas: EventTarget;
  /** Where a stroke under way follows its pointer and keys, off the canvas too. */
  readonly document: EventTarget;
  /** The keyboard's pixel. */
  readonly cursor: ReadonlySignal<Point>;
  /** The pixel under a pointer event. */
  readonly at: (event: PointerEvent) => Point;
}

/** A tool installs listeners under its owner, so changing tools disposes the old listeners. */
export type Tool = (editor: Editor, input: Input) => void;

export class Editor {
  public readonly width: number;
  public readonly height: number;
  /** Palette indexes in row order, changed in place before `trigger` notifies readers. */
  public readonly image: AnySignal<Uint8Array>;
  /** Pixels changed since the painter last took them: plain data, read at its frame. */
  public readonly dirty = new Set<number>();
  /** The palette indices in the image, a bit each: a stroke within them changes nothing here. */
  public readonly used: Source<number>;
  public readonly colour = signal(0);
  public readonly tool: Signal<Tool>;
  public readonly canUndo: ReadonlySignal<boolean>;
  public readonly canRedo: ReadonlySignal<boolean>;
  readonly #canUndo = signal(false);
  readonly #canRedo = signal(false);
  readonly #past: Patch[] = [];
  readonly #future: Patch[] = [];
  #stroke: Stroke | undefined;

  public constructor(width: number, height: number, background: number, tool: Tool) {
    this.width = width;
    this.height = height;
    this.image = signal<Uint8Array>(new Uint8Array(width * height).fill(background));
    this.tool = signal(tool);
    this.canUndo = this.#canUndo;
    this.canRedo = this.#canRedo;
    this.used = computed(() => {
      let mask = 0;
      // oxlint-disable-next-line no-bitwise -- a bit per palette index
      for (const colour of get(this.image)) mask |= 1 << colour;
      return mask;
    });
  }

  /** Runs the current tool on `input` until the caller's owner goes; a new tool replaces it. */
  public use(input: Input): void {
    // Tracking tool means each replacement cleans up the previous tool's listeners
    effect(() => {
      get(this.tool)(this, input);
    });
  }

  /**
   * Starts a stroke at `start` in the current colour, in a scope of its own under the caller's
   * owner, and calls `follow` there to add what moves and ends it. Nothing while another stroke is
   * under way.
   */
  public begin(start: Point, follow: (stroke: Stroke) => void): void {
    if (this.#stroke) return;
    scope(() => {
      const stroke = new Stroke(this, start, owner() as Scope);
      this.#stroke = stroke;
      defer(() => {
        // Disposal cancels an unfinished preview; commit clears #stroke before disposal
        if (this.#stroke !== stroke) return;
        this.#stroke = undefined;
        swap(this, stroke.patch);
        trigger(this.image);
      });
      follow(stroke);
    });
  }

  /** Keeps the stroke under way as one history step, unless it changed nothing, and ends it. */
  public commit(): void {
    const stroke = this.#stroke;
    if (!stroke) return;
    this.#stroke = undefined;
    if (stroke.patch.size > 0) {
      // Keep the original-colour patch as one undo step and discard any redo path
      this.#past.push(stroke.patch);
      this.#future.length = 0;
      // One delivery, as in #step
      batch(() => {
        set(this.#canUndo, true);
        set(this.#canRedo, false);
      });
    }
    dispose(stroke.scope);
  }

  public undo(): void {
    this.#step(this.#past, this.#future);
  }

  public redo(): void {
    this.#step(this.#future, this.#past);
  }

  /** Applies the newest patch of `from` and moves it to `to`, rolling back a stroke under way first. */
  #step(from: Patch[], to: Patch[]): void {
    if (this.#stroke) dispose(this.#stroke.scope);
    const patch = from.pop();
    if (!patch) return;
    swap(this, patch);
    to.push(patch);
    // Publish the image and history state together so readers never see mismatched controls
    batch(() => {
      trigger(this.image);
      set(this.#canUndo, this.#past.length > 0);
      set(this.#canRedo, this.#future.length > 0);
    });
  }
}
