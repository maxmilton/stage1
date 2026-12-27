// A shop cart on stage1/lite. One signal stores immutable lines. One subscription gives them to
// `list`, which keeps one row per product. A second subscription calculates and paints the whole
// summary after each change because this tier has no computeds. New arrays preserve product identity,
// so `list` reuses unchanged rows. The page returns an unmount function.
//
//   const unmount = Cart(main, products, [{ product: products[0], quantity: 2 }]);

import { clone, collect, h, list, set, signal, sub } from "stage1/lite";
import { compile } from "stage1/macro" with { type: "macro" };

export interface Product {
  readonly name: string;
  /** In cents. */
  readonly price: number;
}

export interface Line {
  readonly product: Product;
  /** 1 or more: at 0 the line goes. */
  readonly quantity: number;
}

/** The total from which delivery is free, in cents. */
const FREE_DELIVERY = 5000;

const meta = compile(`
  <div class=shop>
    <section>
      <h2>Products</h2>
      <ul @shelf class=shelf></ul>
    </section>
    <section>
      <h2 @heading tabindex=-1>Your cart</h2>
      <ul @lines class=lines></ul>
      <div role=status>
        <p @empty>Your cart is empty.</p>
        <dl @summary>
          <dt>Items</dt>
          <dd>@count</dd>
          <dt>Total</dt>
          <dd>@total</dd>
        </dl>
        <p @delivery></p>
      </div>
    </section>
  </div>
`);
const shelfMeta = compile(`
  <li><span @name></span><span @price></span><button @add type=button>Add</button></li>
`);
const lineMeta = compile(`
  <li>
    <span @name></span>
    <span>@quantity</span>
    <span>@total</span>
    <button @remove type=button>Remove</button>
  </li>
`);
const shelfView = h(shelfMeta.html);
const lineView = h(lineMeta.html);

/** A cart row, with the line it shows. */
type Row = HTMLLIElement & { item: Line; quantity: Text; total: Text };

// The shop's currency, whatever the reader's locale
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
/** Cents as dollars: `money(1250)` is "$12.50". */
const money = (cents: number): string => usd.format(cents / 100);
const freeFrom = `Free delivery from ${money(FREE_DELIVERY)}`;

const paintRow = (row: Row, item: Line): void => {
  const { product, quantity } = item;
  row.item = item;
  row.quantity.nodeValue = String(quantity);
  row.total.nodeValue = money(product.price * quantity);
};

/**
 * Mounts the shop in `parent`: `products`, each with Add, and a cart that starts with `saved`.
 * Returns its unmount.
 */
export const Cart = (
  parent: Element,
  products: readonly Product[],
  saved: readonly Line[],
): (() => void) => {
  const root = parent.appendChild(h(meta.html));
  // `@name` markers from the compiled template become node references collected here.
  const refs = collect(root, meta.p);
  const shelf = refs[meta.ref.shelf];
  const heading = refs[meta.ref.heading];
  const empty = refs[meta.ref.empty];
  const lineList = refs[meta.ref.lines];
  const summary = refs[meta.ref.summary];
  const count = refs[meta.ref.count];
  const total = refs[meta.ref.total];
  const delivery = refs[meta.ref.delivery];

  const cart = signal<readonly Line[]>(saved);
  // Product identity is the row key, so a changed quantity updates the existing product row.
  sub(
    cart,
    list(
      lineList,
      "product",
      (item: Line): Row => {
        const li = clone(lineView) as Row;
        const cells = collect(li, lineMeta.p);
        const { name } = item.product;
        cells[lineMeta.ref.name].textContent = name;
        li.quantity = cells[lineMeta.ref.quantity];
        li.total = cells[lineMeta.ref.total];
        cells[lineMeta.ref.remove].setAttribute("aria-label", `Remove one ${name}`);
        paintRow(li, item);
        return li;
      },
      paintRow,
    ),
  );
  // This one callback recalculates the whole summary because lite has no computed values.
  sub(cart, (lines) => {
    let itemCount = 0;
    let totalCents = 0;
    for (const { product, quantity } of lines) {
      itemCount += quantity;
      totalCents += product.price * quantity;
    }
    count.nodeValue = String(itemCount);
    empty.hidden = itemCount > 0;
    summary.hidden = itemCount === 0;
    delivery.hidden = itemCount === 0;
    total.nodeValue = money(totalCents);
    delivery.textContent =
      totalCents < FREE_DELIVERY
        ? `${freeFrom}: ${money(FREE_DELIVERY - totalCents)} to go`
        : "Free delivery";
  });

  /** Adds `by` to a product's quantity: one new line in a new array, or no line once it is 0. */
  const change = (item: Product, by: number): void => {
    // Click handlers run outside subscriptions, so `.v` reads the latest array without tracking it.
    const current = cart.v;
    const index = current.findIndex(({ product }) => product === item);
    if (index === -1) {
      set(cart, [...current, { product: item, quantity: by }]);
      return;
    }
    const quantity = current[index].quantity + by;
    set(
      cart,
      quantity > 0 ? current.with(index, { product: item, quantity }) : current.toSpliced(index, 1),
    );
  };

  // The products never change: plain DOM, made once
  for (const item of products) {
    const { name, price } = item;
    const li = clone(shelfView);
    const cells = collect(li, shelfMeta.p);
    cells[shelfMeta.ref.name].textContent = name;
    cells[shelfMeta.ref.price].textContent = money(price);
    const button = cells[shelfMeta.ref.add];
    button.setAttribute("aria-label", `Add ${name}`);
    button.onclick = () => {
      change(item, 1);
    };
    shelf.append(li);
  }

  // One listener for every row's Remove
  lineList.onclick = (event) => {
    const button = (event.target as Element).closest("button");
    if (!button) return;
    const row = button.parentNode as Row;
    const near = row.nextElementSibling ?? row.previousElementSibling;
    const focused = row.contains(document.activeElement);
    change(row.item.product, -1);
    // A row that goes takes the focus in it: the next row's Remove gets it, else the previous row's,
    // else the heading
    if (focused && !row.parentNode) (near?.querySelector("button") ?? heading).focus();
  };

  return () => {
    root.remove();
  };
};
