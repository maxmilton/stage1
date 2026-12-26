import { Stopwatches } from "./api-shapes.ts";
import type { Ticker } from "./stopwatch.ts";

// The time since its last call, at each frame. A stop keeps the time shown last, and a hidden page
// gets no frames: its first frame back adds the whole time it was hidden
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
