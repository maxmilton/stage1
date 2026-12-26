import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { dispose, type Scope } from "stage1";
import { App } from "./app.ts";
import { LISTINGS } from "./feed.ts";
import { createMarket } from "./market.ts";

// Each test's app, disposed after it even if the test fails
const apps: Scope[] = [];

afterEach(() => {
  for (const app of apps.splice(0)) dispose(app);
  document.body.textContent = "";
});

/**
 * The app in a fresh `<main>`, holding 10 EMBR; it watches ALDR, BRGT, CEDR and DUNE and charts
 * ALDR. Its feed is the test's: `send` delivers a price to the symbol's subscriber.
 */
const mount = () => {
  const subscribers = new Map<string, (price: number) => void>();
  const market = createMarket(LISTINGS, () => ({
    subscribe: (symbol, onPrice) => {
      subscribers.set(symbol, onPrice);
      return () => {
        subscribers.delete(symbol);
      };
    },
    close: () => {},
  }));
  const send = (symbol: string, price: number): void => {
    subscribers.get(symbol)?.(price);
  };
  const root = document.body.appendChild(document.createElement("main"));
  const app = App(root, market, [{ quote: market.quotes[4], shares: 10 }]);
  apps.push(app);
  return { app, market, root, send };
};

const rows = (root: Element): HTMLLIElement[] => [...root.querySelectorAll<HTMLLIElement>("ul li")];
const symbols = (root: Element): (string | undefined)[] =>
  rows(root).map((li) => li.firstElementChild?.textContent);
const status = (root: Element): string | undefined =>
  root.querySelector("[role=status]")?.textContent;
const caption = (root: ParentNode): string | undefined =>
  root.querySelector("figcaption")?.textContent;
/** The checkbox or radio labelled `text`. */
const control = (root: Element, text: string): HTMLInputElement =>
  [...root.querySelectorAll("label")].find((label) => label.textContent.trim() === text)
    ?.firstElementChild as HTMLInputElement;
const clickSymbol = (root: Element, symbol: string): void => {
  [...root.querySelectorAll<HTMLButtonElement>("ul button")]
    .find((button) => button.textContent === symbol)
    ?.click();
};
const clickRemove = (root: Element, symbol: string): void => {
  root.querySelector<HTMLButtonElement>(`[aria-label="Remove ${symbol}"]`)?.click();
};
/** Adds the listing at `index` with the watchlist's form. */
const add = (root: Element, index: number): void => {
  const [pick] = root.querySelectorAll("select");
  const [form] = root.querySelectorAll<HTMLFormElement>("section form");
  pick.selectedIndex = index;
  form.requestSubmit();
};
const marked = (root: Element): string | undefined =>
  root.querySelector("[aria-current]")?.firstElementChild?.textContent;
/** Resolves at the frame after those already requested. */
const frame = (): Promise<number> => {
  const { promise, resolve } = Promise.withResolvers<number>();
  requestAnimationFrame(resolve);
  return promise;
};
/** Chooses "In a window" and returns the window it opened. */
const popOut = (root: Element): Window => {
  using open = spyOn(window, "open");
  control(root, "In a window").click();
  return open.mock.results[0].value as Window;
};

