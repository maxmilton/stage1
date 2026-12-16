import { measure, measureParts, n } from "../../tool/hosts/common.ts";
import type { Row } from "../../tool/hosts/globals.ts";
import type { CaseFilter } from "../../tool/suite.ts";
import type { Handle, Source, TierApi } from "./groups.ts";

interface AppApi extends TierApi {
  batch: (fn: () => void) => void;
  computed: <T>(fn: () => T) => Source<T> & Handle;
  effect: (fn: () => void) => Handle;
}

const check = (ok: boolean, what: string): void => {
  if (!ok) throw new Error(`self-check failed: ${what}`);
};

const cartQuantity = ({ signal, get, set, computed, effect, dispose }: AppApi): Row => {
  const prices = [500, 500, 300, 400, 600, 700, 800, 200];
  const quantities = prices.map(() => signal(1));
  const [edited] = quantities;
  const count = computed(() => quantities.reduce((sum, quantity) => sum + get(quantity), 0));
  const subtotal = computed(() =>
    quantities.reduce((sum, quantity, index) => sum + get(quantity) * prices[index], 0),
  );
  const freeDelivery = computed(() => get(subtotal) >= 5000);
  const view = { line: 0, count: 0, subtotal: 0, freeDelivery: false };
  let deliveryWrites = 0;
  const bindings = [
    effect(() => {
      view.line = get(edited) * prices[0];
    }),
    effect(() => {
      view.count = get(count);
      view.subtotal = get(subtotal);
    }),
    effect(() => {
      view.freeDelivery = get(freeDelivery);
      deliveryWrites++;
    }),
  ];
  set(edited, 2);
  check(view.line === 1000 && view.count === 9 && view.subtotal === 4500, "cart totals");
  check(!view.freeDelivery && deliveryWrites === 1, "cart repainted an unchanged delivery flag");
  set(edited, 3);
  set(edited, 4);
  check(view.freeDelivery && deliveryWrites === 2, "cart missed the delivery threshold");
  set(edited, 2);
  check(!view.freeDelivery && deliveryWrites === 3, "cart missed the reverse threshold");
  const steps = [1, 2, 3, 4, 5, 4, 3, 2];
  const reps = n(100_000);
  const samples = measure(
    () => {
      for (let rep = 0; rep < reps; rep++) set(edited, steps[rep % steps.length]);
    },
    () => {
      set(edited, 2);
    },
  );
  for (const observer of bindings) dispose(observer);
  for (const source of [freeDelivery, subtotal, count]) dispose(source);
  return ["cart_quantity", reps, samples];
};

const seatFeed = ({ signal, get, set, batch, computed, effect, sub, dispose }: AppApi): Row => {
  const initialPicks = [2, 4];
  const remainingPicks = [4];
  const venues = Array.from({ length: 64 }, (_, index) => {
    const seats = Array.from({ length: 128 }, () => signal(false));
    const seatView = seats.map(() => ({ taken: false }));
    const losesPick = index % 4 === 0;
    const start = losesPick ? 0 : 8 + (index % 29) * 4;
    const sold = [start, start + 1, start + 2, start + 3];
    const picks = signal(initialPicks);
    const total = computed(() => get(picks).reduce((sum, id) => sum + 20 + id, 0));
    const order = { count: 0, total: 0, paints: 0 };
    const bindings = seats.map((status, id) =>
      sub(status, (taken) => {
        seatView[id].taken = taken;
      }),
    );
    bindings.push(
      effect(() => {
        order.count = get(picks).length;
        order.total = get(total);
        order.paints++;
      }),
    );
    return { seats, seatView, sold, picks, total, order, bindings, losesPick };
  });
  const feed = (hall: (typeof venues)[number]): void => {
    batch(() => {
      for (const id of hall.sold) set(hall.seats[id], true);
      if (hall.losesPick) set(hall.picks, remainingPicks);
    });
  };
  const reset = (): void => {
    for (const hall of venues) {
      batch(() => {
        for (const id of hall.sold) set(hall.seats[id], false);
        if (hall.losesPick) set(hall.picks, initialPicks);
      });
    }
  };
  for (const hall of venues) {
    feed(hall);
    check(
      hall.seatView.every(({ taken }, id) => taken === hall.sold.includes(id)),
      "seat status",
    );
    const { count, total, paints } = hall.order;
    check(
      hall.losesPick
        ? count === 1 && total === 24 && paints === 2
        : count === 2 && total === 46 && paints === 1,
      "seat order summary",
    );
  }
  reset();
  const reps = n(160);
  const samples = measureParts(() => {
    let ms = 0;
    for (let rep = 0; rep < reps; rep++) {
      const start = performance.now();
      for (const hall of venues) feed(hall);
      ms += performance.now() - start;
      reset();
    }
    return ms;
  });
  for (const hall of venues) {
    for (const binding of hall.bindings) dispose(binding);
    dispose(hall.total);
  }
  return ["seat_feed", reps * venues.length, samples];
};

const detailSelect = ({ signal, get, set, effect, dispose }: AppApi): Row => {
  const records = Array.from({ length: 16 }, (_, id) => ({
    title: signal(`Message ${id}`),
    unread: signal(id % 2 === 0),
  }));
  const selected = signal(0);
  const pane = { title: "", unread: false, paints: 0 };
  const paneEffect = effect(() => {
    const record = records[get(selected)];
    pane.title = get(record.title);
    pane.unread = get(record.unread);
    pane.paints++;
  });
  set(selected, 1);
  set(records[0].title, "Edited previous message");
  set(records[0].unread, false);
  check(pane.title === "Message 1" && !pane.unread && pane.paints === 2, "stale detail binding");
  set(records[1].title, "Edited current message");
  check(pane.title === "Edited current message" && pane.paints === 3, "missing detail update");
  let id = 1;
  const reps = n(120_000);
  const samples = measure(() => {
    for (let rep = 0; rep < reps; rep++) {
      id = (id + 5) % records.length;
      set(selected, id);
    }
  });
  dispose(paneEffect);
  return ["detail_select", reps, samples];
};

export const appGroup = (api: AppApi, want: CaseFilter): Row[] => {
  const rows: Row[] = [];
  if (want("cart_quantity")) rows.push(cartQuantity(api));
  if (want("seat_feed")) rows.push(seatFeed(api));
  if (want("detail_select")) rows.push(detailSelect(api));
  return rows;
};
