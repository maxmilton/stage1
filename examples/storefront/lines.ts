// The cart lives in the browser. One subscription fills the empty list in cart.html and updates
// the total. The list handles clicks and quantity edits for every row, including new ones.

import { clone, collect, dispose, h, handleClick, list, listen, ONCLICK, sub } from "stage1/lite";
import { compile } from "stage1/macro" with { type: "macro" };
import { type Cart, type Line, MAX } from "./cart.ts";

// Without autocomplete=off, Chromium can restore an old quantity on Back without an input event.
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
/** Formats cents as dollars. For example, `money(1250)` returns "$12.50". */
const money = (cents: number): string => usd.format(cents / 100);

/** Accept positive whole numbers up to `MAX`. Clamp larger integers and ignore invalid input. */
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
  // An update from another tab creates new line objects even for unchanged products.
  // Leave the user's edit alone unless the quantity itself changed.
  if (item.quantity !== row.item.quantity) row.quantity.value = String(item.quantity);
  row.total.nodeValue = money(item.price * item.quantity);
  row.item = item;
};

/** Shows the cart and its total. The returned function restores the original HTML. */
export const CartLines = (main: Element, cart: Cart): (() => void) => {
  const heading = main.querySelector<HTMLElement>("h1")!;
  const note = main.querySelector<HTMLElement>(".needs-script")!;
  const section = main.querySelector<HTMLElement>(".cart")!;
  const lineList = section.querySelector("ul")!;
  const summary = section.querySelector(".summary")!;

  const release = cart.follow();
  // Match rows by product id, so a fresh array from storage can reuse the existing inputs.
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

  // Every input shares this handler. Its parent row holds the last line we displayed.
  lineList.oninput = (event) => {
    const field = event.target as HTMLInputElement;
    const quantity = quantityOf(field.value);
    if (quantity !== undefined) cart.setQuantity((field.parentNode as Row).item.id, quantity);
  };
  // On commit, replace invalid or out-of-range input with the quantity the cart accepted.
  lineList.onchange = (event) => {
    const field = event.target as HTMLInputElement;
    field.value = String((field.parentNode as Row).item.quantity);
  };
  lineList[ONCLICK] = (event) => {
    // Remove is the only button in a row.
    const button = (event.target as Element).closest("button");
    if (button) cart.remove((button.parentNode as Row).item.id);
  };

  const paint = sub(cart.lines, (lines) => {
    // Remember which row had focus before updating the list. If it disappears, focus the
    // same control in the nearest remaining row, or the heading when the cart is empty.
    const focused = document.activeElement;
    const holder = focused && lineList.contains(focused) ? focused.closest("li") : null;
    const at = holder ? Array.prototype.indexOf.call(lineList.children, holder) : -1;
    rows(lines);
    let cents = 0;
    for (const { price, quantity } of lines) cents += price * quantity;
    const text = lines.length === 0 ? "Your cart is empty." : `Total: ${money(cents)}`;
    // Avoid announcing the same total again when the user navigates back.
    if (summary.textContent !== text) summary.textContent = text;
    if (holder && !holder.isConnected) {
      const near = (lineList.children[at] as Element | undefined) ?? lineList.lastElementChild;
      (near?.querySelector<HTMLElement>(focused!.localName) ?? heading).focus();
    }
  });
  // The section stays on the page after unmount, so we must remove the listener ourselves.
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
