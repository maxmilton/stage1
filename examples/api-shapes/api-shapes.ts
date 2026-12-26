// One stopwatch written in six API shapes, side by side. Read them in this order: plain.ts (no
// adapter), callable.ts, value.ts, tuple.ts, accessor.ts, and store.ts. A shape changes how code
// reads, not how it runs: all six are stage1 signals in one graph, so one effect follows them all,
// and "Start all" writes them in one batch. shapes.test.ts runs the six through one suite.

import { batch, clone, collect, computed, effect, h, list, type Scope, scope, sub } from "stage1";
import { compile } from "stage1/macro" with { type: "macro" };
import { createStopwatch as accessor } from "./accessor.ts";
import { createStopwatch as callable } from "./callable.ts";
import { createStopwatch as plain } from "./plain.ts";
import type { Lap, Stopwatch, Ticker } from "./stopwatch.ts";
import { createStopwatch as store } from "./store.ts";
import { createStopwatch as tuple } from "./tuple.ts";
import { createStopwatch as value } from "./value.ts";

interface Shape {
  readonly name: string;
  readonly like: string;
  /** How the shape reads and writes the time. */
  readonly read: string;
  readonly write: string;
  readonly create: (every: Ticker) => Stopwatch;
}

const SHAPES: readonly Shape[] = [
  {
    name: "stage1",
    like: "No adapter",
    read: "get(elapsed)",
    write: "set(elapsed, 0)",
    create: plain,
  },
  {
    name: "Callable",
    like: "The shape of alien-signals",
    read: "elapsed()",
    write: "elapsed(0)",
    create: callable,
  },
  {
    name: "Property",
    like: "The shape of Preact Signals",
    read: "elapsed.value",
    write: "elapsed.value = 0",
    create: value,
  },
  {
    name: "Pair",
    like: "The shape of Solid 1",
    read: "elapsed()",
    write: "setElapsed(0)",
    create: tuple,
  },
  {
    name: "Class",
    like: "The shape of Svelte 5's reactive classes",
    read: "watch.elapsed",
    write: "watch.elapsed = 0",
    create: accessor,
  },
  {
    name: "Store",
    like: "The shape of Zustand's vanilla store",
    read: "state.elapsed",
    write: "setState({ elapsed: 0 })",
    create: store,
  },
];

const meta = compile(`
  <div>
    <p class=all><button @all type=button></button><span>@summary</span></p>
    <div @panels class=panels></div>
  </div>
`);
// Lap is aria-disabled, not disabled, while the watch is stopped: a click on Stop with a mouse
// that does not focus buttons (Safari) would leave the focus on a disabled Lap, which a browser
// then moves to the page
const panelMeta = compile(`
  <section class=panel>
    <h2>@name</h2>
    <p>@like</p>
    <dl><dt>Read</dt><dd><code @read></code></dd><dt>Write</dt><dd><code @write></code></dd></dl>
    <p class=time role=timer>@time</p>
    <p class=controls>
      <button @toggle type=button></button>
      <button @lap type=button>Lap</button>
      <button @reset type=button>Reset</button>
    </p>
    <p @best></p>
    <ol @laps class=laps></ol>
  </section>
`);
const panelView = h(panelMeta.html);

const pad = (count: number): string => String(count).padStart(2, "0");

/** Milliseconds as a stopwatch shows them: `format(83_456)` is "1:23.45". */
const format = (ms: number): string => {
  const hundredths = Math.floor(ms / 10);
  const seconds = Math.floor(hundredths / 100);
  return `${Math.floor(seconds / 60)}:${pad(seconds % 60)}.${pad(hundredths % 100)}`;
};

const lapRow = ({ id, ms }: Lap): HTMLLIElement => {
  const li = document.createElement("li");
  li.textContent = `Lap ${id} ${format(ms)}`;
  return li;
};

/** Shows `watch` in `parent`, until the owner it is made under is disposed. */
const Panel = (parent: Element, shape: Shape, watch: Stopwatch): void => {
  const root = parent.appendChild(clone(panelView));
  const refs = collect(root, panelMeta.p);
  const time = refs[panelMeta.ref.time];
  const toggle = refs[panelMeta.ref.toggle];
  const lap = refs[panelMeta.ref.lap];
  const best = refs[panelMeta.ref.best];

  root.setAttribute("aria-label", shape.name);
  refs[panelMeta.ref.name].nodeValue = shape.name;
  refs[panelMeta.ref.like].nodeValue = shape.like;
  refs[panelMeta.ref.read].textContent = shape.read;
  refs[panelMeta.ref.write].textContent = shape.write;
  toggle.onclick = watch.toggle;
  lap.onclick = watch.lap;
  refs[panelMeta.ref.reset].onclick = watch.reset;

  effect(() => {
    time.nodeValue = format(watch.elapsed());
  });
  effect(() => {
    const running = watch.running();
    toggle.textContent = running ? "Stop" : "Start";
    lap.setAttribute("aria-disabled", String(!running));
  });
  effect(() => {
    const ms = watch.best();
    best.hidden = ms === undefined;
    if (ms !== undefined) best.textContent = `Best lap ${format(ms)}`;
  });
  // A list follows a source: a computed makes the read one
  sub(computed(watch.laps), list(refs[panelMeta.ref.laps], "id", lapRow));
};

/** Mounts the six stopwatches in `parent`, ticking with `every`. */
export const Stopwatches = (parent: Element, every: Ticker): Scope =>
  scope(() => {
    const root = parent.appendChild(h(meta.html));
    const refs = collect(root, meta.p);
    const all = refs[meta.ref.all];
    const summary = refs[meta.ref.summary];
    const panels = refs[meta.ref.panels];

    const watches = SHAPES.map((shape) => {
      const watch = shape.create(every);
      Panel(panels, shape, watch);
      return watch;
    });

    effect(() => {
      let running = 0;
      for (const watch of watches) if (watch.running()) running++;
      summary.nodeValue = `${running} of ${watches.length} running`;
      all.textContent = running === watches.length ? "Stop all" : "Start all";
    });
    // Stops all when all run, else starts the rest
    all.onclick = () => {
      const stop = watches.every((watch) => watch.running());
      batch(() => {
        for (const watch of watches) if (watch.running() === stop) watch.toggle();
      });
    };

    return () => {
      root.remove();
    };
  });
