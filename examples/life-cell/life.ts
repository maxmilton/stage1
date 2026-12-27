// Conway's Game of Life on stage1/semilite, a signal per cell (cells.ts). Each cell's div follows its
// signal with a subscription of its own, so a step repaints only the cells that flipped, and Step
// ×10, ten steps in one batch, only those that end changed. The stats show the work of the last
// update. The other life-* examples are the same game with a signal per tile, and per board.
//
// Semilite has no owners. What the page makes follows only the game's own signals and goes with
// them, except the effect that asks for frames, which the unmount disposes.
//
//   const unmount = Life(main, { width: 96, height: 56, frame, cancel, now, random });
//   unmount(); // removes its nodes and stops the frames

import { compile } from "stage1/macro" with { type: "macro" };
import {
  batch,
  collect,
  dispose,
  effect,
  get,
  h,
  set,
  signal,
  type Source,
  sub,
} from "stage1/semilite";
import { Cells } from "./cells.ts";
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

const meta = compile(`
  <div class=life>
    <div class=controls>
      <button @play type=button>Play</button>
      <button @step type=button>Step</button>
      <button @ten type=button>Step ×10</button>
      <label>Pattern <select @pattern autocomplete=off></select></label>
      <button @reset type=button>Reset</button>
    </div>
    <div @board class=board role=img aria-label=Board></div>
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
export const Life = (parent: Element, options: Options): (() => void) => {
  const { width, height, frame, cancel, now, random } = options;
  const root = parent.appendChild(h(meta.html));
  const refs = collect(root, meta.p);
  const play = refs[meta.ref.play];
  const choice = refs[meta.ref.pattern];
  const board = refs[meta.ref.board];
  const recalculated = refs[meta.ref.recalculated];
  const repainted = refs[meta.ref.repainted];
  const time = refs[meta.ref.time];
  for (const stat of [recalculated, repainted, time]) stat.nodeValue = "–";

  const cells = new Cells(width, height);
  for (const name of NAMES) {
    choice.appendChild(parent.ownerDocument.createElement("option")).textContent = name;
  }
  /** Starts again from the pattern chosen. */
  const load = (): void => {
    cells.load(pattern(choice.value, width, height, random));
  };
  load(); // before anything follows the cells: the first paint shows it
  let painted = 0;
  board.style.gridTemplateColumns = `repeat(${width}, 1fr)`;
  board.style.aspectRatio = `${width} / ${height}`;
  /** A cell's div, painted by a subscription to its signal. */
  const follow = (alive: Source<boolean>): HTMLDivElement => {
    const div = parent.ownerDocument.createElement("div");
    sub(alive, (on) => {
      div.className = on ? "on" : "";
      painted++;
    });
    return div;
  };
  for (const alive of cells.alive) board.appendChild(follow(alive));
  sub(cells.generation, (generation) => {
    refs[meta.ref.generation].nodeValue = String(generation);
  });
  const running = signal(false);
  sub(cells.population, (population) => {
    refs[meta.ref.population].nodeValue = String(population);
    if (population === 0) set(running, false); // nothing is left to play
  });

  /** Runs `work`, which paints what it changes before it returns, and shows what it cost. */
  const update = (work: () => void): void => {
    cells.recalculated = 0;
    painted = 0;
    const start = now();
    work();
    time.nodeValue = `${(now() - start).toFixed(1)} ms`;
    recalculated.nodeValue = String(cells.recalculated);
    repainted.nodeValue = String(painted);
  };
  const step = (): void => {
    cells.step();
  };

  sub(running, (on) => {
    play.textContent = on ? "Pause" : "Play";
  });
  const frames = effect(() => {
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
      // Ten steps, one delivery: a cell that flips and flips back is not repainted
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
    board,
    width,
    height,
    (index) => cells.alive[index].v,
    (index) => {
      update(() => {
        cells.flip(index);
      });
    },
  );

  return () => {
    dispose(frames);
    root.remove();
  };
};
