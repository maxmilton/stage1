// The current URL hash selects one page. When it changes, the reader disposes that page's scope,
// including its DOM and loads, then builds the new page in a fresh scope. Refresh and Retry start a
// new load within the current page, which keeps its last successful value while the request runs.
//
// Read next: route.ts, feed.ts and stories.ts (a list), item.ts, user.ts, parts.ts,
// api.ts (what is asked of the server), and fake.ts (the fake one).
//
//   const hash = signal(location.hash);
//   window.onhashchange = () => {
//     set(hash, location.hash);
//   };
//   App(main, api, hash);

import { collect, defer, dispose, h, type Scope, scope, type Source, sub } from "stage1";
import { compile } from "stage1/macro" with { type: "macro" };
import type { Api } from "./api.ts";
import { FeedPage } from "./feed.ts";
import { ItemPage } from "./item.ts";
import { parseRoute } from "./route.ts";
import { UserPage } from "./user.ts";

const meta = compile("<section><h1 @heading tabindex=-1></h1></section>");

const MissingPage = (section: Element, heading: HTMLElement): void => {
  heading.textContent = "Page not found";
  section.append(h('<a href="#/">Top stories</a>'));
};

/** The reader, in `main`: the page that `hash` names, made anew whenever it changes. */
export const App = (main: Element, api: Api, hash: Source<string>): Scope =>
  scope(() => {
    let page: Scope | undefined;
    sub(hash, (next) => {
      const moved = page !== undefined;
      if (page) dispose(page);
      page = scope(() => {
        const section = main.appendChild(h(meta.html));
        defer(() => {
          section.remove();
        });
        const heading = collect(section, meta.p)[meta.ref.heading];
        const route = parseRoute(next);
        if (route.kind === "feed") FeedPage(section, heading, api, route.feed, route.page);
        else if (route.kind === "item") ItemPage(section, heading, api, route.id);
        else if (route.kind === "user") UserPage(section, heading, api, route.name, route.page);
        else MissingPage(section, heading);
        // Moved by a link or Back: reading, and Tab, start at the new page
        if (moved) heading.focus();
      });
    });
  });
