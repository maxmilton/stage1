import { scheduledSub, set, signal } from "stage1/lite";

const canvas = document.querySelector<HTMLCanvasElement>("#canvas")!;
const context = canvas.getContext("2d");
if (!context) throw new Error("Canvas 2D is unavailable");
const input = document.querySelector<HTMLInputElement>("#count")!;
const toggle = document.querySelector<HTMLButtonElement>("#toggle")!;
const stats = document.querySelector<HTMLOutputElement>("#stats")!;

const { width, height } = canvas;
const capacity = Number(input.max);
const xPosition = new Float32Array(capacity);
const yPosition = new Float32Array(capacity);
const xVelocity = new Float32Array(capacity);
const yVelocity = new Float32Array(capacity);
const revision = signal(0);
let count = input.valueAsNumber;
let animation: number | undefined;
let lastTime = 0;

function seed(): void {
  let state = 42;
  const random = () => {
    // oxlint-disable-next-line eslint/no-bitwise -- retain the low 32 bits of the LCG
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 4_294_967_296;
  };
  for (let index = 0; index < capacity; index++) {
    xPosition[index] = random() * width;
    yPosition[index] = random() * height;
    xVelocity[index] = (random() - 0.5) * 120;
    yVelocity[index] = (random() - 0.5) * 120;
  }
  set(revision, revision.v + 1);
}

seed();
scheduledSub(
  revision,
  () => {
    context.clearRect(0, 0, width, height);
    context.fillStyle = "#82cfff";
    for (let index = 0; index < count; index++) {
      context.fillRect(xPosition[index], yPosition[index], 2, 2);
    }
    stats.value = `${count} particles`;
  },
  requestAnimationFrame,
);

function wrap(next: number, size: number): number {
  if (next < 0) return next + size;
  if (next >= size) return next - size;
  return next;
}

function step(time: number): void {
  const dt = lastTime ? Math.min(0.05, (time - lastTime) * 0.001) : 0;
  lastTime = time;
  for (let index = 0; index < count; index++) {
    xPosition[index] = wrap(xPosition[index] + xVelocity[index] * dt, width);
    yPosition[index] = wrap(yPosition[index] + yVelocity[index] * dt, height);
  }
  set(revision, revision.v + 1);
  animation = requestAnimationFrame(step);
}

animation = requestAnimationFrame(step);
toggle.onclick = () => {
  if (animation === undefined) {
    lastTime = 0;
    animation = requestAnimationFrame(step);
    toggle.textContent = "Pause";
  } else {
    cancelAnimationFrame(animation);
    animation = undefined;
    toggle.textContent = "Resume";
  }
};
input.oninput = () => {
  count = input.valueAsNumber;
  set(revision, revision.v + 1);
};
document.querySelector<HTMLButtonElement>("#reset")!.onclick = seed;
