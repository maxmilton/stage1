// What a reader of the log sees, driven through the DOM. Frames are the test's: happy-dom runs
// no layout, and Bun's fake timers do not run its requestAnimationFrame.
import { describe, expect, test } from "bun:test";
import { set, signal } from "stage1/lite";
import type { Connect, Level } from "./fake.ts";
import { Logs } from "./logs.ts";
import { createTail, type Tail } from "./tail.ts";
import { ROW } from "./window.ts";

/** The rows the box has room for, unless a test says. */
const ROWS = 24;

/** A tail over a stream the test sends: `send` delivers lines numbered from tail.written. */
const stream = (capacity: number) => {
  let onLine: Parameters<Connect>[0] | undefined;
  let onBatch: (() => void) | undefined;
  let opened = 0;
  let closed = 0;
  const tail: Tail = createTail(capacity, (line, batch) => {
    opened++;
    onLine = line;
    onBatch = batch;
    return () => {
      closed++;
    };
  });
  return {
    tail,
    /** Sends `count` lines in one batch: "line 0", "line 1", and on. */
    send: (count: number, level: Level = "info", instance = "web-1"): void => {
      for (let line = 0; line < count; line++) onLine!(level, instance, `line ${tail.written}`);
      onBatch!();
    },
    opened: () => opened,
    closed: () => closed,
  };
};

/**
 * A log of a tail holding `capacity` lines, in the document (focus needs it), unmounted at the end
 * of the block (`using`). Its stream is the test's, and so are its frames.
 */
const mounted = (capacity = 100, tail = stream(capacity), rows = signal(ROWS)) => {
  const frames: (() => void)[] = [];
  const parent = document.body.appendChild(document.createElement("main"));
  let unmountLogs: (() => void) | undefined = Logs(
    parent,
    tail.tail,
    (run) => {
      frames.push(run);
    },
    rows,
  );
  /** The log's unmount, once: a second would release the stream again. */
  const unmount = () => {
    unmountLogs?.();
    unmountLogs = undefined;
  };
  const log = parent.querySelector<HTMLElement>('[role="region"]')!;
  const more = parent.querySelector<HTMLButtonElement>(".logs > button")!;
  /** The checkbox labelled `name`. */
  const box = (name: string): HTMLInputElement => {
    const label = [...parent.querySelectorAll("label")].find(
      (each) => each.textContent.trim() === name,
    );
    if (!label) throw new Error(`no checkbox ${name}`);
    return label.firstElementChild as HTMLInputElement;
  };
  return {
    ...tail,
    parent,
    log,
    more,
    box,
    unmount,
    [Symbol.dispose]: () => {
      unmount();
      parent.remove();
    },
    /** Runs the frames asked for so far. */
    frame: () => {
      for (const run of frames.splice(0)) run();
    },
    /** How many frames wait. */
    waiting: () => frames.length,
    /** The lines the window's rows show, blank rows left out. */
    shown: (): string[] =>
      [...log.querySelectorAll(".lines > div")].flatMap((row) => row.textContent || []),
    /** Scrolls the log to `scrollTop`, as a user would. */
    scroll: (scrollTop: number) => {
      log.scrollTop = scrollTop;
      log.dispatchEvent(new window.Event("scroll"));
    },
    /** Clicks the checkbox labelled `name`. */
    toggle: (name: string) => {
      box(name).click();
    },
    /** The count shown beside the level labelled `name`. */
    count: (name: string) => box(name).parentElement!.nextElementSibling!.textContent,
    status: () => parent.querySelector('[role="status"]')!.textContent,
  };
};

/** "line from", "line from + 1", … up to "line to". */
const range = (from: number, to: number): string[] =>
  Array.from({ length: to - from + 1 }, (_, index) => `line ${from + index}`);

