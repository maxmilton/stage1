// Inventory shows one stock row per product and a delivery draft. Each row follows its product's
// level. Receiving or cancelling a draft disposes it and mounts the next numbered draft.
//
//   Inventory(main, new StockRoom(stocked), lookup);

import {
  clone,
  collect,
  dispose,
  effect,
  get,
  h,
  type Scope,
  scope,
  set,
  signal,
  sub,
} from "stage1";
import { compile } from "stage1/macro" with { type: "macro" };
import { Delivery, lines, type Lookup } from "./delivery.ts";
import { committed, space, type StockRoom, type Verdict } from "./stock.ts";

const meta = compile(`
  <div class=inventory>
    <h2>Stock</h2>
    <table aria-label=Stock>
      <thead><tr><th scope=col>Code</th><th scope=col>Product</th><th scope=col>On the shelf</th><th scope=col>Space</th><th scope=col>Due</th></tr></thead>
      <tbody @stock></tbody>
    </table>
    <h2 @heading tabindex=-1></h2>
    <p @note role=status></p>
    <div @delivery></div>
  </div>
`);
const stockMeta = compile(
  "<tr><th @code scope=row></th><td @name></td><td>@stock</td><td>@space</td><td>@due</td></tr>",
);

const stockView = h(stockMeta.html);

/** What a receipt did, said once it is published. */
const receipt = (verdicts: readonly Verdict[]): string => {
  const refused = verdicts.filter(({ refusal }) => refusal !== "");
  const received = `Received ${lines(verdicts.length - refused.length)}.`;
  if (refused.length === 0) return received;
  const why = refused.map(({ code, quantity, refusal }) => `${code} × ${quantity} (${refusal})`);
  return `${received} Refused ${why.join(", ")}.`;
};

/** The stock of `room` in `parent`, and a delivery to receive, its codes looked up with `lookup`. */
export const Inventory = (parent: Element, room: StockRoom, lookup: Lookup): Scope =>
  scope(() => {
    const root = parent.appendChild(h(meta.html));
    const refs = collect(root, meta.p);
    const heading = refs[meta.ref.heading];
    const note = refs[meta.ref.note];

    // The products never change: plain DOM, made once, and an effect per row for its level
    for (const product of room.products) {
      const tr = clone(stockView);
      const cells = collect(tr, stockMeta.p);
      cells[stockMeta.ref.code].textContent = product.code;
      cells[stockMeta.ref.name].textContent = product.name;
      effect(() => {
        const { stock, due } = get(product.level);
        cells[stockMeta.ref.stock].nodeValue = String(stock);
        // The receipt judges a shelf by the same reader, through what it staged
        cells[stockMeta.ref.space].nodeValue = String(space(committed, product));
        cells[stockMeta.ref.due].nodeValue = String(due);
      });
      refs[meta.ref.stock].append(tr);
    }

    // A delivery's number names its draft: the next number disposes the draft and makes a new one
    const number = signal(1);
    let delivery: Scope | undefined;
    sub(number, (current) => {
      if (delivery) dispose(delivery);
      heading.textContent = `Delivery ${current}`;
      delivery = Delivery(refs[meta.ref.delivery], room, lookup, (verdicts) => {
        note.textContent =
          verdicts === undefined
            ? `Delivery ${current} cancelled: nothing received.`
            : `Delivery ${current}: ${receipt(verdicts)}`;
        set(number, current + 1);
        // The button pressed went with its draft
        heading.focus();
      });
    });

    return () => {
      root.remove();
    };
  });
