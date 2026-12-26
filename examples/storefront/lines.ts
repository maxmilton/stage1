// The cart page's lines and total. The cart is kept in the browser, so the server cannot write
// them: this island fills the list the server left empty. One subscription paints the rows and the
// summary. The rows' inputs and clicks have one handler each, on the list, not one per row.

import { clone, collect, dispose, h, handleClick, list, listen, ONCLICK, sub } from "stage1/lite";
import { compile } from "stage1/macro" with { type: "macro" };
import { type Cart, type Line, MAX } from "./cart.ts";

// autocomplete=off: going Back, Chromium refills the fields a script made, with no input event
const lineMeta = compile(`
  <li>
    <a @name></a>
    <input @quantity type=number min=1 max=99 required autocomplete=off>
    <span>@total</span>
    <button @remove type=button>Remove</button>
  </li>
`);
const lineView = h(lineMeta.html);

type Row = HTMLLIElement & {
  item: Line;
  product: HTMLAnchorElement;
  quantity: HTMLInputElement;
  total: Text;
  removeButton: HTMLButtonElement;
};

// The shop's currency, whatever the reader's locale
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
/** Cents as dollars: `money(1250)` is "$12.50". */
const money = (cents: number): string => usd.format(cents / 100);

/**
 * The quantity a field's `text` asks for, more than `MAX` counting as `MAX`, or `undefined` for
 * text that asks for none (empty, 0, negative, fractional, or not a number).
 */
const quantityOf = (text: string): number | undefined => {
  const quantity = Number(text);
  return Number.isInteger(quantity) && quantity > 0 ? Math.min(quantity, MAX) : undefined;
};

const nameRow = (row: Row, name: string): void => {
  row.product.textContent = name;
  row.quantity.setAttribute("aria-label", `Quantity of ${name}`);
  row.removeButton.setAttribute("aria-label", `Remove ${name}`);
};

const paintRow = (row: Row, item: Line): void => {
  if (item.name !== row.item.name) nameRow(row, item.name);
  // Only a quantity that changed: a reload from another tab makes every line new, and must leave
  // a field being typed in alone
  if (item.quantity !== row.item.quantity) row.quantity.value = String(item.quantity);
  row.total.nodeValue = money(item.price * item.quantity);
  row.item = item;
};

/**
 * Shows `cart`'s lines and total in the cart page's `main`. Returns its unmount, which leaves
 * `main` as it was sent.
 */
export const CartLines = (main: Element, cart: Cart): (() => void) => {
  const heading = main.querySelector<HTMLElement>("h1")!;
  const note = main.querySelector<HTMLElement>(".needs-script")!;
  const section = main.querySelector<HTMLElement>(".cart")!;
  const lineList = section.querySelector("ul")!;
  const summary = section.querySelector(".summary")!;

  const release = cart.follow();
  const rows = list(
    lineList,
    "id",
    (item: Line): Row => {
      const { id, name } = item;
      const li = clone(lineView) as Row;
      const cells = collect(li, lineMeta.p);
      li.product = cells[lineMeta.ref.name];
      li.product.href = `./#${id}`;
      li.quantity = cells[lineMeta.ref.quantity];
      li.removeButton = cells[lineMeta.ref.remove];
      nameRow(li, name);
      li.quantity.value = String(item.quantity);
      li.total = cells[lineMeta.ref.total];
      li.total.nodeValue = money(item.price * item.quantity);
      li.item = item;
      return li;
    },
    paintRow,
  );

  // A row's `item` is its line, as last painted
  lineList.oninput = (event) => {
    const field = event.target as HTMLInputElement;
    // Text that asks for no quantity (the field is then :invalid) changes nothing
    const quantity = quantityOf(field.value);
    if (quantity !== undefined) cart.setQuantity((field.parentNode as Row).item.id, quantity);
  };
  // Left, a field shows its line's quantity again
  lineList.onchange = (event) => {
    const field = event.target as HTMLInputElement;
    field.value = String((field.parentNode as Row).item.quantity);
  };
  lineList[ONCLICK] = (event) => {
    // Remove is a row's one button
    const button = (event.target as Element).closest("button");
    if (button) cart.remove((button.parentNode as Row).item.id);
  };

  const paint = sub(cart.lines, (lines) => {
    // The focus in a row that goes moves to the same control in the row then in its place, else
    // in the last row, else to the heading
    const focused = document.activeElement;
    const holder = focused && lineList.contains(focused) ? focused.closest("li") : null;
    const at = holder ? Array.prototype.indexOf.call(lineList.children, holder) : -1;
    rows(lines);
    let cents = 0;
    for (const { price, quantity } of lines) cents += price * quantity;
    const text = lines.length === 0 ? "Your cart is empty." : `Total: ${money(cents)}`;
    // A status is read out at each write: a reload that changed nothing (Back) writes nothing
    if (summary.textContent !== text) summary.textContent = text;
    if (holder && !holder.isConnected) {
      const near = (lineList.children[at] as Element | undefined) ?? lineList.lastElementChild;
      (near?.querySelector<HTMLElement>(focused!.localName) ?? heading).focus();
    }
  });
  // On the server's HTML, which outlives the island, so the unmount removes it
  // oxlint-disable-next-line typescript/strict-void-return -- listen ignores what it returns
  const unlisten = listen(section, "click", handleClick);
  note.hidden = true;
  section.hidden = false;
  return () => {
    unlisten();
    dispose(paint);
    // The list's handlers stay: emptied, it holds no row for an event to come from
    lineList.replaceChildren();
    summary.textContent = "";
    section.hidden = true;
    note.hidden = false;
    release();
  };
};
