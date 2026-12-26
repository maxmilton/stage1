// The Fake exchange: stands in for a market data socket. While a connection is open, every
// `interval` ms each listing's price takes a seeded random step, and each subscriber hears its
// own symbol's, after the last RECENT of them at once. Prices are in cents and persist across
// connections.

export interface Listing {
  readonly symbol: string;
  readonly name: string;
  /** The previous close, in cents. */
  readonly close: number;
}

export const LISTINGS: readonly Listing[] = [
  { symbol: "ALDR", name: "Alder Mills", close: 10_250 },
  { symbol: "BRGT", name: "Brightline Rail", close: 4310 },
  { symbol: "CEDR", name: "Cedar Foods", close: 2875 },
  { symbol: "DUNE", name: "Dune Solar", close: 15_120 },
  { symbol: "EMBR", name: "Ember Ceramics", close: 31_440 },
  { symbol: "FJRD", name: "Fjord Shipping", close: 52_990 },
  { symbol: "GRNT", name: "Granite Works", close: 22_705 },
  { symbol: "HRBR", name: "Harbor Telecom", close: 8460 },
];

/** The prices a new subscriber hears first. */
const RECENT = 60;

/** One open connection. */
export interface Feed {
  /**
   * Calls `onPrice` with the last prices of `symbol`, oldest first, then with each new one until
   * unsubscribed; one per symbol.
   */
  subscribe: (symbol: string, onPrice: (price: number) => void) => () => void;
  close: () => void;
}

/** Returns the connect function of a simulated exchange; the same seed replays the same prices. */
export const simulatedFeed = (
  listings: readonly Listing[],
  seed: number,
  interval: number,
): (() => Feed) => {
  // Park and Miller's minimal standard generator: seed in 1 to 2^31 - 2
  let state = seed;
  const random = (): number => {
    state = (state * 16_807) % 2_147_483_647;
    return state / 2_147_483_647;
  };
  /** The price after `price`: up to 0.4% either way, at least a cent, never below one. */
  const move = (price: number): number => {
    const step = Math.round(price * 0.004 * (random() * 2 - 1)) || (random() < 0.5 ? -1 : 1);
    return Math.max(1, price + step);
  };
  /** Each symbol's last prices, oldest first: the day opened before anyone subscribed. */
  const recent = new Map(
    listings.map(({ symbol, close }) => {
      const prices = [close];
      while (prices.length < RECENT) prices.push(move(prices.at(-1)!));
      return [symbol, prices];
    }),
  );
  return () => {
    const subscribers = new Map<string, (price: number) => void>();
    const timer = setInterval(() => {
      for (const [symbol, prices] of recent) {
        const price = move(prices.at(-1)!);
        prices.push(price);
        prices.shift();
        subscribers.get(symbol)?.(price);
      }
    }, interval);
    return {
      subscribe: (symbol, onPrice) => {
        subscribers.set(symbol, onPrice);
        for (const price of recent.get(symbol)!) onPrice(price);
        return () => {
          subscribers.delete(symbol);
        };
      },
      close: () => {
        clearInterval(timer);
      },
    };
  };
};
