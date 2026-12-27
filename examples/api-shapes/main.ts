import { Stopwatches } from "./api-shapes.ts";
import type { Ticker } from "./stopwatch.ts";

// This ticker adds elapsed time once per animation frame. Browsers pause frames for a hidden page,
// so the first frame after it becomes visible includes the time spent hidden.
const everyFrame: Ticker = (add) => {
  let last = performance.now();
  let frame = 0;
  const tick = (): void => {
    frame = requestAnimationFrame(tick); // first: `add` may stop the ticker
    const now = performance.now();
    add(now - last);
    last = now;
  };
  frame = requestAnimationFrame(tick);
  return () => {
    cancelAnimationFrame(frame);
  };
};

Stopwatches(document.querySelector("main")!, everyFrame);
