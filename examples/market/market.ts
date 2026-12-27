// The market, without the DOM: one connection to the feed and one stream per symbol, each a lease.
// A consumer holds what it shows (`defer(quote.watch())` in its own owner), so the connection is
// open while any symbol is watched, each symbol is subscribed once however many consumers watch
// it, and nothing here knows who they are. What outlives the streams is in stable signals: a new
// holder shows a quote's last price at once.
//
// Read next: watchlist.ts, positions.ts, and chart.ts, which hold quotes, then app.ts (the page) and
// feed.ts (the fake exchange).

import { batch, type Lease, lease, type ReadonlySignal, set, signal } from "stage1";
import type { Feed, Listing } from "./feed.ts";

/** Prices received that a quote keeps for its chart. */
export const HISTORY = 60;

export interface Quote extends Listing {
  /** The last price received, in cents; the previous close until then. */
  readonly price: ReadonlySignal<number>;
  /** Counts the prices received: `history` changes in place. */
  readonly ticks: ReadonlySignal<number>;
  /** The stream's last prices, oldest first; empty while no one watches. */
  readonly history: readonly number[];
  /** Streams the symbol until the returned release (one per acquisition). */
  readonly watch: Lease;
}

export interface Market {
  readonly quotes: readonly Quote[];
  /** Whether the connection is open. */
  readonly connected: ReadonlySignal<boolean>;
  /** Connections opened so far. */
  readonly connections: ReadonlySignal<number>;
  /** Symbols subscribed now. */
  readonly streaming: ReadonlySignal<number>;
}

export const createMarket = (catalogue: readonly Listing[], connect: () => Feed): Market => {
  const connected = signal(false);
  const connections = signal(0);
  const streaming = signal(0);
  // Every symbol lease acquires this shared connection lease
  let feed: Feed;
  const hold = lease(() => {
    feed = connect();
    set(connected, true);
    set(connections, connections.v + 1);
    return () => {
      feed.close();
      set(connected, false);
    };
  });
  const quotes = catalogue.map((listing): Quote => {
    const price = signal(listing.close);
    const ticks = signal(0);
    const history: number[] = [];
    // The first consumer opens one symbol stream; later consumers share it until the last releases
    const watch = lease(() => {
      const release = hold();
      const unsubscribe = feed.subscribe(listing.symbol, (next) => {
        if (history.push(next) > HISTORY) history.shift();
        set(ticks, ticks.v + 1);
        set(price, next);
      });
      set(streaming, streaming.v + 1);
      // An observer can watch the same symbol again as soon as the count falls.
      return () => {
        batch(() => {
          history.length = 0;
          unsubscribe();
          release();
          set(streaming, streaming.v - 1);
        });
      };
    });
    return { ...listing, price, ticks, history, watch };
  });
  return { quotes, connected, connections, streaming };
};

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const percent = new Intl.NumberFormat("en-US", {
  style: "percent",
  minimumFractionDigits: 2,
  signDisplay: "exceptZero",
});

/** Cents as dollars: `money(10250)` is "$102.50". */
export const money = (cents: number): string => usd.format(cents / 100);

const TRENDS = ["down", "", "up"] as const;

/** Whether `price` is below, at, or above `close`: a class for its colour. */
export const trend = (price: number, close: number): (typeof TRENDS)[number] =>
  TRENDS[Math.sign(price - close) + 1];

/** The change from `close` to `price`, as a signed percentage: "+1.25%". */
export const dayChange = (price: number, close: number): string =>
  percent.format((price - close) / close);
