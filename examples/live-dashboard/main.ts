import {
  defer,
  dispose,
  get,
  leaseScope,
  scheduledEffect,
  type Scope,
  scope,
  set,
  signal,
} from "stage1";

const feedStatus = document.querySelector<HTMLOutputElement>("#feed")!;
const target = document.querySelector<HTMLElement>("#panels")!;
const tick = signal(0);
const provider = scope(() => {
  feedStatus.value = "Feed stopped · 0 connections";
});
let connections = 0;

const acquire = leaseScope(provider, () => {
  connections++;
  feedStatus.value = `Feed running · ${connections} connection(s) opened`;
  const timer = setInterval(() => {
    set(tick, tick.v + 1);
  }, 500);
  return () => {
    clearInterval(timer);
    feedStatus.value = `Feed stopped · ${connections} connection(s) opened`;
  };
});

function panel(button: HTMLButtonElement, title: string, format: (tick: number) => string): void {
  let current: Scope | undefined;
  button.setAttribute("aria-pressed", "false");
  button.onclick = () => {
    if (current) {
      dispose(current);
      current = undefined;
      return;
    }
    current = scope(() => {
      defer(acquire());
      const node = document.createElement("section");
      const heading = document.createElement("h2");
      const output = document.createElement("output");
      heading.textContent = title;
      node.append(heading, output);
      target.append(node);
      button.setAttribute("aria-pressed", "true");
      defer(() => {
        node.remove();
        button.setAttribute("aria-pressed", "false");
      });
      scheduledEffect(() => {
        output.value = format(get(tick));
      }, requestAnimationFrame);
    });
  };
}
panel(
  document.querySelector<HTMLButtonElement>("#left")!,
  "Price",
  (value) => `$${(100 + Math.sin(value) * 2).toFixed(2)}`,
);
panel(
  document.querySelector<HTMLButtonElement>("#right")!,
  "Change",
  (value) => `${(Math.sin(value) * 2).toFixed(2)}%`,
);
