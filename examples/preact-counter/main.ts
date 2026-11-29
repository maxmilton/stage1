import { h, render } from "preact";
import { useSyncExternalStore } from "preact/compat";
import { dispose, set, signal, sub } from "stage1/lite";

const count = signal(0);
const getSnapshot = () => count.v;

function subscribe(notify: () => void): () => void {
  let snapshot = getSnapshot();
  const subscription = sub(count, (value) => {
    if (value === snapshot) return;
    snapshot = value;
    notify();
  });
  return () => {
    dispose(subscription);
  };
}

function Counter() {
  const value = useSyncExternalStore(subscribe, getSnapshot);
  return h(
    "button",
    {
      type: "button",
      onClick: () => {
        set(count, count.v + 1);
      },
    },
    `Preact count: ${value}`,
  );
}

const host = document.querySelector<HTMLElement>("#app")!;
const toggle = document.querySelector<HTMLButtonElement>("#toggle")!;
let mounted = true;
render(h(Counter, null), host);
toggle.onclick = () => {
  mounted = !mounted;
  render(mounted ? h(Counter, null) : null, host);
  toggle.textContent = mounted ? "Unmount" : "Mount";
};
