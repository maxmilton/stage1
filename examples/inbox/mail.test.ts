// The mail without the DOM: what it shows as the server answers, in each order the answers can
// come in. The server answers only when told; the undo window runs on Bun's fake timers.

import { describe, expect, jest, test } from "bun:test";
import { dispose, get, sub, within } from "stage1";
import { type Hold, Mail, type Outgoing, type Server, type Summary } from "./mail.ts";

const UNDO = 5000;

/** Lets the promise callbacks of what was answered run: one task, as a browser's network gives. */
const settled = (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

interface Call {
  readonly path: string;
  readonly abort: AbortSignal;
  readonly settle: (value?: unknown, error?: Error) => void;
}

/**
 * A mail over a server that answers only when told, even what was aborted (an answer already on
 * its way). A message's id is its subject. Disposed at the end of the block (`using`).
 */
const open = () => {
  jest.useFakeTimers();
  const calls: Call[] = [];
  const call = <T>(path: string, abort: AbortSignal): Promise<T> =>
    new Promise((resolve, reject) => {
      calls.push({
        path,
        abort,
        settle: (value, error) => {
          if (error) reject(error);
          else resolve(value as T);
        },
      });
    });
  const server: Server = {
    list: (abort) => call("list", abort),
    message: () => Promise.reject(new Error("not asked here")),
    send: (message, abort) => call(`send ${message.subject}`, abort),
  };
  // The undo windows still open, on Bun's fake timers
  const windows = new Set<ReturnType<typeof setTimeout>>();
  const hold: Hold = (start) => {
    const timer = setTimeout(() => {
      windows.delete(timer);
      start();
    }, UNDO);
    windows.add(timer);
    return () => {
      windows.delete(timer);
      clearTimeout(timer);
    };
  };
  let subject = "";
  const mail = new Mail(server, hold, () => subject);
  const answer = async (path: string, value?: unknown, error?: Error): Promise<void> => {
    const found = calls.findLast((each) => each.path === path);
    if (!found) throw new Error(`no ${path}`);
    found.settle(value, error);
    await settled();
  };
  return {
    mail,
    send: (title: string): void => {
      subject = title;
      mail.send({ to: "grace@example.com", subject, body: "" });
    },
    /** The send of `title`, as the list shows it. */
    record: (title: string): Outgoing => {
      const found = get(mail.shown).find((item) => item.id === title);
      if (!found || !("state" in found)) throw new Error(`no send of ${title}`);
      return found;
    },
    /** Answers the last list asked for with the messages titled `titles`. */
    list: (...titles: string[]): Promise<void> =>
      answer(
        "list",
        titles.map((title): Summary => ({ id: title, from: "Ada", subject: title })),
      ),
    /** Answers the send of `title`, or fails it with `error`. */
    answer: (title: string, error?: Error): Promise<void> =>
      answer(`send ${title}`, undefined, error),
    /** What the list shows: each message's subject, and its send's state if it has one. */
    shown: (): string[] =>
      get(mail.shown).map((item) =>
        "state" in item ? `${item.subject} (${item.state})` : item.subject,
      ),
    /** The paths of the calls made so far. */
    paths: (): string[] => calls.map((each) => each.path),
    /** How many undo windows are open. */
    windows: (): number => windows.size,
    /** Whether each call so far was aborted. */
    aborted: (): boolean[] => calls.map((each) => each.abort.aborted),
    [Symbol.dispose]: (): void => {
      dispose(mail.root);
      jest.useRealTimers();
    },
  };
};

// These tests replace the global clock.
describe.serial("Mail: the list", () => {
  test("shows what the server lists", async () => {
    expect.assertions(1);
    using box = open();
    await box.list("Lunch", "Patch");
    expect(box.shown()).toEqual(["Lunch", "Patch"]);
  });

  test("a refresh while the list loads asks for it once", async () => {
    expect.assertions(1);
    using box = open();
    await box.list("Lunch");
    box.mail.refresh();
    box.mail.refresh();
    expect(box.paths()).toEqual(["list", "list"]);
  });
});

describe.serial("Mail: sending", () => {
  test("an observer can undo a send as soon as it appears", () => {
    expect.assertions(1);
    using box = open();
    within(box.mail.root, () =>
      sub(box.mail.shown, (items) => {
        const item = items.at(0);
        if (item && "state" in item && item.state === "held") box.mail.cancel(item.id);
      }),
    );
    box.send("Hello");
    jest.advanceTimersByTime(UNDO);
    expect([box.shown(), box.paths()]).toEqual([[], ["list"]]);
  });

  test("signing out on the transition to sending prevents the request", () => {
    expect.assertions(1);
    using box = open();
    within(box.mail.root, () =>
      sub(box.mail.shown, (items) => {
        const item = items.at(0);
        if (item && "state" in item && item.state === "sending") dispose(box.mail.root);
      }),
    );
    box.send("Hello");
    jest.advanceTimersByTime(UNDO);
    expect(box.paths()).toEqual(["list"]);
  });

  test("a send shows at once, first, held", async () => {
    expect.assertions(1);
    using box = open();
    await box.list("Lunch");
    box.send("Hello");
    expect(box.shown()).toEqual(["Hello (held)", "Lunch"]);
  });

  test("a send reaches the server only when the undo window ends", () => {
    expect.assertions(1);
    using box = open();
    box.send("Hello");
    jest.advanceTimersByTime(UNDO - 1);
    const before = box.paths();
    jest.advanceTimersByTime(1);
    expect([before, box.paths()]).toEqual([["list"], ["list", "send Hello"]]);
  });

  test("a send on its way shows as sending", () => {
    expect.assertions(1);
    using box = open();
    box.send("Hello");
    jest.advanceTimersByTime(UNDO);
    expect(box.shown()).toEqual(["Hello (sending)"]);
  });

  test("Undo within the window takes the message back", async () => {
    expect.assertions(1);
    using box = open();
    await box.list("Lunch");
    box.send("Hello");
    box.mail.cancel("Hello");
    expect(box.shown()).toEqual(["Lunch"]);
  });

  test("Undo cancels the send's timer", () => {
    expect.assertions(1);
    using box = open();
    box.send("Hello");
    box.mail.cancel("Hello");
    expect(box.windows()).toBe(0);
  });

  test("a confirmed send shows as sent", async () => {
    expect.assertions(1);
    using box = open();
    await box.list("Lunch");
    box.send("Hello");
    jest.advanceTimersByTime(UNDO);
    await box.answer("Hello");
    expect(box.shown()).toEqual(["Hello (sent)", "Lunch"]);
  });

  test("a failed send shows as failed", async () => {
    expect.assertions(1);
    using box = open();
    box.send("Hello");
    jest.advanceTimersByTime(UNDO);
    await box.answer("Hello", new Error("503"));
    expect(box.shown()).toEqual(["Hello (failed)"]);
  });

  test.each([
    ["One", "Two"],
    ["Two", "One"],
  ])("two sends on their way both stay, %s settling first", async (first, second) => {
    expect.assertions(1);
    using box = open();
    box.send("One");
    box.send("Two");
    jest.advanceTimersByTime(UNDO);
    // One fails, Two goes through
    const failure = (title: string) => (title === "One" ? new Error("503") : undefined);
    await box.answer(first, failure(first));
    await box.answer(second, failure(second));
    expect(box.shown()).toEqual(["Two (sent)", "One (failed)"]);
  });

  test("Retry sends the failed message again, at once", async () => {
    expect.assertions(1);
    using box = open();
    box.send("Hello");
    jest.advanceTimersByTime(UNDO);
    await box.answer("Hello", new Error("503"));
    box.mail.retry(box.record("Hello"));
    expect(box.paths()).toEqual(["list", "send Hello", "send Hello"]);
  });

  test("Retry keeps the message in its place", async () => {
    expect.assertions(1);
    using box = open();
    box.send("One");
    box.send("Two");
    jest.advanceTimersByTime(UNDO);
    await box.answer("One", new Error("503"));
    box.mail.retry(box.record("One"));
    expect(box.shown()).toEqual(["Two (sending)", "One (sending)"]);
  });

  test("a retried message that goes through shows once, as sent", async () => {
    expect.assertions(1);
    using box = open();
    box.send("Hello");
    jest.advanceTimersByTime(UNDO);
    await box.answer("Hello", new Error("503"));
    box.mail.retry(box.record("Hello"));
    await box.answer("Hello");
    expect(box.shown()).toEqual(["Hello (sent)"]);
  });

  test("Discard takes a failed message away", async () => {
    expect.assertions(1);
    using box = open();
    await box.list("Lunch");
    box.send("Hello");
    jest.advanceTimersByTime(UNDO);
    await box.answer("Hello", new Error("503"));
    box.mail.cancel("Hello");
    expect(box.shown()).toEqual(["Lunch"]);
  });
});

describe.serial("Mail: a send and the list's loads", () => {
  test("a list that lands while a message is on its way keeps it", async () => {
    expect.assertions(1);
    using box = open();
    await box.list("Lunch");
    box.send("Hello");
    jest.advanceTimersByTime(UNDO);
    box.mail.refresh();
    await box.list("Lunch");
    expect(box.shown()).toEqual(["Hello (sending)", "Lunch"]);
  });

  test("a send confirmed while the list loads shows once when that list has it", async () => {
    expect.assertions(1);
    using box = open();
    await box.list("Lunch");
    box.send("Hello");
    jest.advanceTimersByTime(UNDO);
    box.mail.refresh();
    await box.answer("Hello");
    await box.list("Hello", "Lunch");
    expect(box.shown()).toEqual(["Hello", "Lunch"]);
  });

  test("a send confirmed while the list loads stays when that list lacks it", async () => {
    expect.assertions(1);
    using box = open();
    await box.list("Lunch");
    box.send("Hello");
    jest.advanceTimersByTime(UNDO);
    box.mail.refresh();
    await box.answer("Hello");
    // Asked before the server had it
    await box.list("Lunch");
    expect(box.shown()).toEqual(["Hello (sent)", "Lunch"]);
  });

  test("a list asked after a send was confirmed is the server's word: a message it lacks goes", async () => {
    expect.assertions(1);
    using box = open();
    await box.list("Lunch");
    box.send("Hello");
    jest.advanceTimersByTime(UNDO);
    await box.answer("Hello");
    box.mail.refresh();
    // Deleted from another client
    await box.list("Lunch");
    expect(box.shown()).toEqual(["Lunch"]);
  });
});

describe.serial("Mail: sending, as Sign out reads it", () => {
  test("is true while a message is held", () => {
    expect.assertions(1);
    using box = open();
    box.send("Hello");
    expect(get(box.mail.sending)).toBe(true);
  });

  test("is true while a message is on its way", () => {
    expect.assertions(1);
    using box = open();
    box.send("Hello");
    jest.advanceTimersByTime(UNDO);
    expect(get(box.mail.sending)).toBe(true);
  });

  test.each([
    ["failed", new Error("503")],
    ["was confirmed", undefined],
  ])("is false once the only send %s", async (_, error) => {
    expect.assertions(1);
    using box = open();
    box.send("Hello");
    jest.advanceTimersByTime(UNDO);
    await box.answer("Hello", error);
    expect(get(box.mail.sending)).toBe(false);
  });
});

describe.serial("Mail: its root", () => {
  test("disposed, aborts the list's load and every send on its way", () => {
    expect.assertions(1);
    using box = open();
    box.send("Hello");
    jest.advanceTimersByTime(UNDO);
    dispose(box.mail.root);
    expect(box.aborted()).toEqual([true, true]);
  });

  test("disposed, cancels every held send's timer", () => {
    expect.assertions(1);
    using box = open();
    box.send("Hello");
    dispose(box.mail.root);
    expect(box.windows()).toBe(0);
  });

  test("disposed, takes a later send nowhere", () => {
    expect.assertions(1);
    using box = open();
    dispose(box.mail.root);
    box.send("Hello");
    expect([box.shown(), box.windows()]).toEqual([[], 0]);
  });
});
