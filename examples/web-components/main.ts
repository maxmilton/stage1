import { defer, dispose, listen, type Scope, scope, set, signal, sub } from "stage1";

class Stage1Counter extends HTMLElement {
  readonly #button = document.createElement("button");
  readonly #count = signal(0);
  #lifetime: Scope | undefined;

  public constructor() {
    super();
    this.#button.type = "button";
    this.attachShadow({ mode: "open" }).append(this.#button);
  }

  public connectedCallback(): void {
    this.#lifetime ??= scope(() => {
      sub(this.#count, (value) => {
        this.#button.textContent = `Component count: ${value}`;
      });
      defer(
        listen(this.#button, "click", () => {
          set(this.#count, this.#count.v + 1);
        }),
      );
    });
  }

  public disconnectedCallback(): void {
    if (this.#lifetime) dispose(this.#lifetime);
    this.#lifetime = undefined;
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
