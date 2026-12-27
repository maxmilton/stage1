// Positions shows current values and their change since the last close. It holds a stream for every
// holding while mounted, even when no other view watches that symbol. One effect reads all prices
// and updates the rows because the holdings themselves do not change.

import { clone, collect, defer, effect, get, h, type Scope, scope } from "stage1";
import { compile } from "stage1/macro" with { type: "macro" };
import { dayChange, money, type Quote, trend } from "./market.ts";

export interface Holding {
  readonly quote: Quote;
  readonly shares: number;
}

const meta = compile(`
  <section>
    <h2>Positions</h2>
    <table>
      <thead><tr><th scope=col>Symbol</th><th scope=col>Shares</th><th scope=col>Value</th></tr></thead>
      <tbody @body></tbody>
      <tfoot>
        <tr><th scope=row colspan=2>Total</th><td>@total</td></tr>
        <tr><th scope=row colspan=2>Today</th><td @change></td></tr>
      </tfoot>
    </table>
  </section>
`);

const lineMeta = compile("<tr><th @symbol scope=row></th><td @shares></td><td>@value</td></tr>");

const lineView = h(lineMeta.html);

export const Positions = (parent: Element, holdings: readonly Holding[]): Scope =>
  scope(() => {
    const root = parent.appendChild(h(meta.html));
    const refs = collect(root, meta.p);
    const total = refs[meta.ref.total];
    const change = refs[meta.ref.change];
    const values: Text[] = [];
    let closed = 0; // the value at the last close
    for (const { quote, shares } of holdings) {
      // Register the lease before the effect so teardown stops reading the price before releasing it
      defer(quote.watch());
      const tr = clone(lineView);
      const cells = collect(tr, lineMeta.p);
      cells[lineMeta.ref.symbol].textContent = quote.symbol;
      cells[lineMeta.ref.shares].textContent = String(shares);
      values.push(cells[lineMeta.ref.value]);
      refs[meta.ref.body].append(tr);
      closed += quote.close * shares;
    }
    effect(() => {
      let value = 0;
      for (let index = 0; index < holdings.length; index++) {
        const { quote, shares } = holdings[index];
        const worth = get(quote.price) * shares;
        values[index].nodeValue = money(worth);
        value += worth;
      }
      total.nodeValue = money(value);
      change.textContent = dayChange(value, closed);
      change.className = trend(value, closed);
    });
    return () => {
      root.remove();
    };
  });
