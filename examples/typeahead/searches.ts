// Search as you type, without the DOM. One effect follows the text. Each run waits for a pause in
// typing, then searches; before the next run, its cleanup drops whatever it began. So a text typed
// over asks for nothing, a search the text has moved on from is aborted, and only the latest lands.
// It is the recipe of README "Async data" with a pause in front. typeahead.ts shows the outcomes.
//
// Read next: typeahead.ts (the box and its list), then catalogue.ts (the fake server).
//
//   searches(query, search, { begin, land, fail }); // under the owner that shows them

import { effect, get, type Source } from "stage1";
import type { Product, Search } from "./catalogue.ts";

/** How long typing must pause before a search starts, in milliseconds. */
export const PAUSE = 250;

export interface Handlers {
  /** The text changed: called at once, with "" too. In the effect: it must `get` no signal. */
  readonly begin: (text: string) => void;
  /** The search for the latest text found `hits`. */
  readonly land: (hits: readonly Product[]) => void;
  /** The search for the latest text failed. */
  readonly fail: (error: unknown) => void;
}

/** Searches for each text of `query` but "", until the caller's owner is disposed. */
export const searches = (
  query: Source<string>,
  search: Search,
  { begin, land, fail }: Handlers,
): void => {
  effect(() => {
    const text = get(query);
    begin(text);
    if (text === "") return undefined;
    // This run is the current one, and its search has not settled
    let live = true;
    const ok = (hits: readonly Product[]): void => {
      if (live) {
        live = false;
        land(hits);
      }
    };
    // A dropped search rejects too, with an AbortError: `live` is false by then
    const err = (error: unknown): void => {
      if (live) {
        live = false;
        fail(error);
      }
    };
    let controller: AbortController | undefined;
    const timer = setTimeout(() => {
      controller = new AbortController();
      // The timer runs outside the effect, so nothing `search` reads is followed: no `untracked`
      try {
        // Not .catch(err), which would also take an error thrown by `land` for the search's
        search(text, controller.signal).then(ok, err);
      } catch (error) {
        err(error);
      }
    }, PAUSE);
    // Before the next run (a keystroke, a retry) and on disposal
    return () => {
      if (live) {
        live = false;
        clearTimeout(timer);
        controller?.abort();
      }
    };
  });
};
