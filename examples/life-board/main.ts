import { Life } from "./life.ts";

Life(document.querySelector("main")!, {
  width: 960,
  height: 540,
  frame: requestAnimationFrame,
  cancel: cancelAnimationFrame,
  now: () => performance.now(),
  random: Math.random,
});
