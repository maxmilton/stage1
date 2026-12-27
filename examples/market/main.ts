// The chart, watchlist and positions are independently mounted over one shared market model.
import { dispose } from "stage1";
import { App } from "./app.ts";
import { LISTINGS, simulatedFeed } from "./feed.ts";
import { createMarket } from "./market.ts";
import type { Holding } from "./positions.ts";

const market = createMarket(LISTINGS, simulatedFeed(LISTINGS, 20_261_206, 500));
const SHARES: Readonly<Record<string, number>> = { ALDR: 40, EMBR: 12, FJRD: 5 };
const holdings: Holding[] = market.quotes
  .filter(({ symbol }) => symbol in SHARES)
  .map((quote) => ({ quote, shares: SHARES[quote.symbol] }));

const app = App(document.querySelector("main")!, market, holdings);
// Leaving the page for good disposes the app, which closes the chart's window: it would stay open,
// frozen. One kept in the back/forward cache keeps its window
window.onpagehide = (event) => {
  if (!event.persisted) dispose(app);
};
