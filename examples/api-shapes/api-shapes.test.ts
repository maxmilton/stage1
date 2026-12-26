// The page as a user meets it: six panels over one view, a summary, and Start all. Time passes only
// when a test says so: the page takes its ticker, and this one ticks by hand.

import { describe, expect, test } from "bun:test";
import { dispose } from "stage1";
import { Stopwatches } from "./api-shapes.ts";

const NAMES = ["stage1", "Callable", "Property", "Pair", "Class", "Store"];

/** The page in the document, unmounted at the end of the block (`using`). */
const mounted = () => {
  const parent = document.body.appendChild(document.createElement("main"));
  const adds = new Set<(ms: number) => void>();
  const app = Stopwatches(parent, (add) => {
    adds.add(add);
    return () => {
      adds.delete(add);
    };
  });
  /** The panel named `name`. */
  const panel = (name: string) => {
    const section = parent.querySelector(`section[aria-label="${name}"]`);
    if (!section) throw new Error(`no panel ${name}`);
    const button = (label: string): HTMLButtonElement => {
      const found = Array.prototype.find.call(
        section.getElementsByTagName("button"),
        (each: Element) => each.textContent === label,
      ) as HTMLButtonElement | undefined;
      if (!found) throw new Error(`no button ${label} in ${name}`);
      return found;
    };
    const best = section.querySelector("ol")!.previousElementSibling as HTMLElement;
    return {
      button,
      time: () => section.querySelector('[role="timer"]')!.textContent,
      laps: () => Array.from(section.getElementsByTagName("li"), (li) => li.textContent),
      /** The best lap's line, if shown. */
      best: () => (best.hidden ? undefined : best.textContent),
    };
  };
  const all = parent.querySelector(".all")!;
  return {
    parent,
    panel,
    tick: (ms: number): void => {
      for (const add of adds) add(ms);
    },
    /** How many tickers run. */
    ticking: () => adds.size,
    names: () => Array.from(parent.getElementsByTagName("h2"), (h2) => h2.textContent),
    times: () => NAMES.map((name) => panel(name).time()),
    /** Start all or Stop all. */
    all: () => all.querySelector("button")!,
    summary: () => all.querySelector("span")!.textContent,
    [Symbol.dispose]: () => {
      dispose(app);
      parent.remove();
    },
  };
};

describe("api shapes", () => {
  test("shows the six shapes, each stopped at 0:00.00", () => {
    expect.assertions(2);
    using page = mounted();
    expect(page.names()).toStrictEqual(NAMES);
    expect(page.times()).toStrictEqual(NAMES.map(() => "0:00.00"));
  });

  test("Start counts in its own panel only", () => {
    expect.assertions(1);
    using page = mounted();
    page.panel("Pair").button("Start").click();
    page.tick(1000);
    expect(page.times()).toStrictEqual([
      "0:00.00",
      "0:00.00",
      "0:00.00",
      "0:01.00",
      "0:00.00",
      "0:00.00",
    ]);
  });

  test("the time shows minutes, seconds, and the hundredths reached", () => {
    expect.assertions(1);
    using page = mounted();
    page.panel("Pair").button("Start").click();
    page.tick(61_239);
    expect(page.panel("Pair").time()).toBe("1:01.23");
  });

  test("Start becomes Stop, which stops the time", () => {
    expect.assertions(1);
    using page = mounted();
    const pair = page.panel("Pair");
    pair.button("Start").click();
    page.tick(1000);
    pair.button("Stop").click();
    page.tick(1000);
    expect(pair.time()).toBe("0:01.00");
  });

  test("Lap lists each lap's own time and shows the shortest", () => {
    expect.assertions(2);
    using page = mounted();
    const store = page.panel("Store");
    store.button("Start").click();
    for (const ms of [3000, 2000, 2500]) {
      page.tick(ms);
      store.button("Lap").click();
    }
    expect(store.laps()).toStrictEqual(["Lap 1 0:03.00", "Lap 2 0:02.00", "Lap 3 0:02.50"]);
    expect(store.best()).toBe("Best lap 0:02.00");
  });

  test("Lap is aria-disabled only while stopped", () => {
    expect.assertions(2);
    using page = mounted();
    const lap = page.panel("Class").button("Lap");
    expect(lap.getAttribute("aria-disabled")).toBe("true");
    page.panel("Class").button("Start").click();
    expect(lap.getAttribute("aria-disabled")).toBe("false");
  });

  test("Lap while stopped lists nothing", () => {
    expect.assertions(1);
    using page = mounted();
    page.panel("Callable").button("Lap").click();
    expect(page.panel("Callable").laps()).toStrictEqual([]);
  });

  test("Reset clears the time, the laps, and the best lap", () => {
    expect.assertions(1);
    using page = mounted();
    const property = page.panel("Property");
    property.button("Start").click();
    page.tick(1500);
    property.button("Lap").click();
    property.button("Reset").click();
    expect([property.time(), property.laps(), property.best()]).toStrictEqual([
      "0:00.00",
      [],
      undefined,
    ]);
  });

  test("Start all starts every shape, and the summary counts them", () => {
    expect.assertions(3);
    using page = mounted();
    page.all().click();
    page.tick(250);
    expect(page.times()).toStrictEqual(NAMES.map(() => "0:00.25"));
    expect(page.summary()).toBe("6 of 6 running");
    expect(page.all().textContent).toBe("Stop all");
  });

  test("with some running, Start all starts the rest", () => {
    expect.assertions(2);
    using page = mounted();
    page.panel("stage1").button("Start").click();
    expect(page.all().textContent).toBe("Start all");
    page.all().click();
    expect(page.summary()).toBe("6 of 6 running");
  });

  test("Stop all stops every shape", () => {
    expect.assertions(2);
    using page = mounted();
    page.all().click();
    page.all().click();
    expect(page.summary()).toBe("0 of 6 running");
    expect(page.ticking()).toBe(0);
  });

  test("unmounting removes the page and stops every ticker", () => {
    expect.assertions(2);
    const page = mounted();
    page.all().click();
    page[Symbol.dispose]();
    expect(page.parent.childElementCount).toBe(0);
    expect(page.ticking()).toBe(0);
  });
});
