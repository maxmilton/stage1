// The enhancement of the page as served: index.html's own <main>, read from the file, so the tests
// fail when the markup and the script part ways. Times show in Tokyo, in British English.
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { enhance } from "./schedule.js";

const [served] = /<main>[^]*<\/main>/u.exec(readFileSync(`${import.meta.dir}/index.html`, "utf8"))!;
const KEY = "standalone:starred";
const tokyo = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Asia/Tokyo",
});

/** The page as served, enhanced; its cleanup runs at the end of the block (`using`). */
const visit = () => {
  document.body.innerHTML = served;
  const main = document.querySelector("main")!;
  const cleanup = enhance(main, tokyo);
  const mine = main.querySelector("section")!;
  /** The button labelled `label`. */
  const button = (label: string): HTMLButtonElement => {
    const found = main.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`);
    if (found === null) throw new Error(`no button "${label}"`);
    return found;
  };
  return {
    main,
    button,
    /** The links in My day, or undefined while it is hidden. */
    get day() {
      return mine.hidden
        ? undefined
        : [...mine.querySelectorAll("a")].map((link) => `${link.textContent} ${link.hash}`);
    },
    press: (label: string) => {
      button(label).click();
    },
    [Symbol.dispose]: cleanup,
  };
};

/** Another tab wrote `stored`, or cleared the storage (undefined). */
const otherTab = (stored: string | undefined): void => {
  if (stored === undefined) localStorage.clear();
  else localStorage.setItem(KEY, stored);
  window.dispatchEvent(
    new window.StorageEvent("storage", { key: stored === undefined ? null : KEY }),
  );
};

// Serial: the tests share the document and localStorage
describe.serial("schedule", () => {
  afterEach(() => {
    localStorage.clear();
    document.body.replaceChildren();
  });

  test("shows each time in the reader's time zone, with the weekday", () => {
    expect.assertions(1);
    using page = visit();
    const times = [...page.main.querySelectorAll("time")].map((time) => time.textContent);
    expect([times[0], times.at(-1)]).toEqual(["Sat 17:30", "Sun 01:15"]);
  });

  test("names the reader's time zone", () => {
    expect.assertions(1);
    using page = visit();
    expect(page.main.querySelector("p")?.textContent).toBe(
      "Saturday 13 March 2027. Times are in Asia/Tokyo.",
    );
  });

  test("My day is hidden until a talk is starred", () => {
    expect.assertions(1);
    using page = visit();
    expect(page.day).toBeUndefined();
  });

  test("starring a talk lists it in My day, linked to the talk", () => {
    expect.assertions(2);
    using page = visit();
    page.press("Star Opening");
    expect(page.day).toEqual(["Sat 17:30 Opening #opening"]);
    expect(page.button("Star Opening").getAttribute("aria-pressed")).toBe("true");
  });

  test("My day keeps the day's order, whatever order the stars came in", () => {
    expect.assertions(1);
    using page = visit();
    page.press("Star Closing panel");
    page.press("Star Forms that forgive");
    expect(page.day).toEqual([
      "Sat 18:00 Forms that forgive #forms",
      "Sun 01:15 Closing panel #closing",
    ]);
  });

  test("starring a starred talk takes it off My day", () => {
    expect.assertions(2);
    using page = visit();
    page.press("Star Opening");
    page.press("Star Opening");
    expect(page.day).toBeUndefined();
    expect(page.button("Star Opening").getAttribute("aria-pressed")).toBe("false");
  });

  test("Remove unstars the talk", () => {
    expect.assertions(2);
    using page = visit();
    page.press("Star Opening");
    page.press("Star Forms that forgive");
    page.press("Remove Opening");
    expect(page.day).toEqual(["Sat 18:00 Forms that forgive #forms"]);
    expect(page.button("Star Opening").getAttribute("aria-pressed")).toBe("false");
  });

  test("Remove moves focus to the next row's Remove", () => {
    expect.assertions(1);
    using page = visit();
    page.press("Star Opening");
    page.press("Star Forms that forgive");
    page.press("Remove Opening");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Remove Forms that forgive");
  });

  test("Remove of the last talk in My day moves focus to its star", () => {
    expect.assertions(1);
    using page = visit();
    page.press("Star Opening");
    page.press("Remove Opening");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Star Opening");
  });

  test("the stars are there on the next visit", () => {
    expect.assertions(1);
    {
      using page = visit();
      page.press("Star Opening");
    }
    using page = visit();
    expect(page.day).toEqual(["Sat 17:30 Opening #opening"]);
  });

  test.each([
    ["not JSON", "[opening"],
    ["a string, not a list", '"opening"'],
    ["a list of talks the page lacks", '["keynote"]'],
  ] as const)("a stored value that is %s stars nothing", (_, stored) => {
    expect.assertions(1);
    localStorage.setItem(KEY, stored);
    using page = visit();
    expect(page.day).toBeUndefined();
  });

  test("a talk starred in another tab shows here", () => {
    expect.assertions(1);
    using page = visit();
    otherTab('["forms"]');
    expect(page.day).toEqual(["Sat 18:00 Forms that forgive #forms"]);
  });

  test("another tab's star leaves the focus on the Remove that had it", () => {
    expect.assertions(1);
    using page = visit();
    page.press("Star Opening");
    page.button("Remove Opening").focus();
    otherTab('["opening", "forms"]');
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Remove Opening");
  });

  test("a talk another tab removes hands the focus in its row to its star", () => {
    expect.assertions(1);
    using page = visit();
    page.press("Star Opening");
    page.button("Remove Opening").focus();
    otherTab("[]");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Star Opening");
  });

  test("where storage refuses writes, Remove still unstars the talk and moves the focus", () => {
    expect.assertions(2);
    using page = visit();
    page.press("Star Opening");
    // The object, not its prototype's setItem: happy-dom's storage does not call that one
    const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage")!;
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        setItem: () => {
          throw new Error("blocked");
        },
      },
    });
    try {
      page.press("Remove Opening");
    } finally {
      Object.defineProperty(globalThis, "localStorage", storage);
    }
    expect(page.day).toBeUndefined();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Star Opening");
  });

  test("another tab clearing the storage clears My day", () => {
    expect.assertions(1);
    using page = visit();
    page.press("Star Opening");
    otherTab(undefined);
    expect(page.day).toBeUndefined();
  });

  test("after the cleanup, a star does nothing", () => {
    expect.assertions(1);
    const page = visit();
    page[Symbol.dispose]();
    page.press("Star Opening");
    expect(page.button("Star Opening").getAttribute("aria-pressed")).toBe("false");
  });

  test("after the cleanup, another tab's stars do not show", () => {
    expect.assertions(1);
    const page = visit();
    page[Symbol.dispose]();
    otherTab('["forms"]');
    expect(page.day).toBeUndefined();
  });
});
