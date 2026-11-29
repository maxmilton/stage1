// import { createElement, useSyncExternalStore } from "react";
// import { createRoot } from "react-dom/client";
import { createElement, useSyncExternalStore } from "preact/compat";
import { createRoot } from "preact/compat/client";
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
  return createElement(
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

let root: ReturnType<typeof createRoot> | undefined = createRoot(host);
root.render(createElement(Counter, null));

toggle.onclick = () => {
  if (root) {
    root.unmount();
    root = undefined;
    toggle.textContent = "Mount";
  } else {
    root = createRoot(host);
    root.render(createElement(Counter, null));
    toggle.textContent = "Unmount";
  }
};