describe("App's watchlist", () => {
  test("shows a row per watched symbol with its last price", () => {
    expect.assertions(2);
    const { root } = mount();
    expect(symbols(root)).toEqual(["ALDR", "BRGT", "CEDR", "DUNE"]);
    expect(rows(root)[0].textContent).toBe("ALDRAlder Mills$102.500.00%");
  });

  test("a new price changes the text of the row it has", () => {
    expect.assertions(2);
    const { root, send } = mount();
    const [row] = rows(root);
    send("ALDR", 10_300);
    expect(rows(root)[0]).toBe(row);
    expect(row.textContent).toBe("ALDRAlder Mills$103.00+0.49%");
  });

  test("removing a symbol removes its row", () => {
    expect.assertions(1);
    const { root } = mount();
    clickRemove(root, "BRGT");
    expect(symbols(root)).toEqual(["ALDR", "CEDR", "DUNE"]);
  });

  test("removing a row moves the focus to the next row's symbol", () => {
    expect.assertions(1);
    const { root } = mount();
    root.querySelector<HTMLButtonElement>('[aria-label="Remove BRGT"]')?.focus();
    clickRemove(root, "BRGT");
    expect(document.activeElement?.textContent).toBe("CEDR");
  });

  test("removing the last row moves the focus to the form", () => {
    expect.assertions(1);
    const { root } = mount();
    for (const symbol of ["ALDR", "BRGT", "CEDR", "DUNE"]) clickRemove(root, symbol);
    expect(document.activeElement?.tagName).toBe("SELECT");
  });

  test("adding a symbol adds its row and charts it", async () => {
    expect.assertions(2);
    const { root } = mount();
    add(root, 5); // FJRD
    await frame();
    expect(symbols(root)).toEqual(["ALDR", "BRGT", "CEDR", "DUNE", "FJRD"]);
    expect(caption(root)).toBe("FJRD $529.90");
  });

  test("clicking a symbol charts it and marks its row", async () => {
    expect.assertions(2);
    const { root } = mount();
    clickSymbol(root, "BRGT");
    await frame();
    expect(caption(root)).toBe("BRGT $43.10");
    expect(marked(root)).toBe("BRGT");
  });

  test("the charted symbol, removed and added back, is marked again", () => {
    expect.assertions(1);
    const { root } = mount();
    clickRemove(root, "ALDR");
    add(root, 0); // ALDR
    expect(marked(root)).toBe("ALDR");
  });
});

describe("App's positions", () => {
  test("show the holdings' value and change today", () => {
    expect.assertions(2);
    const { root, send } = mount();
    send("EMBR", 31_755);
    const [, section] = root.querySelectorAll("section");
    expect(section.querySelector("tfoot td")?.textContent).toBe("$3,175.50");
    expect(section.querySelector("tfoot tr:last-child td")?.textContent).toBe("+1.00%");
  });
});

describe("App's checkboxes", () => {
  test.each(["Watchlist", "Positions"])("%s, unchecked, removes its component alone", (name) => {
    expect.assertions(1);
    const { root } = mount();
    const headings = (): string[] =>
      Array.from(root.querySelectorAll("h2"), ({ textContent }) => textContent);
    const others = headings().filter((heading) => heading !== name);
    control(root, name).click();
    expect(headings()).toEqual(others);
  });
});

describe("App's chart", () => {
  test("shows a new price by the next frame", async () => {
    expect.assertions(1);
    const { root, send } = mount();
    send("ALDR", 10_300);
    await frame();
    expect(caption(root)).toBe("ALDR $103.00");
  });

  test("the scale says the highest and the lowest price drawn", async () => {
    expect.assertions(1);
    const { root, send } = mount();
    send("ALDR", 10_300);
    send("ALDR", 10_100);
    send("ALDR", 10_200);
    await frame();
    expect(Array.from(root.querySelectorAll(".plot span"), (each) => each.textContent)).toEqual([
      "$103.00",
      "$101.00",
    ]);
  });

  // Regression guard: a paint that followed the price would see no change here
  test("draws a price that came back before the frame", async () => {
    expect.assertions(1);
    const { root, send } = mount();
    send("ALDR", 10_300);
    send("ALDR", 10_250);
    await frame();
    expect(root.querySelector("polyline")?.getAttribute("points")?.trim().split(" ")).toHaveLength(
      2,
    );
  });
});

describe("App's feed status", () => {
  test("shows the feed connected and each symbol streamed once", () => {
    expect.assertions(1);
    const { root } = mount();
    // ALDR is in the watchlist and the chart
    expect(status(root)).toBe("Connected, streaming 5 of 8 symbols (connections opened: 1)");
  });

  test("a removed row stops its symbol's stream", () => {
    expect.assertions(1);
    const { root } = mount();
    clickRemove(root, "BRGT");
    expect(status(root)).toBe("Connected, streaming 4 of 8 symbols (connections opened: 1)");
  });

  test("a removed row keeps a symbol the chart still shows", () => {
    expect.assertions(1);
    const { root } = mount();
    clickRemove(root, "ALDR");
    expect(status(root)).toBe("Connected, streaming 5 of 8 symbols (connections opened: 1)");
  });

  test("a symbol only the chart showed stops streaming when the chart moves on", () => {
    expect.assertions(1);
    const { root } = mount();
    clickRemove(root, "ALDR");
    clickSymbol(root, "BRGT");
    expect(status(root)).toBe("Connected, streaming 4 of 8 symbols (connections opened: 1)");
  });

  test("hiding every component disconnects the feed", () => {
    expect.assertions(1);
    const { root } = mount();
    control(root, "Watchlist").click();
    control(root, "Positions").click();
    control(root, "Off").click();
    expect(status(root)).toBe("Disconnected (connections opened: 1)");
  });

  test("a component shown again reconnects, with the last prices at once", () => {
    expect.assertions(2);
    const { root, send } = mount();
    send("ALDR", 10_300);
    control(root, "Watchlist").click();
    control(root, "Positions").click();
    control(root, "Off").click();
    control(root, "Watchlist").click();
    expect(status(root)).toBe("Connected, streaming 4 of 8 symbols (connections opened: 2)");
    expect(rows(root)[0].textContent).toBe("ALDRAlder Mills$103.00+0.49%");
  });
});

