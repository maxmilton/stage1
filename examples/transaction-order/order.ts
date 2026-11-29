import { type Signal, transaction } from "stage1";

const limit = 6000;
export const orderTotal = (notebooks: number, pens: number, gift: boolean): number =>
  notebooks * 1200 + pens * 300 + (gift ? 1000 : 0);

export class OrderLimitError extends Error {
  public override name = "OrderLimitError";
}

export function applyOrder(
  order: { notebooks: Signal<number>; pens: Signal<number>; gift: Signal<boolean> },
  draft: { notebooks: number; pens: number; gift: boolean },
): boolean {
  return transaction((tx) => {
    tx.set(order.notebooks, draft.notebooks);
    tx.set(order.pens, draft.pens);
    tx.set(order.gift, false);
    if (orderTotal(tx.get(order.notebooks), tx.get(order.pens), false) > limit) {
      throw new OrderLimitError("Order exceeds the $60 limit.");
    }
    if (!draft.gift) return false;

    try {
      return tx.savepoint((giftBox) => {
        giftBox.set(order.gift, true);
        if (
          orderTotal(giftBox.get(order.notebooks), giftBox.get(order.pens), giftBox.get(order.gift))
          > limit
        ) {
          throw new OrderLimitError("Gift box exceeds the remaining budget.");
        }
        return true;
      });
    } catch (error) {
      if (!(error instanceof OrderLimitError)) throw error;
      return false;
    }
  });
}
