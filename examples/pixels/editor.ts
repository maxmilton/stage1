// The editor, without the DOM. The image is a typed array changed in place: `trigger` tells its
// readers (README "Mutable data"), and a Set of dirty pixels tells the painter which to repaint.
//
// A stroke is a scope under the run of the tool that started it. Disposing it rolls its preview
// back unless `commit` kept it first, so a new tool, Escape, a cancelled pointer, and Undo all end
// a stroke the same way.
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

/** Adds a tool's listeners to the owner it runs in: they go when the next tool runs. */
export type Tool = (editor: Editor, input: Input) => void;

export class Editor {
  public readonly width: number;
  public readonly height: number;
  /** Palette indices, row by row from the top left: changed in place, then triggered. */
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
      // The scope just made
      const stroke = new Stroke(this, start, owner() as Scope);
      this.#stroke = stroke;
      defer(() => {
        // Not after `commit`, which took the stroke's patch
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
    // One delivery: what reads the image and the history sees them agree
    batch(() => {
      trigger(this.image);
      set(this.#canUndo, this.#past.length > 0);
      set(this.#canRedo, this.#future.length > 0);
    });
  }
}
