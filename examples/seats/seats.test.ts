// The booking flow as a buyer meets it: the map drawn by stage1, the order and steps by Preact, the
// page title, and the feed they hold. `act` flushes Preact's renders and effects.
import { describe, expect, spyOn, test } from "bun:test";
import { options } from "preact";
import { act } from "preact/test-utils";
import { dispose, noop, type Scope } from "stage1";
import { Hall } from "./hall.ts";
import { seatMap } from "./seat-map.ts";
import { booking } from "./seats.tsx";

// Two rows of two: A1 and A2 at $60, B1 and B2 at $35. The fake feed reaches the hall only while
// connected, as a server's sales would
const open = async () => {
  let connected: ((ids: readonly string[]) => void) | undefined;
  const hall = new Hall(
    [
      { rows: "A", price: 60 },
      { rows: "B", price: 35 },
    ],
    2,
    (sold) => {
      connected = sold;
      return () => {
        connected = undefined;
      };
    },
  );
  const main = document.body.appendChild(document.createElement("main"));
  const app: Scope[] = []; // act returns no result: the handle comes out through this
  await act(() => {
    app.push(booking(main, hall));
  });
  const unmount = () =>
    act(() => {
      dispose(app[0]);
    });
  /** The button labelled `label`. */
  const button = (label: string): HTMLButtonElement => {
    const found = [...main.querySelectorAll("button")].find(
      (each) => (each.getAttribute("aria-label") ?? each.textContent) === label,
    );
    if (found === undefined) throw new Error(`no button "${label}"`);
    return found;
  };
  return {
    main,
    button,
    /** The map's cells, row by row. */
    get cells() {
      return [...main.querySelectorAll<HTMLButtonElement>('[role="gridcell"]')];
    },
    get connected() {
      return connected !== undefined;
    },
    text: (selector: string) => main.querySelector(selector)?.textContent,
    press: (target: HTMLElement | string) =>
      act(() => {
        (typeof target === "string" ? button(target) : target).click();
      }),
    sell: (id: string) =>
      act(() => {
        if (connected === undefined) throw new Error("the feed is closed");
        connected([id]);
      }),
    unmount,
    [Symbol.asyncDispose]: async () => {
      await unmount();
      main.remove();
    },
  };
};

