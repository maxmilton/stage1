// What a clerk sees, driven through the page's DOM. The catalogue answers only when told, even a
// lookup that was aborted (an answer already on its way); the pause runs on Bun's fake timers.
// happy-dom judges the fields' HTML rules but moves no focus as a browser does after a key:
// inventory.e2e.ts types and presses in browsers.

import { describe, expect, jest, test } from "bun:test";
import { dispose } from "stage1";
import { type Lookup, PAUSE } from "./delivery.ts";
import { Inventory } from "./inventory.ts";
import { StockRoom } from "./stock.ts";

/** Lets the promise callbacks of what was answered run: one task, as a browser's network gives. */
const settled = (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

interface Call {
  readonly code: string;
  readonly abort: AbortSignal;
  /** Answers the lookup; returns once what the page chained on it has run. */
  readonly answer: (name: string | undefined) => Promise<void>;
  readonly fail: (error: Error) => Promise<void>;
}

/**
 * The page in a `<main>` in the document, on Bun's fake timers. Green tea's shelf holds 24 (10 on
 * it, 12 due); honey's holds 12 (4 on it, 12 due). Unmounted at the end of the block (`using`).
 */
const mounted = () => {
  jest.useFakeTimers();
  const calls: Call[] = [];
  const lookup: Lookup = (code, abort) =>
    new Promise((resolve, reject) => {
      calls.push({
        code,
        abort,
        answer: async (name) => {
          resolve(name);
          await settled();
        },
        fail: async (error) => {
          reject(error);
          await settled();
        },
      });
    });
  const room = new StockRoom([
    { code: "GT-250", name: "Green tea", shelf: 24, stock: 10, due: 12 },
    { code: "HN-340", name: "Honey", shelf: 12, stock: 4, due: 12 },
  ]);
  const parent = document.body.appendChild(document.createElement("main"));
  const app = Inventory(parent, room, lookup);
  /** The field labelled `label`. */
  const field = (label: string): HTMLInputElement => {
    for (const each of parent.querySelectorAll("label")) {
      if (each.textContent.trim() === label) return each.querySelector("input")!;
    }
    throw new Error(`no field ${label}`);
  };
  /** The button named `name`. */
  const button = (name: string): HTMLButtonElement => {
    for (const each of parent.querySelectorAll("button")) {
      if ((each.getAttribute("aria-label") ?? each.textContent) === name) return each;
    }
    throw new Error(`no button ${name}`);
  };
  /** Types `text` over what the field labelled `label` holds, as one input event. */
  const type = (label: string, text: string): void => {
    const input = field(label);
    input.value = text;
    input.dispatchEvent(new window.InputEvent("input", { bubbles: true }));
  };
  /** Each row of the table labelled `label`, as its cells' text. */
  const rows = (label: string): string[] =>
    [...parent.querySelectorAll(`[aria-label="${label}"] tbody tr`)].map((tr) =>
      [...tr.children]
        .map((cell) => cell.textContent)
        .join(" | ")
        .replace(/ \| Remove$/u, ""),
    );
  const text = (selector: string): string => parent.querySelector(selector)!.textContent;
  return {
    calls,
    field,
    button,
    type,
    /** Lets the pause end: the lookup of the code typed starts. */
    pause: async (): Promise<void> => {
      jest.advanceTimersByTime(PAUSE);
      await settled();
    },
    /** Adds a line of `quantity` of `code`, by the Add line button. */
    add: (code: string, quantity: string): void => {
      type("Code", code);
      type("Quantity", quantity);
      button("Add line").click();
    },
    /** The draft's rows, none while their table is hidden. */
    lines: (): string[] =>
      parent.querySelector<HTMLElement>('[aria-label="Lines"]')!.hidden ? [] : rows("Lines"),
    /** Presses the Remove named `name`, focused first as a browser's click or key leaves it. */
    remove: (name: string): void => {
      const remove = button(name);
      remove.focus();
      remove.click();
    },
    stock: (): string[] => rows("Stock"),
    found: (): string => text("#found"),
    summary: (): string => text(".draft > [role=status]:not(#found)"),
    note: (): string => text("h2 + [role=status]"),
    heading: (): string => text(".inventory > h2:nth-of-type(2)"),
    /** The focused element's name: its label or text. */
    focused: (): string => {
      const element = document.activeElement!;
      return element.getAttribute("aria-label") ?? element.textContent;
    },
    app,
    parent,
    [Symbol.dispose]: (): void => {
      dispose(app);
      parent.remove();
      jest.useRealTimers();
    },
  };
};

// These tests replace the global clock.
describe.serial("Inventory: the stock", () => {
  test("shows each product's level and the space left on its shelf", () => {
    expect.assertions(1);
    using page = mounted();
    expect(page.stock()).toEqual([
      "GT-250 | Green tea | 10 | 14 | 12",
      "HN-340 | Honey | 4 | 8 | 12",
    ]);
  });
});

describe.serial("Inventory: the code's lookup", () => {
  test("asks nothing before typing pauses", () => {
    expect.assertions(1);
    using page = mounted();
    page.type("Code", "GT-250");
    jest.advanceTimersByTime(PAUSE - 1);
    expect(page.calls).toHaveLength(0);
  });

  test("asks once, for the last code, when typing is faster than the pause", async () => {
    expect.assertions(1);
    using page = mounted();
    page.type("Code", "G");
    jest.advanceTimersByTime(PAUSE - 1);
    page.type("Code", "GT");
    jest.advanceTimersByTime(PAUSE - 1);
    page.type("Code", "GT-250");
    await page.pause();
    expect(page.calls.map(({ code }) => code)).toEqual(["GT-250"]);
  });

  test("asks for the code in capitals, without spaces around it", async () => {
    expect.assertions(1);
    using page = mounted();
    page.type("Code", " gt-250 ");
    await page.pause();
    expect(page.calls.map(({ code }) => code)).toEqual(["GT-250"]);
  });

  test("shows the name the catalogue gives", async () => {
    expect.assertions(1);
    using page = mounted();
    page.type("Code", "GT-250");
    await page.pause();
    await page.calls[0].answer("Green tea, 250 g tin");
    expect(page.found()).toBe("Green tea, 250 g tin");
  });

  test("says when no product has the code", async () => {
    expect.assertions(1);
    using page = mounted();
    page.type("Code", "XX-1");
    await page.pause();
    await page.calls[0].answer(undefined);
    expect(page.found()).toBe("No product has this code.");
  });

  test("says why a lookup failed", async () => {
    expect.assertions(1);
    using page = mounted();
    page.type("Code", "GT-250");
    await page.pause();
    await page.calls[0].fail(new Error("503 Service Unavailable"));
    expect(page.found()).toBe("Could not look up this code: 503 Service Unavailable");
  });

  test("a code typed over an answered one shows that it is looking up, not the last name", async () => {
    expect.assertions(1);
    using page = mounted();
    page.type("Code", "GT-250");
    await page.pause();
    await page.calls[0].answer("Green tea, 250 g tin");
    page.type("Code", "HN-340");
    expect(page.found()).toBe("Looking up…");
  });

  test("aborts the lookup of a code typed over", async () => {
    expect.assertions(1);
    using page = mounted();
    page.type("Code", "GT-25");
    await page.pause();
    page.type("Code", "GT-250");
    expect(page.calls[0].abort.aborted).toBe(true);
  });

  test("never shows the answer for a code typed over", async () => {
    expect.assertions(1);
    using page = mounted();
    page.type("Code", "GT-25");
    await page.pause();
    page.type("Code", "GT-250");
    await page.pause();
    await page.calls[0].answer(undefined);
    expect(page.found()).toBe("Looking up…");
  });

  test("an emptied code says nothing", async () => {
    expect.assertions(1);
    using page = mounted();
    page.type("Code", "GT-250");
    await page.pause();
    await page.calls[0].answer("Green tea, 250 g tin");
    page.type("Code", "");
    expect(page.found()).toBe("");
  });
});

describe.serial("Inventory: the draft", () => {
  test("Add line adds a row with the product's name and what Receive will do with it", () => {
    expect.assertions(1);
    using page = mounted();
    page.add("gt-250", "6");
    expect(page.lines()).toEqual(["GT-250 | Green tea | 6 | To receive"]);
  });

  test("judges each line on the lines before it", () => {
    expect.assertions(1);
    using page = mounted();
    page.add("HN-340", "5");
    page.add("HN-340", "5");
    expect(page.lines()).toEqual([
      "HN-340 | Honey | 5 | To receive",
      "HN-340 | Honey | 5 | Refused: 2 more than the shelf holds",
    ]);
  });

  test("refuses a code the room does not stock", () => {
    expect.assertions(1);
    using page = mounted();
    page.add("CF-1000", "1");
    expect(page.lines()).toEqual(["CF-1000 |  | 1 | Refused: not stocked here"]);
  });

  test("Add line with a code of only spaces adds no line", () => {
    expect.assertions(1);
    using page = mounted();
    page.add("   ", "1");
    expect(page.lines()).toEqual([]);
  });

  test.each(["", "0", "1.5"])("Add line with the quantity %p adds no line", (quantity) => {
    expect.assertions(1);
    using page = mounted();
    page.add("GT-250", quantity);
    expect(page.lines()).toEqual([]);
  });

  test("Add line empties both fields", () => {
    expect.assertions(1);
    using page = mounted();
    page.add("GT-250", "6");
    expect([page.field("Code").value, page.field("Quantity").value]).toEqual(["", ""]);
  });

  test("Add line gives the focus to the code", () => {
    expect.assertions(1);
    using page = mounted();
    page.add("GT-250", "6");
    expect(document.activeElement === page.field("Code")).toBe(true);
  });

  test("Add line ends the lookup of the code it added", async () => {
    expect.assertions(1);
    using page = mounted();
    page.type("Code", "GT-250");
    await page.pause();
    page.add("GT-250", "6");
    expect([page.calls[0].abort.aborted, page.found()]).toEqual([true, ""]);
  });

  test("counts the lines to receive and those refused", () => {
    expect.assertions(1);
    using page = mounted();
    page.add("GT-250", "6");
    page.add("GT-250", "7");
    page.add("HN-340", "1");
    expect(page.summary()).toBe("2 lines to receive, 1 refused.");
  });

  test("removing a line judges the lines after it again", () => {
    expect.assertions(1);
    using page = mounted();
    page.add("HN-340", "5");
    page.add("HN-340", "5");
    page.remove("Remove HN-340 × 5");
    expect(page.lines()).toEqual(["HN-340 | Honey | 5 | To receive"]);
  });

  test("hides the lines' table once its last line is removed", () => {
    expect.assertions(1);
    using page = mounted();
    page.add("GT-250", "6");
    page.remove("Remove GT-250 × 6");
    expect(page.parent.querySelector<HTMLElement>('[aria-label="Lines"]')!.hidden).toBe(true);
  });
});

describe.serial("Inventory: Remove", () => {
  test("hands the focus to the next row's Remove", () => {
    expect.assertions(1);
    using page = mounted();
    page.add("GT-250", "1");
    page.add("GT-250", "2");
    page.add("GT-250", "3");
    page.add("GT-250", "4");
    page.remove("Remove GT-250 × 2");
    expect(page.focused()).toBe("Remove GT-250 × 3");
  });

  test("of the last row hands the focus to the row before it", () => {
    expect.assertions(1);
    using page = mounted();
    page.add("GT-250", "1");
    page.add("GT-250", "2");
    page.remove("Remove GT-250 × 2");
    expect(page.focused()).toBe("Remove GT-250 × 1");
  });

  test("of the only row hands the focus to the code", () => {
    expect.assertions(1);
    using page = mounted();
    page.add("GT-250", "1");
    page.remove("Remove GT-250 × 1");
    expect(document.activeElement === page.field("Code")).toBe(true);
  });
});

describe.serial("Inventory: a click between the Remove buttons", () => {
  test("removes nothing and throws nothing", () => {
    expect.assertions(1);
    using page = mounted();
    page.add("GT-250", "1");
    const errors: string[] = [];
    const onError = (event: ErrorEvent): void => {
      errors.push(event.message);
    };
    window.addEventListener("error", onError);
    page.parent.querySelector<HTMLElement>('[aria-label="Lines"] tbody td')!.click();
    window.removeEventListener("error", onError);
    expect([errors, page.lines()]).toEqual([[], ["GT-250 | Green tea | 1 | To receive"]]);
  });
});

describe.serial("Inventory: Receive", () => {
  test("publishes the lines it does not refuse", () => {
    expect.assertions(1);
    using page = mounted();
    page.add("GT-250", "6");
    page.add("HN-340", "9");
    page.button("Receive").click();
    expect(page.stock()).toEqual([
      "GT-250 | Green tea | 16 | 8 | 6",
      "HN-340 | Honey | 4 | 8 | 12",
    ]);
  });

  test("says what it received and what it refused", () => {
    expect.assertions(1);
    using page = mounted();
    page.add("GT-250", "6");
    page.add("HN-340", "9");
    page.button("Receive").click();
    expect(page.note()).toBe(
      "Delivery 1: Received 1 line. Refused HN-340 × 9 (1 more than the shelf holds).",
    );
  });

  test("starts the next delivery, with no lines", () => {
    expect.assertions(1);
    using page = mounted();
    page.add("GT-250", "6");
    page.button("Receive").click();
    expect([page.heading(), page.lines(), page.summary()]).toEqual([
      "Delivery 2",
      [],
      "No lines yet.",
    ]);
  });

  test("gives the focus to the next delivery's heading", () => {
    expect.assertions(1);
    using page = mounted();
    page.add("GT-250", "6");
    page.button("Receive").click();
    expect(page.focused()).toBe("Delivery 2");
  });

  test("pressed again, on the next delivery, receives nothing more", () => {
    expect.assertions(1);
    using page = mounted();
    page.add("GT-250", "6");
    page.button("Receive").click();
    page.button("Receive").click();
    expect([page.stock()[0], page.heading()]).toEqual([
      "GT-250 | Green tea | 16 | 8 | 6",
      "Delivery 2",
    ]);
  });

  test("with no lines does nothing", () => {
    expect.assertions(1);
    using page = mounted();
    page.button("Receive").click();
    expect([page.note(), page.heading()]).toEqual(["", "Delivery 1"]);
  });

  test("with no lines is marked disabled", () => {
    expect.assertions(1);
    using page = mounted();
    const marked = page.button("Receive").getAttribute("aria-disabled");
    page.add("GT-250", "6");
    expect([marked, page.button("Receive").getAttribute("aria-disabled")]).toEqual([
      "true",
      "false",
    ]);
  });
});

describe.serial("Inventory: Cancel", () => {
  test("writes no stock, and says so", () => {
    expect.assertions(1);
    using page = mounted();
    page.add("GT-250", "6");
    page.button("Cancel").click();
    expect([page.stock()[0], page.note()]).toEqual([
      "GT-250 | Green tea | 10 | 14 | 12",
      "Delivery 1 cancelled: nothing received.",
    ]);
  });

  test("starts the next delivery, its heading focused", () => {
    expect.assertions(1);
    using page = mounted();
    page.add("GT-250", "6");
    page.button("Cancel").click();
    expect([page.lines(), page.focused()]).toEqual([[], "Delivery 2"]);
  });

  test("aborts the lookup in flight", async () => {
    expect.assertions(1);
    using page = mounted();
    page.type("Code", "GT-250");
    await page.pause();
    page.button("Cancel").click();
    expect(page.calls[0].abort.aborted).toBe(true);
  });

  test("during the pause, asks nothing", async () => {
    expect.assertions(1);
    using page = mounted();
    page.type("Code", "GT-250");
    jest.advanceTimersByTime(PAUSE - 1);
    page.button("Cancel").click();
    await page.pause();
    expect(page.calls).toHaveLength(0);
  });
});

describe.serial("Inventory: unmount", () => {
  test("removes what it showed", () => {
    expect.assertions(1);
    using page = mounted();
    dispose(page.app);
    expect(page.parent.childElementCount).toBe(0);
  });
});
