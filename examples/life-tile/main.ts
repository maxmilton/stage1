import { Life } from "./life.ts";

Life(document.querySelector("main")!, {
  width: 96,
  height: 56,
  frame: requestAnimationFrame,
  cancel: cancelAnimationFrame,
  now: () => performance.now(),
  random: Math.random,
});