describe("App's chart window", () => {
  test("shows the chart there, not here", async () => {
    expect.assertions(2);
    const { root } = mount();
    const win = popOut(root);
    await frame();
    expect(caption(win.document)).toBe("ALDR $102.50");
    expect(caption(root)).toBeUndefined();
  });

  test("follows the symbol chosen here", async () => {
    expect.assertions(1);
    const { root } = mount();
    const win = popOut(root);
    clickSymbol(root, "BRGT");
    await frame();
    expect(caption(win.document)).toBe("BRGT $43.10");
  });

  test("closing it brings the chart back", async () => {
    expect.assertions(2);
    const { root } = mount();
    const win = popOut(root);
    win.dispatchEvent(new window.Event("pagehide"));
    await frame();
    expect(caption(root)).toBe("ALDR $102.50");
    expect(control(root, "On this page").checked).toBe(true);
  });

  test("moving the chart, the only component, keeps the connection", () => {
    expect.assertions(1);
    const { root } = mount();
    control(root, "Watchlist").click();
    control(root, "Positions").click();
    popOut(root);
    expect(status(root)).toBe("Connected, streaming 1 of 8 symbols (connections opened: 1)");
  });

  test("a blocked window leaves the chart on the page", () => {
    expect.assertions(3);
    const { root } = mount();
    {
      using open = spyOn(window, "open").mockReturnValue(null);
      control(root, "In a window").click();
      expect(open).toHaveBeenCalledTimes(1); // guard: the window was asked for
    }
    expect(caption(root)).toBe("ALDR $102.50");
    expect(control(root, "On this page").checked).toBe(true);
  });

  test("a blocked window leaves a chart that was off, off", () => {
    expect.assertions(3);
    const { root } = mount();
    control(root, "Off").click();
    {
      using open = spyOn(window, "open").mockReturnValue(null);
      control(root, "In a window").click();
      expect(open).toHaveBeenCalledTimes(1); // guard: the window was asked for
    }
    expect(caption(root)).toBeUndefined();
    expect(root.textContent).toContain("the chart stays off");
  });

  // A hidden page's frames stop, though its chart shows in another window. The page's frames are
  // two functions under the test preload (window's and the global one), one in a browser
  test("draws on its window's frames, not this page's", () => {
    expect.assertions(1);
    const { root, send } = mount();
    using frames = spyOn(window, "requestAnimationFrame");
    using globalFrames = spyOn(globalThis, "requestAnimationFrame");
    popOut(root);
    send("ALDR", 10_300);
    expect([frames.mock.calls.length, globalFrames.mock.calls.length]).toEqual([0, 0]);
  });

  test("a blocked window says so", () => {
    expect.assertions(2);
    const { root } = mount();
    {
      using open = spyOn(window, "open").mockReturnValue(null);
      control(root, "In a window").click();
      expect(open).toHaveBeenCalledTimes(1); // guard: the window was asked for
    }
    expect(root.textContent).toContain("The browser blocked the window");
  });

  test("disposing the app closes it", () => {
    expect.assertions(1);
    const { app, root } = mount();
    const win = popOut(root);
    dispose(app);
    expect(win.closed).toBe(true);
  });
});

describe("App disposal", () => {
  test("removes the page", () => {
    expect.assertions(1);
    const { app, root } = mount();
    dispose(app);
    expect(root.childNodes).toHaveLength(0);
  });

  test("disconnects the feed", () => {
    expect.assertions(1);
    const { app, market } = mount();
    dispose(app);
    expect(market.connected.v).toBe(false);
  });
});
