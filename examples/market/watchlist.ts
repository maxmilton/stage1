// The watchlist: a row per watched quote. A row is a scope that holds its quote's stream and
// paints its price, and `drop` disposes it: a new price changes the text of the row it has, and a
// removed row releases its symbol. Clicking a symbol charts it; the charted row is found through
// a Map the rows already pay for (README "Selecting a row").

import {
  clone,
  collect,
  create,
  defer,
  dispose,
  h,
  list,
  type Scope,
  scope,
  set,
  type Signal,
  sub,
} from "stage1";
import { compile } from "stage1/macro" with { type: "macro" };
import { dayChange, type Market, money, type Quote, trend } from "./market.ts";

type Row = HTMLLIElement & { item: Quote; scope: Scope };

const meta = compile(`
  <section>
    <h2>Watchlist</h2>
    <ul @list class=quotes></ul>
    <form @form>
      <label>Symbol <select @pick></select></label>
      <button>Add</button>
    </form>
  </section>
`);

const rowMeta = compile(`
  <li>
    <button @symbol></button>
    <span @name></span>
    <span>@price</span>
    <span @change></span>
    <button @remove name=remove><svg viewBox="0 0 12 12" aria-hidden=true><path d="M2 2l8 8M10 2l-8 8"/></svg></button>
  </li>
`);

const rowView = h(rowMeta.html);

export const Watchlist = (
  parent: Element,
  market: Market,
  watched: Signal<readonly Quote[]>,
  selected: Signal<Quote>,
): Scope =>
  scope(() => {
    const root = parent.appendChild(h(meta.html));
    const refs = collect(root, meta.p);
    const ul = refs[meta.ref.list];
    const pick = refs[meta.ref.pick];
    for (const quote of market.quotes) {
      const option = create("option");
      option.text = `${quote.symbol} ${quote.name}`;
      pick.add(option);
    }

    // The charted quote as last shown, not `selected.v`: a batch that writes both signals may run
    // either subscription first, and `lit` must stay the row of `charted`
    let charted: Quote | undefined;
    let lit: Row | undefined;
    const rowOf = new Map<Quote, Row>();
    const mark = (li: Row | undefined): void => {
      if (lit) lit.removeAttribute("aria-current");
      if ((lit = li)) li.setAttribute("aria-current", "true");
    };

    const rows = list(
      ul,
      "symbol",
      (quote: Quote): Row => {
        const li = clone(rowView) as Row;
        const cells = collect(li, rowMeta.p);
        const price = cells[rowMeta.ref.price];
        const change = cells[rowMeta.ref.change];
        cells[rowMeta.ref.symbol].textContent = quote.symbol;
        cells[rowMeta.ref.name].textContent = quote.name;
        cells[rowMeta.ref.remove].setAttribute("aria-label", `Remove ${quote.symbol}`);
        li.item = quote;
        li.scope = scope(() => {
          defer(quote.watch()); // first: released after the subscription below is gone
          sub(quote.price, (cents) => {
            price.nodeValue = money(cents);
            change.textContent = dayChange(cents, quote.close);
            change.className = trend(cents, quote.close);
          });
        });
        rowOf.set(quote, li);
        if (quote === charted) mark(li);
        return li;
      },
      undefined,
      (li) => {
        dispose(li.scope);
        rowOf.delete(li.item);
        if (li === lit) lit = undefined;
      },
    );
    sub(watched, rows);
    sub(selected, (quote) => {
      charted = quote;
      const li = rowOf.get(quote);
      if (li !== lit) mark(li);
    });

    // One listener for every row's buttons
    ul.onclick = (event) => {
      const button = (event.target as Element).closest("button");
      if (!button) return;
      const li = button.parentNode as Row;
      if (button.name === "remove") {
        // The focus, on the button that goes, moves to the next row's symbol, else
        // the previous row's, else the form's select
        const near = (li.nextElementSibling ?? li.previousElementSibling) as Row | null;
        set(
          watched,
          watched.v.filter((quote) => quote !== li.item),
        );
        ((near?.firstElementChild as HTMLButtonElement | null) ?? pick).focus();
      } else {
        set(selected, li.item);
      }
    };
    refs[meta.ref.form].onsubmit = (event) => {
      event.preventDefault();
      const quote = market.quotes[pick.selectedIndex];
      if (!watched.v.includes(quote)) set(watched, [...watched.v, quote]);
      set(selected, quote);
    };

    return () => {
      root.remove();
    };
  });