describe("Logs", () => {
  test("a batch shows at the next frame", () => {
    expect.assertions(2);
    using app = mounted();
    app.send(3);
    expect(app.shown()).toEqual([]);
    app.frame();
    expect(app.shown()).toEqual(range(0, 2));
  });

  test("batches before a frame ask for one frame", () => {
    expect.assertions(1);
    using app = mounted();
    app.send(3);
    app.send(3);
    app.send(3);
    expect(app.waiting()).toBe(1);
  });

  test("mounting paints at once and asks for no frame", () => {
    expect.assertions(2);
    using app = mounted();
    expect(app.count("Debug")).toBe("0"); // guard: painted
    expect(app.waiting()).toBe(0);
  });

  test("a scroll past the top, as Safari reports one, stays at the top", () => {
    expect.assertions(1);
    using app = mounted();
    app.send(40);
    app.frame();
    app.scroll(0);
    app.frame();
    app.scroll(-9);
    app.frame();
    expect(app.shown()[0]).toBe("line 0");
  });

  test("the paint's own scroll asks for no frame", () => {
    expect.assertions(1);
    using app = mounted();
    app.send(40);
    app.frame();
    app.log.dispatchEvent(new window.Event("scroll"));
    expect(app.waiting()).toBe(0);
  });

  test("following, the window shows the last lines, scrolled to the end", () => {
    expect.assertions(2);
    using app = mounted();
    app.send(40);
    app.frame();
    expect(app.shown()).toEqual(range(40 - ROWS, 39));
    expect(app.log.scrollTop).toBe((40 - ROWS) * ROW);
  });

  test("the box is as tall as the lines shown", () => {
    expect.assertions(1);
    using app = mounted();
    app.send(40);
    app.frame();
    expect(app.log.querySelector<HTMLElement>(".track")!.style.height).toBe(`${40 * ROW}px`);
  });

  test("the rows are a pool: as the tail grows, none is added or removed", () => {
    expect.assertions(2);
    using app = mounted();
    const slice = app.log.querySelector(".lines")!;
    const observer = new window.MutationObserver(() => {});
    observer.observe(slice, { childList: true, characterData: true, subtree: true });
    app.send(40);
    app.frame();
    app.send(40);
    app.frame();
    const types = new Set(observer.takeRecords().map((record) => record.type));
    observer.disconnect();
    expect(types.has("characterData")).toBe(true); // guard: the rows were written
    expect(types.has("childList")).toBe(false);
  });

  test("a pooled row takes the level of the line it shows", () => {
    expect.assertions(1);
    using app = mounted();
    app.send(1, "error");
    app.frame();
    const row = app.log.querySelector(".lines > div")!;
    const before = row.className;
    app.send(40, "info");
    app.frame();
    expect([before, row.className]).toEqual(["error", "info"]);
  });

  test("a burst bigger than the rings shows its last lines", () => {
    expect.assertions(1);
    using app = mounted(50);
    app.send(200);
    app.frame();
    expect(app.shown()).toEqual(range(200 - ROWS, 199));
  });

  test("a box given more rows shows more of the end, at the next frame", () => {
    expect.assertions(3);
    const rows = signal(ROWS);
    using app = mounted(100, undefined, rows);
    app.send(80);
    app.frame();
    set(rows, 40);
    app.frame();
    expect(app.shown()).toEqual(range(40, 79));
    expect(app.log.scrollTop).toBe(40 * ROW);
    expect(app.log.style.height).toBe(`${40 * ROW}px`);
  });

  test("a box given fewer rows keeps no row it has no use for", () => {
    expect.assertions(2);
    const rows = signal(ROWS);
    using app = mounted(100, undefined, rows);
    app.send(80);
    app.frame();
    set(rows, 10);
    app.frame();
    expect(app.shown()).toEqual(range(70, 79));
    expect(app.log.querySelectorAll(".lines > div")).toHaveLength(11);
  });

  test("scrolled up, the window stays where it is as lines come", () => {
    expect.assertions(1);
    using app = mounted();
    app.send(40);
    app.frame();
    app.scroll(0);
    app.frame();
    app.send(10);
    app.frame();
    expect(app.shown()).toEqual(range(0, ROWS));
  });

  test("scrolled up, the window keeps its top line as older lines are dropped", () => {
    expect.assertions(2);
    using app = mounted(50);
    app.send(50);
    app.frame();
    app.scroll(10 * ROW);
    app.frame();
    app.send(5); // drops lines 0 to 4
    app.frame();
    expect(app.shown()[0]).toBe("line 10");
    expect(app.log.scrollTop).toBe(5 * ROW);
  });

  test("scrolled up, a top line that was dropped leaves the window on the oldest line", () => {
    expect.assertions(1);
    using app = mounted(50);
    app.send(50);
    app.frame();
    app.scroll(0);
    app.frame();
    app.send(5);
    app.frame();
    expect(app.shown()[0]).toBe("line 5");
  });

  test("scrolled within a row, the window keeps that offset as older lines are dropped", () => {
    expect.assertions(1);
    using app = mounted(50);
    app.send(50);
    app.frame();
    app.scroll(10 * ROW + 7);
    app.frame();
    app.send(5);
    app.frame();
    expect(app.log.scrollTop).toBe(5 * ROW + 7);
  });

  test("scrolled up, a button counts the lines that came since", () => {
    expect.assertions(2);
    using app = mounted();
    app.send(40);
    app.frame();
    app.scroll(0);
    app.send(10);
    app.send(1);
    app.frame();
    expect(app.more.hidden).toBe(false);
    expect(app.more.textContent).toBe("11 new lines");
  });

  test("scrolled up, lines that came since the last paint count as new", () => {
    expect.assertions(1);
    using app = mounted();
    app.send(40);
    app.frame();
    app.send(10); // not painted yet
    app.scroll(0);
    app.frame();
    expect(app.more.textContent).toBe("10 new lines");
  });

  test("scrolling further up keeps the count of new lines", () => {
    expect.assertions(1);
    using app = mounted();
    app.send(60);
    app.frame();
    app.scroll(30 * ROW);
    app.frame();
    app.send(5);
    app.frame();
    app.scroll(10 * ROW);
    app.frame();
    expect(app.more.textContent).toBe("5 new lines");
  });

  test("the button counts only the new lines the filters let through", () => {
    expect.assertions(1);
    using app = mounted();
    app.send(40);
    app.frame();
    app.toggle("Debug");
    app.scroll(0);
    app.send(5, "debug");
    app.send(2, "info");
    app.frame();
    expect(app.more.textContent).toBe("2 new lines");
  });

  test("the button says one new line in the singular", () => {
    expect.assertions(1);
    using app = mounted();
    app.send(40);
    app.frame();
    app.scroll(0);
    app.send(1);
    app.frame();
    expect(app.more.textContent).toBe("1 new line");
  });

  test("following, the button is hidden", () => {
    expect.assertions(1);
    using app = mounted();
    app.send(40);
    app.frame();
    expect(app.more.hidden).toBe(true);
  });

  test("the button follows again: the window shows the last lines", () => {
    expect.assertions(2);
    using app = mounted();
    app.send(40);
    app.frame();
    app.scroll(0);
    app.send(10);
    app.frame();
    app.more.click();
    app.frame();
    expect(app.shown()).toEqual(range(50 - ROWS, 49));
    expect(app.more.hidden).toBe(true);
  });

  test("the button gives the focus to the log as it hides", () => {
    expect.assertions(1);
    using app = mounted();
    app.send(40);
    app.frame();
    app.scroll(0);
    app.frame();
    app.more.focus();
    app.more.click();
    app.frame();
    expect(document.activeElement?.getAttribute("role")).toBe("region");
  });

  test("scrolling back to the end follows again", () => {
    expect.assertions(1);
    using app = mounted();
    app.send(40);
    app.frame();
    app.scroll(0);
    app.frame();
    app.scroll((40 - ROWS) * ROW);
    app.send(10);
    app.frame();
    expect(app.shown()).toEqual(range(50 - ROWS, 49));
  });

  test("a scroll of 3 pixels up stops following: the paint does not snap it back", () => {
    expect.assertions(1);
    using app = mounted();
    app.send(40);
    app.frame();
    app.scroll((40 - ROWS) * ROW - 3);
    app.send(10);
    app.frame();
    expect(app.log.scrollTop).toBe((40 - ROWS) * ROW - 3);
  });

  test("scrolling to within 2 pixels of the end, as on a zoomed page, follows again", () => {
    expect.assertions(1);
    using app = mounted();
    app.send(40);
    app.frame();
    app.scroll((40 - ROWS) * ROW - 10);
    app.frame();
    app.scroll((40 - ROWS) * ROW - 2); // in the same row
    app.send(10);
    app.frame();
    expect(app.shown()).toEqual(range(50 - ROWS, 49));
  });

  test("the focused button, hidden by a scroll to the end, gives the focus to the log", () => {
    expect.assertions(1);
    using app = mounted();
    app.send(40);
    app.frame();
    app.scroll(0);
    app.frame();
    app.more.focus();
    app.scroll((40 - ROWS) * ROW);
    app.frame();
    expect(document.activeElement?.getAttribute("role")).toBe("region");
  });

  test("hiding a level hides its lines at the next frame, with no new line", () => {
    expect.assertions(1);
    using app = mounted();
    app.send(2, "debug");
    app.send(2, "error");
    app.frame();
    app.toggle("Debug");
    app.frame();
    expect(app.shown()).toEqual(range(2, 3));
  });

  test("showing a level again shows its lines", () => {
    expect.assertions(1);
    using app = mounted();
    app.send(2, "debug");
    app.send(2, "error");
    app.frame();
    app.toggle("Debug");
    app.frame();
    app.toggle("Debug");
    app.frame();
    expect(app.shown()).toEqual(range(0, 3));
  });

  test("hiding an instance hides its lines", () => {
    expect.assertions(1);
    using app = mounted();
    app.send(2, "info", "web-1");
    app.send(2, "info", "web-2");
    app.frame();
    app.toggle("web-1");
    app.frame();
    expect(app.shown()).toEqual(range(2, 3));
  });

  test("scrolled up, a filter keeps the window on its top line", () => {
    expect.assertions(1);
    using app = mounted();
    for (let batch = 0; batch < 40; batch++) {
      app.send(1, "debug");
      app.send(1, "info");
    }
    app.frame();
    app.scroll(5 * ROW); // "line 5", an info line
    app.frame();
    app.toggle("Debug");
    app.frame();
    expect(app.shown()[0]).toBe("line 5");
  });

  test("scrolled up, a filter that hides the top line and all after it shows the lines before", () => {
    expect.assertions(1);
    using app = mounted();
    app.send(30, "debug");
    app.send(40, "info");
    app.frame();
    app.scroll(35 * ROW); // "line 35", an info line
    app.frame();
    app.toggle("Info");
    app.frame();
    expect(app.shown()).toEqual(range(30 - ROWS, 29));
  });

  test("scrolled up near the end, a filter that leaves few lines keeps the rows in the box", () => {
    expect.assertions(1);
    using app = mounted();
    for (let batch = 0; batch < 40; batch++) {
      app.send(1, "debug");
      app.send(1, "info");
    }
    app.frame();
    app.scroll((80 - ROWS) * ROW - 3);
    app.frame();
    app.toggle("Debug");
    app.frame();
    // The last rows of the 40 info lines, at the end of their shorter box: no blank band above
    expect(app.log.querySelector<HTMLElement>(".lines")!.style.transform).toBe(
      `translateY(${(40 - ROWS) * ROW}px)`,
    );
  });

  test("a filter that changes no line shown rewrites no row", () => {
    expect.assertions(1);
    using app = mounted();
    app.send(40);
    app.frame();
    const observer = new window.MutationObserver(() => {});
    observer.observe(app.log, { characterData: true, subtree: true });
    app.toggle("Warn");
    app.frame();
    const records = observer.takeRecords().map(({ type }) => type);
    observer.disconnect();
    expect(records).toEqual([]);
  });

  test("filters that hide every line say so", () => {
    expect.assertions(2);
    using app = mounted();
    app.send(2, "warn");
    app.frame();
    app.toggle("Warn");
    app.frame();
    const empty = app.parent.querySelector<HTMLElement>(".logs > p:not([role])")!;
    expect(app.shown()).toEqual([]);
    expect([empty.hidden, empty.textContent]).toEqual([false, "The filters hide every line."]);
  });

  test("before any line, the log says so", () => {
    expect.assertions(1);
    using app = mounted();
    const empty = app.parent.querySelector<HTMLElement>(".logs > p:not([role])")!;
    expect([empty.hidden, empty.textContent]).toEqual([false, "No lines yet."]);
  });

  test("with lines shown, the note is hidden", () => {
    expect.assertions(1);
    using app = mounted();
    app.send(1);
    app.frame();
    expect(app.parent.querySelector<HTMLElement>(".logs > p:not([role])")!.hidden).toBe(true);
  });

  test("the counts show the lines held, per level", () => {
    expect.assertions(1);
    using app = mounted(4);
    app.send(3, "debug");
    app.send(3, "error"); // drops two debug lines
    app.frame();
    expect(["Debug", "Info", "Warn", "Error"].map((name) => app.count(name))).toEqual([
      "1",
      "0",
      "0",
      "3",
    ]);
  });

  test("an instance's toggle comes with its first line", () => {
    expect.assertions(1);
    using app = mounted();
    app.send(1, "info", "web-2");
    app.send(1, "info", "import-job");
    const toggles = app.parent.querySelectorAll<HTMLInputElement>('[name="instance"]');
    expect([...toggles].map((toggle) => toggle.value)).toEqual(["web-2", "import-job"]);
  });

  test("an instance joining leaves the toggles before it as they were: check and focus", () => {
    expect.assertions(2);
    using app = mounted();
    app.send(1, "info", "web-1");
    app.send(1, "info", "web-2");
    app.box("web-1").focus();
    app.toggle("web-1");
    app.send(1, "info", "import-job");
    expect(app.box("web-1").checked).toBe(false);
    expect((document.activeElement as HTMLInputElement | null)?.value).toBe("web-1");
  });

  test("the status says the stream is connected", () => {
    expect.assertions(1);
    using app = mounted();
    expect(app.status()).toBe("Connected");
  });

  test("the status is the only live region: the lines and counts change too often", () => {
    expect.assertions(1);
    using app = mounted();
    const live = app.parent.querySelectorAll('[aria-live], [role="status"], [role="log"]');
    expect([...live].map((node) => node.textContent)).toEqual(["Connected"]);
  });

  test("Live unchecked closes the stream, and the status says so", () => {
    expect.assertions(2);
    using app = mounted();
    app.toggle("Live");
    expect(app.closed()).toBe(1);
    expect(app.status()).toBe("Disconnected");
  });

  test("Live checked again opens a new stream", () => {
    expect.assertions(2);
    using app = mounted();
    app.toggle("Live");
    app.toggle("Live");
    expect(app.opened()).toBe(2);
    expect(app.status()).toBe("Connected");
  });

  test("two logs of one tail share one stream, open until both go", () => {
    expect.assertions(3);
    const shared = stream(100);
    using first = mounted(100, shared);
    using second = mounted(100, shared);
    expect(shared.opened()).toBe(1);
    first.unmount();
    expect(shared.tail.connected.v).toBe(true);
    second.unmount();
    expect(shared.tail.connected.v).toBe(false);
  });
});

