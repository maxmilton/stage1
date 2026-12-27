// Selecting a quote draws its recent prices immediately. Later ticks share a pending frame
// in the chart's window. The selected quote's pane holds its stream.

import {
  collect,
  defer,
  dispose,
  get,
  h,
  scheduledEffect,
  type Scope,
  scope,
  type Source,
  sub,
} from "stage1";
import { compile } from "stage1/macro" with { type: "macro" };
import { HISTORY, money, type Quote } from "./market.ts";

const WIDTH = 300;
const HEIGHT = 100;

const meta = compile(`
  <figure>
    <figcaption>@caption</figcaption>
    <div class=plot>
      <svg @svg viewBox="0 0 300 100" preserveAspectRatio=none role=img>
        <polyline @line fill=none stroke=currentColor vector-effect=non-scaling-stroke />
      </svg>
      <span>@high</span>
      <span>@low</span>
    </div>
  </figure>
`);

/**
 * Draws the quote's history as `line`, and returns the scale: its lowest and highest price. The
 * price counts too: it is the history's last, or all there is before the first arrives.
 */
const draw = (line: SVGPolylineElement, { history, price }: Quote): [low: number, high: number] => {
  let min = price.v;
  let max = min;
  for (const cents of history) {
    if (cents < min) min = cents;
    if (cents > max) max = cents;
  }
  const range = max - min || 1;
  let points = "";
  for (let index = 0; index < history.length; index++) {
    points += `${(index * WIDTH) / (HISTORY - 1)},${HEIGHT - ((history[index] - min) * HEIGHT) / range} `;
  }
  line.setAttribute("points", points);
  return [min, max];
};

export const Chart = (parent: Element, view: Window, selected: Source<Quote>): Scope =>
  scope(() => {
    const root = parent.appendChild(h(meta.html));
    const refs = collect(root, meta.p);
    const caption = refs[meta.ref.caption];
    const svg = refs[meta.ref.svg];
    const line = refs[meta.ref.line];
    const high = refs[meta.ref.high];
    const low = refs[meta.ref.low];
    // The frames of `view`, the window that shows `parent`, not the global ones: an opener's frames
    // stop while it is hidden, even with this chart on screen in another window
    const frame = view.requestAnimationFrame.bind(view);
    let pane: Scope | undefined;
    // Each selection owns its stream and scheduled painter. Replacing the selection disposes both.
    sub(selected, (quote) => {
      if (pane) dispose(pane);
      pane = scope(() => {
        defer(quote.watch());
        svg.setAttribute("aria-label", `${quote.name}, last ${HISTORY} prices`);
        // The tick, not the price: the history changes in place, and a price that comes back to
        // where it was before the frame would paint nothing
        scheduledEffect(() => {
          get(quote.ticks);
          caption.nodeValue = `${quote.symbol} ${money(quote.price.v)}`;
          const [min, max] = draw(line, quote);
          low.nodeValue = money(min);
          high.nodeValue = money(max);
        }, frame);
      });
    });
    return () => {
      root.remove();
    };
  });
