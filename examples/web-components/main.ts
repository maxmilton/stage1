import { dispose, type Effect, set, signal, sub } from "stage1/ultralite";

const count = signal(0);

class Stage1Counter extends HTMLElement {
  readonly #button = document.createElement("button");
  #subscription: Effect | undefined;

  public constructor() {
    super();
    this.#button.type = "button";
    this.#button.onclick = () => {
      set(count, count.v + 1);
    };
    this.attachShadow({ mode: "open" }).append(this.#button);
  }

  public connectedCallback(): void {
    this.#subscription ??= sub(count, (value) => {
      this.#button.textContent = `Component count: ${value}`;
    });
  }

  public disconnectedCallback(): void {
    if (this.#subscription) dispose(this.#subscription);
    this.#subscription = undefined;
  }
}

customElements.define("stage1-counter", Stage1Counter);
const host = document.querySelector<HTMLElement>("#host")!;
const counter = host.querySelector("stage1-counter")!;
const toggle = document.querySelector<HTMLButtonElement>("#toggle")!;
toggle.onclick = () => {
  if (counter.isConnected) {
    counter.remove();
    toggle.textContent = "Connect";
  } else {
    host.append(counter);
    toggle.textContent = "Disconnect";
  }
};
