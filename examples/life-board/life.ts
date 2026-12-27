// Conway's Game of Life on stage1, one signal for the whole board (bits.ts). A canvas shows it, one
// canvas pixel per cell. One subscription to the board's tick paints, and a batch round a frame's
// generations makes a hundred of them one paint. The paint is written for speed as the model is: it
// skips 32 cells at a comparison and writes only the pixels that changed. The stats show the work
// of the last update. The other life-* examples are the same game with a signal per cell, and per
// tile.
//
//   const life = Life(main, { width: 960, height: 540, frame, cancel, now, random });
//   dispose(life); // removes its nodes and stops the frames

// oxlint-disable no-bitwise -- the board is bits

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
import { Bits } from "./bits.ts";
import { NAMES, pattern } from "./patterns.ts";
import { strokes } from "./strokes.ts";

export interface Options {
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

/**
 * A live cell's pixel, which reads on light and dark (a canvas cannot follow CanvasText): #2f8f4f,
 * as the four bytes red, green, blue, alpha make one number where the lowest byte comes first
 * (every machine a browser runs on).
 */
const ALIVE = 0xff4f8f2f;

const meta = compile(`
  <div class=life>
    <div class=controls>
      <button @play type=button>Play</button>
      <button @step type=button>Step</button>
      <button @ten type=button>Step ×10</button>
      <label>Pattern <select @pattern autocomplete=off></select></label>
      <button @reset type=button>Reset</button>
      <label>Generations a frame <select @speed autocomplete=off><option>1</option><option>10</option><option>100</option></select></label>
    </div>
    <canvas @canvas role=img aria-label=Board></canvas>
    <dl class=stats>
      <div><dt>Generation</dt><dd>@generation</dd></div>
      <div><dt>Population</dt><dd>@population</dd></div>
      <div><dt>Cells recalculated</dt><dd>@recalculated</dd></div>
      <div><dt>Cells repainted</dt><dd>@repainted</dd></div>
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
    const speed = refs[meta.ref.speed];
    const canvas = refs[meta.ref.canvas];
    const recalculated = refs[meta.ref.recalculated];
    const repainted = refs[meta.ref.repainted];
    const time = refs[meta.ref.time];
    for (const stat of [recalculated, repainted, time]) stat.nodeValue = "–";

    const board = new Bits(width, height);
    for (const name of NAMES) {
      choice.appendChild(parent.ownerDocument.createElement("option")).textContent = name;
    }
    /** Starts again from the pattern chosen. */
    const load = (): void => {
      board.load(pattern(choice.value, width, height, random));
    };
    load(); // before anything follows the board: the first paint shows it
    const { stride } = board;
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d")!;
    const image = context.createImageData(width, height);
    // The image's pixels as one number each: a pixel is one write, not four
    const pixels = new Uint32Array(image.data.buffer);
    // What the canvas shows, empty at first as the board is
    const shown = new Uint32Array(board.cells.length);
    let painted = 0;
    sub(board.tick, () => {
      const { cells } = board;
      const before = painted;
      for (let row = 0; row < height; row++) {
        const at = (row + 1) * stride;
        for (let index = 0; index < stride; index++) {
          // One comparison tells whether any of a word's 32 cells changed: most words are skipped
          let differs = cells[at + index] ^ shown[at + index];
          if (differs !== 0) {
            const word = cells[at + index];
            shown[at + index] = word;
            // Only the bits that differ are visited, the lowest first (a plain loop over all 32
            // measured up to 1.6 times slower). A bit's pixel is one column to its left: a row's
            // first bit is its spare cell
            while (differs !== 0) {
              const bit = 31 - Math.clz32(differs & -differs);
              pixels[row * width + index * 32 + bit - 1] = ((word >>> bit) & 1) === 1 ? ALIVE : 0;
              differs &= differs - 1;
              painted++;
            }
          }
        }
      }
      // The whole image, if anything changed: only the rows that did measured no faster
      if (painted > before) context.putImageData(image, 0, 0);
      refs[meta.ref.generation].nodeValue = String(board.generation);
    });

    const running = signal(false);
    const population = computed(() => {
      get(board.tick);
      return board.population;
    });
    sub(population, (count) => {
      refs[meta.ref.population].nodeValue = String(count);
      if (count === 0) set(running, false); // nothing is left to play
    });

    /** Runs `work`, which paints what it changes before it returns, and shows what it cost. */
    const update = (work: () => void): void => {
      board.recalculated = 0;
      painted = 0;
      const start = now();
      // One delivery of the tick, however many times `work` counts it: a hundred generations, one
      // paint
      batch(work);
      time.nodeValue = `${(now() - start).toFixed(1)} ms`;
      recalculated.nodeValue = String(board.recalculated);
      repainted.nodeValue = String(painted);
    };
    const step = (generations: number): void => {
      update(() => {
        for (let done = 0; done < generations; done++) board.step();
      });
    };

    sub(running, (on) => {
      play.textContent = on ? "Pause" : "Play";
    });
    effect(() => {
      if (!get(running)) return undefined;
      let id = 0;
      const tick = (): void => {
        id = frame(tick); // first, so that a step that pauses the game cancels it
        step(Number(speed.value));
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
      step(1);
    };
    refs[meta.ref.ten].onclick = () => {
      step(10);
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
      width,
      height,
      (index) => board.has(index),
      (index) => {
        update(() => {
          board.flip(index);
        });
      },
    );

    return () => {
      root.remove();
    };
  });
