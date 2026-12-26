// Conway's Game of Life on stage1, on a plane with no edges (world.ts). A canvas shows it through a
// view, which follows the population: a computed gives the view that fits, the same one for as
// long as it still does, and an effect glides the view shown to it, frame by frame. One more effect
// paints, after a step and after a move of the view alike. The stats show the work of the last
// update. The other life-* examples are the same game on a board of a fixed size, with a signal per
// cell, and per board.
//
//   const life = Life(main, { width: 96, height: 56, frame, cancel, now, random });
//   dispose(life); // removes its nodes and stops the frames

import {
  batch,
  collect,
  computed,
  effect,
  get,
  h,
  type Scope,
  scope,
  set,
  signal,
  sub,
} from "stage1";
import { compile } from "stage1/macro" with { type: "macro" };
import { NAMES, pattern } from "./patterns.ts";
import { strokes } from "./strokes.ts";
import { SIZE, World } from "./world.ts";

export interface Options {
  /** The cells the view shows at first, and never fewer. */
  readonly width: number;
  readonly height: number;
  /** Calls back at the next frame and returns an id for `cancel` (requestAnimationFrame). */
  readonly frame: (run: () => void) => number;
  readonly cancel: (id: number) => void;
  /** The time in milliseconds, for the stats (performance.now). */
  readonly now: () => number;
  /** A number from 0 up to 1, for Random (Math.random). */
  readonly random: () => number;
}

/** What the canvas shows: the cell at its top left corner, and the canvas pixels to a cell. */
interface View {
  readonly left: number;
  readonly top: number;
  readonly scale: number;
}

/** The colour of a live cell, which reads on light and dark: a canvas cannot follow CanvasText. */
const ALIVE = "#2f8f4f";
/** Canvas pixels to a cell in the first view. */
const CELL = 10;
/** How far the plane goes, in tiles each way from the origin: 1024 cells. */
const LIMIT = 32;
/** A new view is this many times the population's size, to leave it room to grow. */
const ROOM = 1.5;

const meta = compile(`
  <div class=life>
    <div class=controls>
      <button @play type=button>Play</button>
      <button @step type=button>Step</button>
      <button @ten type=button>Step ×10</button>
      <label>Pattern <select @pattern autocomplete=off></select></label>
      <button @reset type=button>Reset</button>
    </div>
    <canvas @canvas role=img aria-label=Board></canvas>
    <dl class=stats>
      <div><dt>Generation</dt><dd>@generation</dd></div>
      <div><dt>Population</dt><dd>@population</dd></div>
      <div><dt>Tiles</dt><dd>@tiles</dd></div>
      <div><dt>Tiles recalculated</dt><dd>@recalculated</dd></div>
      <div><dt>Zoom</dt><dd>@zoom</dd></div>
      <div><dt>Time</dt><dd>@time</dd></div>
    </dl>
  </div>
`);

