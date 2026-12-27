// This class defines <repo-picker>, a form-associated custom element that picks repository labels
// or members. Its value participates in form submission and browser validation. Its shadow DOM
// keeps the checkboxes and loading state inside the element. Outside, it exposes a `value` property
// and dispatches `change` when the picks change.
//
// The element keeps its value and shadow tree when moved. It holds the shared lists only while
// connected, so an element created and never attached starts no request.
//
// Read next: repository.ts (the lease), new-issue.ts (the form), and fake.ts (the fake tracker).

import { clone, collect, dispose, type Effect, h, set, signal, sub } from "stage1/lite";
import { compile } from "stage1/macro" with { type: "macro" };
import type { Lists, Repository } from "./repository.ts";

const meta = compile(`
  <fieldset @fieldset part=group>
    <legend part=legend><slot></slot></legend>
    <p @status part=status role=status tabindex=-1></p>
    <button @retry part=retry type=button hidden>Retry</button>
    <div @rows></div>
  </fieldset>
`);
const rowMeta = compile(`<label part=row><input @box type=checkbox>@name</label>`);
const view = h(meta.html);
const rowView = h(rowMeta.html);

/** The ids in a `value` attribute or a restored state. */
const parse = (ids: string | null): readonly string[] => ids?.match(/\S+/gu) ?? [];

/** A picker element: an HTMLElement with the ids it picked as its `value`. */
export interface Picker extends HTMLElement {
  value: readonly string[];
}

/**
 * The picker element's class, showing the lists of `repository`: made by a function, as the parser
 * constructs an element with no arguments.
 */
export const pickerFor = (repository: Repository): new () => Picker =>
  class extends HTMLElement {
    public static readonly formAssociated = true;
    public static readonly observedAttributes = ["value", "required", "name"];

    readonly #internals = this.attachInternals();
    readonly #value = signal<readonly string[]>([]);
    readonly #fieldset: HTMLFieldSetElement;
    readonly #status: HTMLParagraphElement;
    readonly #retry: HTMLButtonElement;
    readonly #rows: HTMLDivElement;
    #connection: [release: () => void, lists: Effect, value: Effect] | undefined;

    public constructor() {
      super();
      const shadow = this.attachShadow({ mode: "open", delegatesFocus: true });
      const refs = collect(shadow.appendChild(clone(view)), meta.p);
      this.#fieldset = refs[meta.ref.fieldset];
      this.#status = refs[meta.ref.status];
      this.#retry = refs[meta.ref.retry];
      this.#rows = refs[meta.ref.rows];
      // A pick's input event is composed: it reaches the page from the element, so the value is
      // set before it does. Its change is not: the element sends one
      this.#fieldset.oninput = () => {
        set(
          this.#value,
          Array.from(this.#rows.querySelectorAll<HTMLInputElement>(":checked"), (box) => box.value),
        );
      };
      this.#fieldset.onchange = () => {
        this.dispatchEvent(new Event("change", { bubbles: true }));
      };
      // Not delegated: a click in here reaches the page with the element as its target
      this.#retry.onclick = repository.reload;
    }

    public get value(): readonly string[] {
      return this.#value.v;
    }

    public set value(value: readonly string[]) {
      set(this.#value, value);
    }

    public connectedCallback(): void {
      // A value set before the element was defined is an own property that hides the accessor.
      // Taken over here, after an upgrade has applied the attributes: it wins, as a later one would
      if (Object.hasOwn(this, "value")) {
        const { value } = this;
        delete (this as Partial<Picker>).value;
        this.value = value;
      }
      // Keep subscriptions and the shared list lease only while attached to the page
      this.#connection = [
        repository.hold(),
        sub(repository.lists, this.#build),
        sub(this.#value, this.#check),
      ];
    }

    public disconnectedCallback(): void {
      const [release, lists, value] = this.#connection!;
      dispose(lists);
      dispose(value);
      // A move by appendChild disconnects and connects in one task: released after it, a picker
      // alone on the page keeps its load in flight instead of aborting and starting it again
      queueMicrotask(release);
    }

    // Its presence asks moveBefore to keep the element connected: it keeps what it holds, and its
    // rows stay, the focus in them
    // oxlint-disable-next-line eslint/class-methods-use-this eslint/no-empty-function
    public connectedMoveCallback(): void {}

    public attributeChangedCallback(name: string, _old: string | null, next: string | null): void {
      if (name === "value") set(this.#value, parse(next));
      else if (name === "name") this.#check(this.#value.v);
      else this.#validate();
    }

    public formResetCallback(): void {
      set(this.#value, parse(this.getAttribute("value")));
    }

    public formStateRestoreCallback(state: string): void {
      set(this.#value, parse(state));
    }

    public formDisabledCallback(disabled: boolean): void {
      this.#fieldset.disabled = disabled;
    }

    readonly #build = (lists: Lists | "loading" | "failed"): void => {
      // Retry hides as it reloads: the focus it had goes to the status that says so
      if (lists !== "failed" && this.shadowRoot!.activeElement === this.#retry) {
        this.#status.focus();
      }
      this.#retry.hidden = lists !== "failed";
      this.#rows.textContent = "";
      if (typeof lists === "string") {
        this.#status.textContent = lists === "loading" ? "Loading…" : "Could not load them.";
        return;
      }
      this.#status.textContent = "";
      for (const { id, name } of lists[this.getAttribute("from") as keyof Lists]) {
        const row = clone(rowView);
        const refs = collect(row, rowMeta.p);
        refs[rowMeta.ref.box].value = id;
        refs[rowMeta.ref.name].nodeValue = name;
        this.#rows.append(row);
      }
      this.#check(this.#value.v);
      // The landing emptied the status: the focus Retry handed it goes to the first row
      if (this.shadowRoot!.activeElement === this.#status)
        this.#rows.querySelector("input")?.focus();
    };

    readonly #check = (value: readonly string[]): void => {
      const name = this.getAttribute("name");
      const data = new FormData();
      if (name) for (const id of value) data.append(name, id);
      // The state is what formStateRestoreCallback gets back
      this.#internals.setFormValue(data, value.join(" "));
      for (const box of this.#rows.querySelectorAll("input")) {
        box.checked = value.includes(box.value);
      }
      this.#validate();
    };

    #validate(): void {
      this.#internals.setValidity(
        { valueMissing: this.hasAttribute("required") && this.#value.v.length === 0 },
        "Pick at least one.",
        this.#rows.querySelector("input") ?? undefined,
      );
    }
  };
