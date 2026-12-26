// The shop's cart, without the DOM: one signal of immutable lines, kept in localStorage and in step
// with the shop's other tabs. A line keeps the name and price its product showed when it was added,
// as the cart page has no catalogue.

import { type Lease, lease, listen, type ReadonlySignal, set, signal, sub } from "stage1/lite";

export interface Product {
  /** Its element's id on the shop page. */
  readonly id: string;
  readonly name: string;
  /** In cents. */
  readonly price: number;
}

export interface Line extends Product {
  /** A whole number from 1 to `MAX`. */
  readonly quantity: number;
}

export interface Cart {
  /** In the order their products were first added; none until the first follow reads storage. */
  readonly lines: ReadonlySignal<readonly Line[]>;
  /** One more of `product`: a new line at the end, or one more on its line, up to `MAX`. */
  readonly add: (product: Product) => void;
  readonly setQuantity: (id: string, quantity: number) => void;
  readonly remove: (id: string) => void;
  /**
   * Follows storage, and so the other tabs and pages, until the returned release (one per
   * acquisition). An island follows before it reads or changes the cart.
   */
  readonly follow: Lease;
}

/** localStorage, read when used: a browser blocking site data throws then. */
export type StorageAccess = () => Pick<Storage, "getItem" | "setItem">;

/** The most of one product a line holds. */
export const MAX = 99;

// Prefixed: all the pages of an origin share localStorage (the gallery's other examples too)
const KEY = "storefront:cart";

const atLeast = (value: unknown, min: number): value is number =>
  Number.isInteger(value) && (value as number) >= min;

/**
 * The lines `storage` keeps that it can read: another tab, an older shop, or a hand edit may have
 * stored anything. A product's first line is kept, as the list keys its rows by product.
 */
const load = (storage: StorageAccess): readonly Line[] => {
  let stored: unknown;
  try {
    stored = JSON.parse(storage().getItem(KEY) ?? "[]");
  } catch {
    return []; // not JSON, or storage blocked
  }
  if (!Array.isArray(stored)) return [];
  const ids = new Set<string>();
  const lines: Line[] = [];
  for (const entry of stored) {
    const { id, name, price, quantity } = (entry ?? {}) as Partial<Record<keyof Line, unknown>>;
    if (
      typeof id === "string"
      && !ids.has(id)
      && typeof name === "string"
      && atLeast(price, 0)
      && atLeast(quantity, 1)
    ) {
      ids.add(id);
      lines.push({ id, name, price, quantity: Math.min(quantity, MAX) });
    }
  }
  return lines;
};

/** How many items `lines` hold, in words: "1 item", "3 items". */
export const itemsIn = (lines: readonly Line[]): string => {
  let items = 0;
  for (const { quantity } of lines) items += quantity;
  return items === 1 ? "1 item" : `${items} items`;
};

/** The cart `storage` keeps. It reads nothing until followed. */
export const createCart = (storage: StorageAccess): Cart => {
  const lines = signal<readonly Line[]>([]);
  // What storage holds, as last read or written: never written back, so nothing is written before
  // the first change (data it could not read stays until then)
  let stored = lines.v;
  sub(lines, (next) => {
    if (next === stored) return;
    stored = next;
    try {
      storage().setItem(KEY, JSON.stringify(next));
    } catch {
      // Full, or blocked: the cart still works until the page is left
    }
  });
  const reload = (): void => {
    set(lines, (stored = load(storage)));
  };
  const indexOf = (id: string): number => lines.v.findIndex((line) => line.id === id);

  return {
    lines,
    add: (product) => {
      const index = indexOf(product.id);
      set(
        lines,
        index === -1
          ? [...lines.v, { ...product, quantity: 1 }]
          : lines.v.with(index, {
              ...product,
              quantity: Math.min(lines.v[index].quantity + 1, MAX),
            }),
      );
    },
    setQuantity: (id, quantity) => {
      const index = indexOf(id);
      if (index !== -1) set(lines, lines.v.with(index, { ...lines.v[index], quantity }));
    },
    remove: (id) => {
      set(
        lines,
        lines.v.filter((line) => line.id !== id),
      );
    },
    // One listener of each however many islands follow. The first follower reads storage: what
    // changed while nothing followed shows. A page shown again from the back/forward cache reads
    // it again, as a browser need not give it the storage events it missed (Chromium does)
    follow: lease(() => {
      reload();
      const stopStorage = listen(window, "storage", (event) => {
        // Another tab changed the cart, or cleared the storage
        if (event.key === KEY || event.key === null) reload();
      });
      const stopShow = listen(window, "pageshow", (event) => {
        if (event.persisted) reload();
      });
      return () => {
        stopStorage();
        stopShow();
      };
    }),
  };
};
