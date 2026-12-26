// A stock room without the DOM: what each shelf holds, what is still due, and the receipt of a
// delivery. A receipt is one `transaction`, and each line a savepoint in it: a refused line rolls
// back alone, and when the receipt returns, the good lines are published at once. A check is the
// same receipt, thrown away, so a preview cannot disagree with what a receipt does.
//
// A receipt acquires nothing it would have to release if it failed, so it needs no `transact`.
//
// Read next: delivery.ts (a delivery being received), inventory.ts (the page), and fake.ts (the
// fake catalogue).
//
//   const room = new StockRoom([{ code: "GT-250", name: "Green tea", shelf: 24, stock: 10, due: 12 }]);
//   room.receive([{ id: 1, code: "GT-250", quantity: 6 }]); // [{ id: 1, …, refusal: "" }]

import {
  get,
  type ReadonlySignal,
  type Signal,
  signal,
  type Transaction,
  transaction,
} from "stage1";

/** A product's level: how many are on its shelf, and how many more are ordered. */
export interface Level {
  readonly stock: number;
  readonly due: number;
}

export interface Product {
  readonly code: string;
  readonly name: string;
  /** How many its shelf holds. */
  readonly shelf: number;
  readonly level: ReadonlySignal<Level>;
}

/** A product as the room opens with it. */
export type Stocked = Omit<Product, "level"> & Level;

/** A line of a delivery: `quantity` (a whole number above 0) of the product `code`. */
export interface Line {
  readonly id: number;
  readonly code: string;
  readonly quantity: number;
}

/** A line as a receipt took it: why it was refused, or "" for a line received. */
export interface Verdict extends Line {
  readonly refusal: string;
}

/** What a level is read through: a transaction (staged), or `committed`. */
export type Reader = Pick<Transaction, "get">;
export const committed: Reader = { get };

/** The space left on `product`'s shelf, read through `reader`: below 0 when it holds too many. */
export const space = (reader: Reader, product: Product): number =>
  product.shelf - reader.get(product.level).stock;

interface Shelved extends Product {
  readonly level: Signal<Level>;
}

/** Thrown to roll back what was staged: a check's whole receipt, or a refused line. */
const ROLLBACK = new Error("rolled back");

/** Takes `quantity` off what is due of `product`; returns why it cannot, or "". */
const settle = (tx: Transaction, product: Shelved, quantity: number): string => {
  const { stock, due } = tx.get(product.level);
  if (quantity > due) return `${quantity - due} more than ordered`;
  // A new record: the one tx.get gives may be the committed one
  tx.set(product.level, { stock, due: due - quantity });
  return "";
};

/** Puts `quantity` of `product` on its shelf; returns why the shelf cannot take them, or "". */
const shelve = (tx: Transaction, product: Shelved, quantity: number): string => {
  const { stock, due } = tx.get(product.level);
  tx.set(product.level, { stock: stock + quantity, due });
  const left = space(tx, product);
  return left < 0 ? `${-left} more than the shelf holds` : "";
};

export class StockRoom {
  /** What the room stocks, in the order it opened with. */
  public readonly products: readonly Product[];
  readonly #products = new Map<string, Shelved>();

  public constructor(stocked: readonly Stocked[]) {
    this.products = stocked.map(({ code, name, shelf, stock, due }) => {
      const product: Shelved = { code, name, shelf, level: signal<Level>({ stock, due }) };
      this.#products.set(code, product);
      return product;
    });
  }

  /** The product the room stocks as `code`, if any. */
  public product(code: string): Product | undefined {
    return this.#products.get(code);
  }

  /** What receiving `lines` would do, writing nothing. In a computed, follows the levels it reads. */
  public check(lines: readonly Line[]): readonly Verdict[] {
    // tx.get tracks nothing: follow every level, whichever a rule reads
    for (const { level } of this.products) get(level);
    let verdicts: readonly Verdict[] = [];
    try {
      transaction((tx) => {
        verdicts = this.#stage(tx, lines);
        throw ROLLBACK;
      });
    } catch (error) {
      if (error !== ROLLBACK) throw error;
    }
    return verdicts;
  }

  /** Receives `lines`: every line it does not refuse is published at once, in one batch. */
  public receive(lines: readonly Line[]): readonly Verdict[] {
    // Not a batch, which suits writes computed and checked before any is made. Here each step
    // judges what it staged, a line reads what the lines before it staged, a refused line rolls
    // back alone, and a check stages it all and writes nothing
    return transaction((tx) => this.#stage(tx, lines));
  }

  #stage(tx: Transaction, delivery: readonly Line[]): Verdict[] {
    return delivery.map((line) => ({ ...line, refusal: this.#take(tx, line) }));
  }

  /** Stages `line` in a savepoint of its own; returns why it was refused, or "". */
  #take(tx: Transaction, { code, quantity }: Line): string {
    const product = this.#products.get(code);
    if (!product) return "not stocked here";
    // NaN would pass every comparison below, and stock a NaN
    if (!Number.isInteger(quantity) || quantity < 1) return "no quantity";
    let refusal = "";
    try {
      // A refused line's steps are undone; the lines before it stay staged
      tx.transaction((savepoint) => {
        refusal = settle(savepoint, product, quantity);
        if (refusal === "") refusal = shelve(savepoint, product, quantity);
        if (refusal !== "") throw ROLLBACK;
      });
    } catch (error) {
      if (error !== ROLLBACK) throw error;
    }
    return refusal;
  }
}
