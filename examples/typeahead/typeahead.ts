// A product search box with keyboard and pointer selection. `query` is the only signal because
// searches.ts follows text changes. The list's open state and highlighted row are ordinary local
// variables because these handlers, not other reactive work, use them. Results stay visible while
// a new search runs, and a failed request can be retried without changing the query.
//
//   const typeahead = Typeahead(main, search, (product) => { … });
//   dispose(typeahead); // aborts the search in flight and removes the typeahead

import { collect, h, list, type Scope, scope, set, signal, trigger } from "stage1";
import { compile } from "stage1/macro" with { type: "macro" };
import type { Product, Search } from "./catalogue.ts";
import { searches } from "./searches.ts";

const NONE: readonly Product[] = [];

/** An option, with the product it shows. */
type Row = HTMLLIElement & { item: Product };

// Focus stays in the input. aria-activedescendant names the highlighted option instead of moving
// focus into the listbox.
const meta = compile(`
  <div class=typeahead>
    <label>Add a product <input @input role=combobox aria-autocomplete=list aria-expanded=false autocomplete=off></label>
    <ul @listbox role=listbox aria-label=Products hidden></ul>
    <p role=status>@status</p>
    <button @retry type=button hidden>Retry</button>
  </div>
`);

/** Keeps the focus where it is: a press that would move it out of the box. */
const keepFocus = (event: MouseEvent): void => {
  event.preventDefault();
};

// Names the listbox and options of each typeahead on the page apart
let typeaheads = 0;

export const Typeahead = (
  parent: Element,
  search: Search,
  choose: (product: Product) => void,
): Scope =>
  scope(() => {
    const root = parent.appendChild(h(meta.html));
    const refs = collect(root, meta.p);
    const input = refs[meta.ref.input];
    const listbox = refs[meta.ref.listbox];
    const status = refs[meta.ref.status];
    const retry = refs[meta.ref.retry];
    const name = `typeahead-${++typeaheads}`;
    listbox.id = name;
    input.setAttribute("aria-controls", name);

    // The box's text, trimmed: what the searches follow
    const query = signal("");
    // Whether the listbox may show: typing and the arrows open it; Escape, a choice, and leaving the
    // box close it. It shows only with hits
    let open = false;
    // The active option's row
    let lit: Row | undefined;

    const light = (li: Row | undefined): void => {
      lit?.removeAttribute("aria-selected");
      lit = li;
      if (li) {
        li.setAttribute("aria-selected", "true");
        input.setAttribute("aria-activedescendant", li.id);
      } else {
        input.removeAttribute("aria-activedescendant");
      }
    };
    const expand = (): void => {
      const expanded = open && listbox.hasChildNodes();
      listbox.hidden = !expanded;
      input.setAttribute("aria-expanded", String(expanded));
    };
    const close = (): void => {
      open = false;
      light(undefined);
      expand();
    };

    const paint = (li: Row, product: Product): void => {
      li.item = product;
      li.textContent = product.name;
    };
    const rows = list(
      listbox,
      "id",
      (product: Product) => {
        const li = document.createElement("li") as Row;
        li.id = `${name}-${product.id}`;
        li.setAttribute("role", "option");
        paint(li, product);
        return li;
      },
      // A product a later search returns again is a new object with the same id: its row is kept
      paint,
    );
    const display = (hits: readonly Product[]): void => {
      rows(hits);
      // Its product left the hits: the row, out of the DOM, is let go
      if (lit && !lit.parentNode) light(undefined);
      expand();
    };
    const say = (text: string, failed = false): void => {
      status.nodeValue = text;
      retry.hidden = !failed;
    };

    searches(query, search, {
      begin: (text) => {
        root.classList.toggle("loading", text !== "");
        say("");
        // The hits of the last text stay until the next land, unless there is nothing to find
        if (text === "") display(NONE);
      },
      land: (hits) => {
        root.classList.remove("loading");
        display(hits);
        say(hits.length === 1 ? "1 product" : `${hits.length === 0 ? "No" : hits.length} products`);
      },
      fail: (error) => {
        root.classList.remove("loading");
        say(`Search failed: ${error instanceof Error ? error.message : String(error)}`, true);
      },
    });

    const pick = ({ item }: Row): void => {
      close();
      input.value = "";
      set(query, "");
      // Last: it may dispose this typeahead
      choose(item);
    };

    input.oninput = () => {
      open = true;
      // The highlight was for the last text
      light(undefined);
      set(query, input.value.trim());
      expand();
    };
    input.onkeydown = (event) => {
      // An IME uses these keys while it composes
      if (event.isComposing) return;
      const { key } = event;
      if (key === "ArrowDown" || key === "ArrowUp") {
        if (!listbox.hasChildNodes()) return;
        // Keeps the caret where it is
        event.preventDefault();
        // Wraps; with no active row, Down goes to the first and Up to the last
        const next =
          key === "ArrowDown"
            ? (lit?.nextElementSibling ?? listbox.firstElementChild)
            : (lit?.previousElementSibling ?? listbox.lastElementChild);
        light(next as Row);
        open = true;
        expand();
      } else if (key === "Enter") {
        if (lit) {
          event.preventDefault();
          pick(lit);
        }
      } else if (key === "Escape") {
        if (!listbox.hidden) close();
        else if (input.value !== "") {
          input.value = "";
          set(query, "");
        }
      }
    };
    input.onblur = close;
    // Keeps the focus in the input when an option or Retry is pressed: the blur would close the
    // listbox, and the click would then land where it no longer is
    listbox.onmousedown = keepFocus;
    retry.onmousedown = keepFocus;
    listbox.onclick = (event) => {
      const li = (event.target as Element).closest("li");
      // Not an li above the listbox: the typeahead may sit in a list of its own
      if (li?.parentNode === listbox) pick(li as Row);
    };
    retry.onclick = () => {
      // Before the button hides: from the keyboard, it has the focus
      input.focus();
      open = true;
      // The same text again: the effect runs again as for a new one
      trigger(query);
      expand();
    };

    return () => {
      root.remove();
    };
  });
