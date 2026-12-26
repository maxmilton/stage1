// The page: the feed's state, and three components the user mounts and disposes on their own. The
// market knows none of them; each holds the quotes it shows, so the feed connects for the first
// and disconnects after the last. The chart can move to a window of its own: it stays owned here
// (disposing the app closes the window) and is drawn there.

import {
  collect,
  defer,
  dispose,
  effect,
  get,
  h,
  listen,
  owner,
  type Scope,
  scope,
  set,
  signal,
  type Source,
  sub,
  within,
} from "stage1";
import { compile } from "stage1/macro" with { type: "macro" };
import { Chart } from "./chart.ts";
import type { Market, Quote } from "./market.ts";
import { type Holding, Positions } from "./positions.ts";
import { Watchlist } from "./watchlist.ts";

type Place = "off" | "page" | "window";

const meta = compile(`
  <div class=market>
    <h1>Market watch</h1>
    <p role=status>@status</p>
    <form @form class=show>
      <fieldset>
        <legend>Show</legend>
        <label><input @watchlist type=checkbox checked autocomplete=off> Watchlist</label>
        <label><input @positions type=checkbox checked autocomplete=off> Positions</label>
      </fieldset>
      <fieldset>
        <legend>Chart</legend>
        <label><input @off type=radio name=place value=off autocomplete=off> Off</label>
        <label><input @page type=radio name=place value=page autocomplete=off> On this page</label>
        <label><input @window type=radio name=place value=window autocomplete=off> In a window</label>
      </fieldset>
    </form>
    <div class=panels><div @left></div><div @right></div></div>
    <div @bottom></div>
    <p role=alert>@note</p>
  </div>
`);

/**
 * The chart in a window of its own: owned by the caller's owner, drawn in the window's document.
 * Undefined when the browser blocks the window.
 */
const ChartWindow = (
  opener: Window,
  selected: Source<Quote>,
  closed: () => void,
): Scope | undefined => {
  const win = opener.open("", "", "popup,width=480,height=320");
  if (!win) return undefined;
  return scope(() => {
    const doc = win.document;
    doc.documentElement.lang = opener.document.documentElement.lang;
    doc.title = "Chart, Market watch";
    // The page's styles as text: a link would have to load again, in a page at about:blank
    const style = doc.head.appendChild(doc.createElement("style"));
    for (const { cssRules } of opener.document.styleSheets) {
      for (const { cssText } of cssRules) style.append(cssText);
    }
    Chart(doc.body, win, selected);
    defer(() => {
      win.close();
    });
    // After the close above, so removed before it runs: that close is not the user's
    defer(listen(win, "pagehide", closed));
  });
};

export const App = (parent: Element, market: Market, holdings: readonly Holding[]): Scope =>
  scope(() => {
    const app = owner() as Scope;
    const root = parent.appendChild(h(meta.html));
    const refs = collect(root, meta.p);
    const status = refs[meta.ref.status];
    const note = refs[meta.ref.note];
    const opener = parent.ownerDocument.defaultView as Window;
    const radios: Record<Place, HTMLInputElement> = {
      off: refs[meta.ref.off],
      page: refs[meta.ref.page],
      window: refs[meta.ref.window],
    };

    const watched = signal<readonly Quote[]>(market.quotes.slice(0, 4));
    const selected = signal(market.quotes[0]);
    const place = signal<Place>("page");

    effect(() => {
      const opened = `connections opened: ${get(market.connections)}`;
      status.nodeValue = get(market.connected)
        ? `Connected, streaming ${get(market.streaming)} of ${market.quotes.length} symbols (${opened})`
        : `Disconnected (${opened})`;
    });

    // A checkbox is all the state a component's presence needs. Its handler runs with no owner, so
    // the component is made `within` the app's
    const toggle = (box: HTMLInputElement, mount: () => Scope): void => {
      let component = box.checked ? mount() : undefined;
      box.onchange = () => {
        if (box.checked) component = within(app, mount);
        else if (component) dispose(component);
      };
    };
    toggle(refs[meta.ref.watchlist], () =>
      Watchlist(refs[meta.ref.left], market, watched, selected),
    );
    toggle(refs[meta.ref.positions], () => Positions(refs[meta.ref.right], holdings));

    // The chart's place has two writers, its radios and its window: a signal, and the subscription
    // owns the chart wherever it is
    let chart: Scope | undefined;
    // Where the chart is shown, for a window the browser blocks: it stays there
    let shown: Place = "page";
    sub(place, (where) => {
      radios[where].checked = true;
      let next: Scope | undefined;
      if (where === "page") next = Chart(refs[meta.ref.bottom], opener, selected);
      else if (where === "window") {
        next = ChartWindow(opener, selected, () => {
          set(place, "page");
        });
        if (!next) {
          note.nodeValue = `The browser blocked the window: the chart stays ${shown === "off" ? "off" : "on this page"}.`;
          set(place, shown); // calls this again once it returns
          return;
        }
      }
      // After the next one is made: a quote both hold is handed over, not restarted
      if (chart) dispose(chart);
      chart = next;
      shown = where;
    });
    refs[meta.ref.form].onchange = (event) => {
      const input = event.target as HTMLInputElement;
      if (input.name === "place") {
        note.nodeValue = "";
        set(place, input.value as Place);
      }
    };

    return () => {
      root.remove();
    };
  });
