// The catalogue and a fake of its search service, in place of a server: each query answers after a
// latency fixed per query (so a later query can answer first), and chosen queries fail their first
// search. A real app passes a function of the same type that reads the body inside the load:
//
//   (query, abort) => fetch(`/search?q=${encodeURIComponent(query)}`, { signal: abort }).then((r) => r.json())

export interface Product {
  readonly id: number;
  readonly name: string;
}

/** What the typeahead calls: the products matching `query`, or a rejection (an abort included). */
export type Search = (query: string, abort: AbortSignal) => Promise<readonly Product[]>;

/** The most products one search returns. */
export const LIMIT = 8;

// prettier-ignore
export const PRODUCTS: readonly Product[] = [
  "Apple", "Apricot", "Artichoke", "Asparagus", "Aubergine", "Avocado", "Bagels", "Banana", "Basil",
  "Beetroot", "Blackberries", "Blueberries", "Broccoli", "Butter", "Cabbage", "Carrots", "Cauliflower",
  "Celery", "Cheddar", "Cherries", "Chickpeas", "Coconut", "Coffee", "Courgette", "Cranberries",
  "Cucumber", "Dates", "Eggs", "Fennel", "Figs", "Flour", "Garlic", "Ginger", "Grapefruit", "Grapes",
  "Green beans", "Honey", "Kale", "Kiwi", "Leeks", "Lemons", "Lentils", "Lettuce", "Limes", "Mango",
  "Melon", "Milk", "Mushrooms", "Oats", "Olive oil", "Onions", "Oranges", "Papaya", "Parsley", "Pasta",
  "Peaches", "Peanut butter", "Pears", "Peas", "Pecans", "Peppers", "Pineapple", "Plums", "Potatoes",
  "Pumpkin", "Radishes", "Raspberries", "Rice", "Rocket", "Spinach", "Strawberries", "Sugar",
  "Sweetcorn", "Tea", "Tomatoes", "Watermelon", "Yoghurt",
].map((name, index) => ({ id: index + 1, name }));

/**
 * The products whose name contains `query`, in any case: those it starts first, each group in
 * catalogue order, and at most `LIMIT`.
 */
export const match = (catalogue: readonly Product[], query: string): Product[] => {
  const text = query.toLowerCase();
  const starts: Product[] = [];
  const contains: Product[] = [];
  for (const product of catalogue) {
    const at = product.name.toLowerCase().indexOf(text);
    if (at === 0) starts.push(product);
    else if (at > 0) contains.push(product);
  }
  return [...starts, ...contains].slice(0, LIMIT);
};

/** The milliseconds the fake takes to answer `query`: 150 to 750, the same each time. */
export const latency = (query: string): number => {
  let hash = 0;
  for (let index = 0; index < query.length; index++) {
    hash = (hash * 31 + (query.codePointAt(index) ?? 0)) % 601;
  }
  return 150 + hash;
};

/** How a request ended. */
export type Outcome = "ok" | "failed" | "aborted";

/**
 * A search over `products` that answers after the query's latency. The first search for a query in
 * `failing` fails, and later ones answer. An abort rejects at once with the signal's reason, as
 * `fetch` does. `log` hears each request as it starts and, through what it returns, how it ended.
 */
export const fakeCatalogue = (
  products: readonly Product[],
  failing: ReadonlySet<string>,
  log: (query: string) => (outcome: Outcome) => void,
): Search => {
  const asked = new Set<string>();
  return (query, abort) => {
    const { promise, resolve, reject } = Promise.withResolvers<readonly Product[]>();
    const end = log(query);
    const fails = failing.has(query) && !asked.has(query);
    asked.add(query);
    let done = false;
    const timer = setTimeout(() => {
      done = true;
      if (fails) {
        end("failed");
        reject(new Error("service unavailable"));
      } else {
        end("ok");
        resolve(match(products, query));
      }
    }, latency(query));
    abort.addEventListener("abort", () => {
      if (done) return;
      clearTimeout(timer);
      end("aborted");
      reject(abort.reason);
    });
    return promise;
  };
};