describe("Logs' unmount", () => {
  test("removes the log", () => {
    expect.assertions(1);
    using app = mounted();
    app.unmount();
    expect(app.parent.childNodes).toHaveLength(0);
  });

  test("closes the stream", () => {
    expect.assertions(1);
    using app = mounted();
    app.unmount();
    expect(app.closed()).toBe(1);
  });

  test("with Live unchecked, releases nothing more", () => {
    expect.assertions(1);
    const shared = stream(100);
    using other = mounted(100, shared);
    using app = mounted(100, shared);
    app.toggle("Live");
    app.unmount();
    expect(other.status()).toBe("Connected");
  });

  test("after Live unchecked and checked again, closes the stream", () => {
    expect.assertions(1);
    using app = mounted();
    app.toggle("Live");
    app.toggle("Live");
    app.unmount();
    expect(app.closed()).toBe(2);
  });

  test("drops the frame it asked for, while the stream goes on for another log", () => {
    expect.assertions(1);
    const shared = stream(100);
    using other = mounted(100, shared);
    using app = mounted(100, shared);
    const { log } = app;
    shared.send(5); // a frame waits
    app.unmount();
    app.frame();
    shared.send(5);
    app.frame();
    other.frame();
    expect(log.textContent).toBe("");
  });

  test("stops painting the status", () => {
    expect.assertions(1);
    const shared = stream(100);
    using other = mounted(100, shared);
    using app = mounted(100, shared);
    const status = app.parent.querySelector('[role="status"]')!;
    app.unmount();
    other.toggle("Live");
    expect(status.textContent).toBe("Connected");
  });

  test("stops listing the instances", () => {
    expect.assertions(2);
    const shared = stream(100);
    using other = mounted(100, shared);
    using app = mounted(100, shared);
    const form = app.parent.querySelector("form")!;
    app.unmount();
    shared.send(1, "info", "web-2");
    expect(other.box("web-2").value).toBe("web-2"); // guard: web-2 joined
    expect(form.querySelectorAll('[name="instance"]')).toHaveLength(0);
  });
});