/** Mounts a game of Life in `parent`, paused. */
export const Life = (parent: Element, options: Options): Scope =>
  scope(() => {
    const { width, height, frame, cancel, now, random } = options;
    const root = parent.appendChild(h(meta.html));
    const refs = collect(root, meta.p);
    const play = refs[meta.ref.play];
    const choice = refs[meta.ref.pattern];
    const canvas = refs[meta.ref.canvas];
    const recalculated = refs[meta.ref.recalculated];
    const time = refs[meta.ref.time];
    for (const stat of [recalculated, time]) stat.nodeValue = "–";

    const world = new World(LIMIT);
    for (const name of NAMES) {
      choice.appendChild(parent.ownerDocument.createElement("option")).textContent = name;
    }
    /** Starts again from the pattern chosen, in the first view. */
    const load = (): void => {
      world.load(pattern(choice.value, width, height, random), width);
    };
    load(); // before anything follows the world: the first paint shows it
    canvas.width = width * CELL;
    canvas.height = height * CELL;
    const context = canvas.getContext("2d")!;
    context.fillStyle = ALIVE;

    const home: View = { left: 0, top: 0, scale: CELL };
    // A computed has no previous value: `fit` keeps here the view it last gave
    let kept = home;
    /** The view that fits the population: the one it gave last, while that one still does. */
    const fit = computed(() => {
      const box = get(world.extent);
      // The first view, whenever everything is inside it
      if (!box || (box.left >= 0 && box.top >= 0 && box.right < width && box.bottom < height)) {
        kept = home;
        return kept;
      }
      const across = box.right - box.left + 1;
      const down = box.bottom - box.top + 1;
      // The cells the kept view shows
      const wide = canvas.width / kept.scale;
      const tall = canvas.height / kept.scale;
      const isInside =
        box.left >= kept.left
        && box.top >= kept.top
        && box.right < kept.left + wide
        && box.bottom < kept.top + tall;
      // A view zoomed far out for a population that has shrunk is no better than one too small:
      // under a quarter of it each way, it goes
      const isLost = kept.scale < CELL && across * 4 < wide && down * 4 < tall;
      if (!isInside || isLost) {
        const scale = Math.min(CELL, canvas.width / (across * ROOM), canvas.height / (down * ROOM));
        kept = {
          left: (box.left + box.right + 1 - canvas.width / scale) / 2,
          top: (box.top + box.bottom + 1 - canvas.height / scale) / 2,
          scale,
        };
      }
      return kept;
    });

    /** The view shown: on its way to `fit`, or there. */
    const view = signal(home);
    /** Whether a pointer is down on the board: the view stays while it draws. */
    const held = signal(false);
    effect(() => {
      const to = get(fit);
      if (get(held) || view.v === to) return undefined;
      let id = 0;
      const glide = (): void => {
        const from = view.v;
        // A fifth of what is left each frame, and all of it once that is under a pixel
        const isThere =
          Math.abs(to.scale / from.scale - 1) * canvas.width < 1
          && Math.abs(to.left - from.left) * to.scale < 1
          && Math.abs(to.top - from.top) * to.scale < 1;
        set(
          view,
          isThere
            ? to
            : {
                left: from.left + (to.left - from.left) / 5,
                top: from.top + (to.top - from.top) / 5,
                scale: from.scale + (to.scale - from.scale) / 5,
              },
        );
        if (!isThere) id = frame(glide);
      };
      id = frame(glide);
      return () => {
        cancel(id);
      };
    });

    effect(() => {
      get(world.tick);
      const { left, top, scale } = get(view);
      // Every live cell again: the view may have moved. At least a pixel each, however far out
      const side = Math.max(Math.ceil(scale), 1);
      context.clearRect(0, 0, canvas.width, canvas.height);
      for (const tile of world.tiles.values()) {
        for (let row = tile.top; row <= tile.bottom; row++) {
          for (let column = tile.left; column <= tile.right; column++) {
            if (tile.cells[row * SIZE + column] === 1) {
              context.fillRect(
                Math.round((tile.east * SIZE + column - left) * scale),
                Math.round((tile.south * SIZE + row - top) * scale),
                side,
                side,
              );
            }
          }
        }
      }
      refs[meta.ref.generation].nodeValue = String(world.generation);
      refs[meta.ref.population].nodeValue = String(world.population);
      refs[meta.ref.tiles].nodeValue = String(world.tiles.size);
      refs[meta.ref.zoom].nodeValue = `${Number(scale.toFixed(2))} px a cell`;
    });

    /** Runs `work`, which paints what it changes before it returns, and shows what it cost. */
    const update = (work: () => void): void => {
      world.recalculated = 0;
      const start = now();
      work();
      time.nodeValue = `${(now() - start).toFixed(1)} ms`;
      recalculated.nodeValue = String(world.recalculated);
    };
    const step = (): void => {
      world.step();
    };

    const running = signal(false);
    sub(running, (on) => {
      play.textContent = on ? "Pause" : "Play";
    });
    sub(world.extent, (box) => {
      if (!box) set(running, false); // nothing is left to play
    });
    effect(() => {
      if (!get(running)) return undefined;
      let id = 0;
      const tick = (): void => {
        id = frame(tick); // first, so that a step that pauses the game cancels it
        update(step);
      };
      id = frame(tick);
      return () => {
        cancel(id);
      };
    });

    play.onclick = () => {
      set(running, !running.v);
    };
    refs[meta.ref.step].onclick = () => {
      update(step);
    };
    refs[meta.ref.ten].onclick = () => {
      update(() => {
        // Ten steps, one delivery: one paint
        batch(() => {
          for (let count = 0; count < 10; count++) step();
        });
      });
    };
    // Choosing a pattern loads it, and Reset loads it again
    choice.onchange = () => {
      update(load);
    };
    refs[meta.ref.reset].onclick = () => {
      update(load);
    };

    strokes(
      canvas,
      held,
      (across, down) => {
        const { left, top, scale } = view.v;
        return [
          Math.floor(left + (across * canvas.width) / scale),
          Math.floor(top + (down * canvas.height) / scale),
        ];
      },
      (column, row) => world.has(column, row),
      (column, row) => {
        update(() => {
          world.flip(column, row);
        });
      },
    );

    return () => {
      root.remove();
    };
  });