describe.serial("booking", () => {
  test("picking seats on the map lists them in the order with their total", async () => {
    expect.assertions(2);
    await using page = await open();
    const [a1, , b1] = page.cells;
    await page.press(a1);
    await page.press(b1);
    const removes = page.main.querySelectorAll('button[aria-label^="Remove"]');
    expect([...removes].map((button) => button.getAttribute("aria-label"))).toEqual([
      "Remove A1",
      "Remove B1",
    ]);
    expect(page.text("output")).toBe("$95");
  });

  test("removing a seat from the order frees it on the map", async () => {
    expect.assertions(1);
    await using page = await open();
    const [a1] = page.cells;
    await page.press(a1);
    await page.press("Remove A1");
    expect(a1.getAttribute("aria-selected")).toBe("false");
  });

  test("removing a pick moves focus to the next pick's Remove", async () => {
    expect.assertions(1);
    await using page = await open();
    const [a1, , b1] = page.cells;
    await page.press(a1);
    await page.press(b1);
    await page.press("Remove A1");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Remove B1");
  });

  test("removing the only pick moves focus to the order's heading", async () => {
    expect.assertions(1);
    await using page = await open();
    await page.press(page.cells[0]);
    await page.press("Remove A1");
    expect(document.activeElement?.textContent).toBe("Your order");
  });

  test("a sale shows the seat as taken on the map", async () => {
    expect.assertions(1);
    await using page = await open();
    await page.sell("A2");
    expect(page.cells[1].getAttribute("aria-disabled")).toBe("true");
  });

  test("a sale of a seat nobody picked renders no component", async () => {
    expect.assertions(2);
    await using page = await open();
    using diffed = spyOn(options, "diffed"); // Preact's hook after each render
    const rendered = () =>
      diffed.mock.calls.flatMap(([vnode]) =>
        typeof vnode.type === "function" ? [vnode.type.name] : [],
      );
    await page.sell("A2");
    expect(rendered()).toEqual([]);
    // Guards the spy: a pick does render the order
    await page.press(page.cells[0]);
    expect(rendered()).toContain("Order");
  });

  test("a pick renders the order and the buttons that need a pick, not the steps", async () => {
    expect.assertions(2);
    await using page = await open();
    using diffed = spyOn(options, "diffed");
    await page.press(page.cells[0]);
    const rendered = diffed.mock.calls.flatMap(([vnode]) =>
      typeof vnode.type === "function" ? [vnode.type.name] : [],
    );
    expect(rendered).toContain("Continue");
    expect(rendered).not.toContain("Steps");
  });

  test("a pick sold while paying leaves the order with an alert", async () => {
    expect.assertions(2);
    await using page = await open();
    const [a1, , b1] = page.cells;
    await page.press(a1);
    await page.press(b1);
    await page.press("Continue to payment");
    await page.sell("A1");
    expect(page.text('[role="alert"]')).toBe("Sold to someone else: A1");
    expect(page.text("output")).toBe("$35");
  });

  test("going back to the seats keeps the picks", async () => {
    expect.assertions(1);
    await using page = await open();
    await page.press(page.cells[0]);
    await page.press("Continue to payment");
    await page.press("Back to seats");
    expect(page.cells[0].getAttribute("aria-selected")).toBe("true");
  });

  test("with nothing picked, payment cannot be reached", async () => {
    expect.assertions(1);
    await using page = await open();
    await page.press("Continue to payment");
    expect(page.text("h2")).toBe("Pick your seats");
  });

  test("payment cannot be made once the order is emptied", async () => {
    expect.assertions(1);
    await using page = await open();
    await page.press(page.cells[0]);
    await page.press("Continue to payment");
    await page.press("Remove A1");
    await page.press("Pay $0");
    expect(page.text("h2")).toBe("Payment");
  });

  // A browser moves the focus off a button disabled under it
  test("a pick sold while paying leaves Pay focusable, as not available", async () => {
    expect.assertions(1);
    await using page = await open();
    await page.press(page.cells[0]);
    await page.press("Continue to payment");
    await page.sell("A1");
    const pay = page.button("Pay $0");
    expect([pay.disabled, pay.getAttribute("aria-disabled")]).toEqual([false, "true"]);
  });

  test.each([
    ["the next pick's Remove", [1, 0, 2], "Remove B1"],
    ["the previous pick's, when it was the last", [1, 0], "Remove A2"],
    ["the order's heading, when it was the only one", [0], "Your order"],
  ])("a sale of the pick whose Remove has the focus moves it to %s", async (_name, picked, to) => {
    expect.assertions(1);
    await using page = await open();
    // oxlint-disable-next-line no-await-in-loop -- each press renders before the next
    for (const cell of picked) await page.press(page.cells[cell]);
    page.button("Remove A1").focus();
    await page.sell("A1");
    const focused = document.activeElement!;
    expect(focused.getAttribute("aria-label") ?? focused.textContent).toBe(to);
  });

  test("paying shows a receipt", async () => {
    expect.assertions(1);
    await using page = await open();
    const [a1, , b1] = page.cells;
    await page.press(a1);
    await page.press(b1);
    await page.press("Continue to payment");
    await page.press("Pay $95");
    expect(page.text("h2 + p")).toBe("Seats A1, B1: $95 paid.");
  });

  test("paid seats are taken when booking more", async () => {
    expect.assertions(1);
    await using page = await open();
    await page.press(page.cells[0]);
    await page.press("Continue to payment");
    await page.press("Pay $60");
    await page.press("Book more seats");
    expect(page.cells[0].getAttribute("aria-disabled")).toBe("true");
  });

  test("leaving the map for payment keeps the feed open", async () => {
    expect.assertions(1);
    await using page = await open();
    await page.press(page.cells[0]);
    await page.press("Continue to payment");
    expect(page.connected).toBe(true);
  });

  test("a map that left the page paints no more sales", async () => {
    expect.assertions(1);
    await using page = await open();
    const [a1, a2] = page.cells;
    await page.press(a1);
    await page.press("Continue to payment");
    await page.sell("A2");
    expect(a2.getAttribute("aria-disabled")).toBe("false");
  });

  test("the feed is closed on the receipt", async () => {
    expect.assertions(1);
    await using page = await open();
    await page.press(page.cells[0]);
    await page.press("Continue to payment");
    await page.press("Pay $60");
    expect(page.connected).toBe(false);
  });

  test("arrow keys move the map's one tab stop", async () => {
    expect.assertions(2);
    await using page = await open();
    const [a1] = page.cells;
    a1.focus();
    a1.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(page.cells.indexOf(document.activeElement as HTMLButtonElement)).toBe(1);
    expect(page.cells.map((cell) => cell.tabIndex)).toEqual([-1, 0, -1, -1]);
  });

  test("an arrow key moves from the focused seat, even one focused without a click", async () => {
    expect.assertions(2);
    await using page = await open();
    const [b1] = page.cells.slice(2);
    b1.focus(); // as a press dragged off the seat leaves it
    b1.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(page.cells.indexOf(document.activeElement as HTMLButtonElement)).toBe(3);
    expect(page.cells.map((cell) => cell.tabIndex)).toEqual([-1, -1, -1, 0]);
  });

  test("Alt and an arrow key are the browser's: the stop stays, and nothing is cancelled", async () => {
    expect.assertions(2);
    await using page = await open();
    const back = new window.KeyboardEvent("keydown", {
      key: "ArrowRight",
      altKey: true,
      bubbles: true,
      cancelable: true,
    });
    page.cells[0].dispatchEvent(back);
    expect(back.defaultPrevented).toBe(false);
    expect(page.cells.map((cell) => cell.tabIndex)).toEqual([0, -1, -1, -1]);
  });

  test("a step moves focus to its heading", async () => {
    expect.assertions(1);
    await using page = await open();
    await page.press(page.cells[0]);
    await page.press("Continue to payment");
    expect(document.activeElement?.textContent).toBe("Payment");
  });

  test("the page title shows the order's total", async () => {
    expect.assertions(1);
    document.title = "Seats";
    await using page = await open();
    await page.press(page.cells[0]);
    expect(document.title).toBe("$60 · Seats");
  });

  test("unmounting leaves main empty", async () => {
    expect.assertions(1);
    await using page = await open();
    await page.unmount();
    expect(page.main.childNodes).toHaveLength(0);
  });

  test("unmounting closes the feed", async () => {
    expect.assertions(1);
    await using page = await open();
    await page.unmount();
    expect(page.connected).toBe(false);
  });

  test("unmounting puts the page title back", async () => {
    expect.assertions(1);
    document.title = "Seats";
    await using page = await open();
    await page.press(page.cells[0]);
    await page.unmount();
    expect(document.title).toBe("Seats");
  });
});

describe("seatMap", () => {
  test("it holds the feed by itself: a sale repaints its seat", () => {
    expect.assertions(1);
    let sold: ((ids: readonly string[]) => void) | undefined;
    const host = document.createElement("div");
    const map = seatMap(
      host,
      new Hall([{ rows: "A", price: 60 }], 2, (to) => {
        sold = to;
        return noop;
      }),
    );
    sold?.(["A2"]);
    expect(host.querySelectorAll('[aria-disabled="true"]')).toHaveLength(1);
    dispose(map);
  });

  test("disposing it removes the seats from their host", () => {
    expect.assertions(1);
    const host = document.createElement("div");
    dispose(seatMap(host, new Hall([{ rows: "A", price: 60 }], 2, () => noop)));
    expect(host.childNodes).toHaveLength(0);
  });
});
