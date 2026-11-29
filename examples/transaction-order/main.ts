import { effect, get, signal } from "stage1";
import { applyOrder, OrderLimitError, orderTotal } from "./order.ts";

const notebooks = document.querySelector<HTMLInputElement>("#notebooks")!;
const pens = document.querySelector<HTMLInputElement>("#pens")!;
const gift = document.querySelector<HTMLInputElement>("#gift")!;
const committed = document.querySelector<HTMLOutputElement>("#committed")!;
const feedback = document.querySelector<HTMLOutputElement>("#feedback")!;
const order = { notebooks: signal(1), pens: signal(2), gift: signal(false) };
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

effect(() => {
  const books = get(order.notebooks);
  const penCount = get(order.pens);
  const giftIncluded = get(order.gift);
  committed.value = `${books} notebooks, ${penCount} pens${giftIncluded ? ", gift box" : ""} · ${dollars.format(orderTotal(books, penCount, giftIncluded) / 100)}`;
});

document.querySelector<HTMLFormElement>("#order")!.onsubmit = (event) => {
  event.preventDefault();
  try {
    const included = applyOrder(order, {
      notebooks: notebooks.valueAsNumber,
      pens: pens.valueAsNumber,
      gift: gift.checked,
    });
    feedback.value =
      gift.checked && !included
        ? "Order applied. Gift box skipped to stay within budget."
        : "Order applied.";
  } catch (error) {
    if (!(error instanceof OrderLimitError)) throw error;
    feedback.value = error.message;
  }
};
