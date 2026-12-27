// What a user of the inbox sees, driven through its DOM. The server answers only when told; the
// undo window runs on Bun's fake timers. happy-dom moves no focus off a hidden button and fires no
// blur: inbox.e2e.ts shows the focus in browsers.

import { describe, expect, jest, test } from "bun:test";
import { dispose, scope } from "stage1";
import { Inbox } from "./inbox.ts";
import { type Hold, Mail, ME, type Message, type Server, type Summary } from "./mail.ts";

const UNDO = 5000;

const hold: Hold = (start) => {
  const timer = setTimeout(start, UNDO);
  return () => {
    clearTimeout(timer);
  };
};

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
 * The inbox in a `<main>`, under an app root that owns it and its mail, over a server that answers
 * only when told, even what was aborted (an answer already on its way). A message's id is its
 * subject. Disposed at the end of the block (`using`).
 */
const mounted = () => {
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
    message: (id, abort) => call(`message ${id}`, abort),
    send: (message, abort) => call(`send ${message.subject}`, abort),
  };
  const main = document.body.appendChild(document.createElement("main"));
  let subject = "";
  let signOuts = 0;
  const app = scope(() => {
    Inbox(main, new Mail(server, hold, () => subject), () => {
      signOuts++;
    });
  });
  const answer = async (path: string, value?: unknown, error?: Error): Promise<void> => {
    const found = calls.findLast((each) => each.path === path);
    if (!found) throw new Error(`no ${path}`);
    found.settle(value, error);
    await settled();
  };
  const find = <E extends Element>(selector: string, root: ParentNode = main): E => {
    const found = root.querySelector<E>(selector);
    if (!found) throw new Error(`nothing matches ${selector}`);
    return found;
  };
  /** The row of the message titled `title`. */
  const row = (title: string): HTMLLIElement => {
    const found = [...main.querySelectorAll("li")].find(
      (li) => li.querySelector("span")?.textContent === title,
    );
    if (!found) throw new Error(`no row ${title}`);
    return found;
  };
  /** The button named `name`, by its label or text. */
  const button = (name: string): HTMLButtonElement => {
    const found = [...main.querySelectorAll("button")].find(
      (each) => (each.getAttribute("aria-label") ?? each.textContent) === name,
    );
    if (!found) throw new Error(`no ${name} button`);
    return found;
  };
  /** Presses `target`, focused first as a press from the keyboard is. */
  const press = (target: HTMLElement): void => {
    target.focus();
    target.click();
  };
  return {
    main,
    signOuts: (): number => signOuts,
    find,
    row,
    button,
    press,
    /** Presses the button named `name`. */
    choose: (name: string): void => {
      press(button(name));
    },
    /** Presses the message of the row titled `title`. */
    read: (title: string): void => {
      press(find("[name=open]", row(title)));
    },
    /** Composes a message titled `title` to Grace, and sends it. */
    send: (title: string): void => {
      press(button("Compose"));
      find<HTMLInputElement>("[type=email]").value = "grace@example.com";
      find<HTMLInputElement>("input:not([type])").value = title;
      subject = title;
      press(button("Send"));
    },
    /** Answers the last list asked for with the messages titled `titles`. */
    list: (...titles: string[]): Promise<void> =>
      answer(
        "list",
        titles.map((title): Summary => ({ id: title, from: "Ada", subject: title })),
      ),
    /** Answers the last load of the message titled `title`. */
    open: (title: string): Promise<void> =>
      answer(`message ${title}`, {
        id: title,
        from: "Ada",
        to: ME,
        subject: title,
        body: `${title}, in full`,
      } satisfies Message),
    /** Answers the send of `title`, or fails it with `error`. */
    answer: (title: string, error?: Error): Promise<void> =>
      answer(`send ${title}`, undefined, error),
    /** Fails the last call to `path`. */
    fail: (path: string, error: Error): Promise<void> => answer(path, undefined, error),
    /** Each row: its sender, subject, and send's state if it has one. */
    rows: (): string[] =>
      Array.from(main.querySelectorAll("li"), (li) => {
        const [from, title] = li.querySelectorAll("b, span");
        const state = li.querySelector(".state")!.textContent;
        return `${from.textContent}: ${title.textContent}${state === "" ? "" : ` (${state})`}`;
      }),
    /** What has the focus: a row's message, a button's label, a field's label, or a heading. */
    focused: (): string | null => {
      const element = document.activeElement;
      if (element === null || element === document.body) return "nothing";
      if (element.getAttribute("name") === "open") {
        return `message ${element.lastElementChild?.textContent}`;
      }
      return (
        element.getAttribute("aria-label")
        ?? element.closest("label")?.firstChild?.textContent?.trim()
        ?? element.textContent
      );
    },
    /** The inbox's note (Sign out's) and its list's status. */
    notes: (): string[] =>
      Array.from(main.querySelectorAll(".inbox > [role=status]"), (each) => each.textContent),
    /** What the reading pane shows, or undefined without one. */
    pane: (): string | undefined => main.querySelector(".pane")?.textContent ?? undefined,
    /** The paths of the calls made so far, each with whether it was aborted. */
    calls: (): string[] =>
      calls.map((each) => `${each.path}${each.abort.aborted ? " (aborted)" : ""}`),
    app,
    [Symbol.dispose]: (): void => {
      dispose(app);
      // Also what a broken owner left behind, which the next test would find first
      document.body.textContent = "";
      jest.useRealTimers();
    },
  };
};

// These tests replace the global clock.
describe.serial("Inbox: the list", () => {
  test("shows each listed message's sender and subject", async () => {
    expect.assertions(1);
    using inbox = mounted();
    await inbox.list("Lunch", "Patch");
    expect(inbox.rows()).toEqual(["Ada: Lunch", "Ada: Patch"]);
  });

  test("says Loading… while the list loads", () => {
    expect.assertions(1);
    using inbox = mounted();
    expect(inbox.notes()).toEqual(["", "Loading…"]);
  });

  test("a list that fails to load says why", async () => {
    expect.assertions(1);
    using inbox = mounted();
    await inbox.fail("list", new Error("offline"));
    expect(inbox.notes()).toEqual(["", "Could not load messages: offline"]);
  });

  test("Refresh keeps the rows while it loads", async () => {
    expect.assertions(1);
    using inbox = mounted();
    await inbox.list("Lunch", "Patch");
    inbox.choose("Refresh");
    expect(inbox.rows()).toEqual(["Ada: Lunch", "Ada: Patch"]);
  });
});

describe.serial("Inbox: composing", () => {
  test("Compose opens a form, its To field focused", () => {
    expect.assertions(1);
    using inbox = mounted();
    inbox.choose("Compose");
    expect(inbox.focused()).toBe("To");
  });

  test("Send shows the message first, as being sent", async () => {
    expect.assertions(1);
    using inbox = mounted();
    await inbox.list("Lunch");
    inbox.send("Hello");
    expect(inbox.rows()).toEqual([`${ME}: Hello (Sending…)`, "Ada: Lunch"]);
  });

  test("Send closes the form and gives the focus to Compose", () => {
    expect.assertions(1);
    using inbox = mounted();
    inbox.send("Hello");
    expect([inbox.main.querySelectorAll("form").length, inbox.focused()]).toEqual([0, "Compose"]);
  });

  test("Close takes the form away and sends nothing", () => {
    expect.assertions(1);
    using inbox = mounted();
    inbox.choose("Compose");
    inbox.choose("Close");
    jest.advanceTimersByTime(UNDO);
    expect([inbox.main.querySelectorAll("form").length, inbox.calls()]).toEqual([0, ["list"]]);
  });

  test("Send with no recipient sends nothing", () => {
    expect.assertions(1);
    using inbox = mounted();
    inbox.choose("Compose");
    inbox.find<HTMLInputElement>("input:not([type])").value = "Hello";
    inbox.choose("Send");
    expect(inbox.rows()).toEqual([]);
  });

  test("a message whose form has gone is still sent", async () => {
    expect.assertions(1);
    using inbox = mounted();
    inbox.send("Hello");
    jest.advanceTimersByTime(UNDO);
    await inbox.answer("Hello");
    expect(inbox.rows()).toEqual([`${ME}: Hello (Sent)`]);
  });
});

describe.serial("Inbox: a sending message's row", () => {
  test("offers Undo while the message is held", () => {
    expect.assertions(1);
    using inbox = mounted();
    inbox.send("Hello");
    expect(inbox.button("Undo Hello").hidden).toBe(false);
  });

  test("offers no Undo once the message is on its way", () => {
    expect.assertions(1);
    using inbox = mounted();
    inbox.send("Hello");
    jest.advanceTimersByTime(UNDO);
    expect(inbox.button("Undo Hello").hidden).toBe(true);
  });

  test("Undo hands the focus to the next row's message", async () => {
    expect.assertions(1);
    using inbox = mounted();
    await inbox.list("Lunch");
    inbox.send("Hello");
    inbox.choose("Undo Hello");
    expect(inbox.focused()).toBe("message Lunch");
  });

  test("Undo on a middle row hands the focus to the next row's message, not the previous", async () => {
    expect.assertions(1);
    using inbox = mounted();
    await inbox.list("Lunch");
    inbox.send("One");
    inbox.send("Two");
    inbox.choose("Undo One");
    expect(inbox.focused()).toBe("message Lunch");
  });

  test("Undo on the last row hands the focus to the previous row's message", () => {
    expect.assertions(1);
    using inbox = mounted();
    inbox.send("One");
    inbox.send("Two");
    inbox.choose("Undo One");
    expect(inbox.focused()).toBe("message Two");
  });

  test("Undo on the only row hands the focus to the heading", () => {
    expect.assertions(1);
    using inbox = mounted();
    inbox.send("Hello");
    inbox.choose("Undo Hello");
    expect(inbox.focused()).toBe("Messages");
  });

  test("going on its way, a held message's row says Sending… no second time", () => {
    expect.assertions(1);
    using inbox = mounted();
    inbox.send("Hello");
    const observer = new MutationObserver(() => {});
    observer.observe(inbox.row("Hello").querySelector(".state")!, {
      characterData: true,
      childList: true,
      subtree: true,
    });
    jest.advanceTimersByTime(UNDO);
    const said = observer.takeRecords().map((record) => record.target.textContent);
    observer.disconnect();
    expect([inbox.rows(), said]).toEqual([[`${ME}: Hello (Sending…)`], []]);
  });

  test("the undo window ending under a focused Undo hands the focus to the row's message", () => {
    expect.assertions(1);
    using inbox = mounted();
    inbox.send("Hello");
    inbox.button("Undo Hello").focus();
    jest.advanceTimersByTime(UNDO);
    expect(inbox.focused()).toBe("message Hello");
  });

  test("a failed send says so and offers Retry and Discard", async () => {
    expect.assertions(1);
    using inbox = mounted();
    inbox.send("Hello");
    jest.advanceTimersByTime(UNDO);
    await inbox.answer("Hello", new Error("503"));
    expect([
      inbox.rows(),
      inbox.button("Retry Hello").hidden,
      inbox.button("Discard Hello").hidden,
    ]).toEqual([[`${ME}: Hello (Not sent)`], false, false]);
  });

  test("Discard takes the row away and sends nothing more", async () => {
    expect.assertions(1);
    using inbox = mounted();
    inbox.send("Hello");
    jest.advanceTimersByTime(UNDO);
    await inbox.answer("Hello", new Error("503"));
    inbox.choose("Discard Hello");
    expect([inbox.rows(), inbox.calls()]).toStrictEqual([[], ["list", "send Hello"]]);
  });

  test("Retry, focused, hands the focus to the row's message", async () => {
    expect.assertions(1);
    using inbox = mounted();
    inbox.send("Hello");
    jest.advanceTimersByTime(UNDO);
    await inbox.answer("Hello", new Error("503"));
    inbox.choose("Retry Hello");
    expect(inbox.focused()).toBe("message Hello");
  });

  test("a message the server does not have yet does not open", () => {
    expect.assertions(1);
    using inbox = mounted();
    inbox.send("Hello");
    inbox.read("Hello");
    expect(inbox.pane()).toBeUndefined();
  });

  test("a message the server confirmed opens", async () => {
    expect.assertions(1);
    using inbox = mounted();
    inbox.send("Hello");
    jest.advanceTimersByTime(UNDO);
    await inbox.answer("Hello");
    inbox.read("Hello");
    expect(inbox.calls().at(-1)).toBe("message Hello");
  });
});

describe.serial("Inbox: the reading pane", () => {
  test("shows the message opened once it loads", async () => {
    expect.assertions(1);
    using inbox = mounted();
    await inbox.list("Lunch");
    inbox.read("Lunch");
    await inbox.open("Lunch");
    expect(inbox.pane()).toBe(`LunchRefreshCloseFromAdaTo${ME}Lunch, in full`);
  });

  test("a message that fails to load says why", async () => {
    expect.assertions(1);
    using inbox = mounted();
    await inbox.list("Lunch");
    inbox.read("Lunch");
    await inbox.fail("message Lunch", new Error("gone"));
    expect(inbox.pane()).toBe("RefreshCloseFromToCould not load the message: gone");
  });

  test("marks the row of the message opened", async () => {
    expect.assertions(1);
    using inbox = mounted();
    await inbox.list("Lunch", "Patch");
    inbox.read("Patch");
    const current = [...inbox.main.querySelectorAll("[aria-current=true]")];
    expect(current.map((element) => element.lastElementChild?.textContent)).toEqual(["Patch"]);
  });

  test("a new selection aborts the last one's load", async () => {
    expect.assertions(1);
    using inbox = mounted();
    await inbox.list("Lunch", "Patch");
    inbox.read("Lunch");
    inbox.read("Patch");
    expect(inbox.calls()).toEqual(["list", "message Lunch (aborted)", "message Patch"]);
  });

  test("a new selection leaves one pane", async () => {
    expect.assertions(1);
    using inbox = mounted();
    await inbox.list("Lunch", "Patch");
    inbox.read("Lunch");
    await inbox.open("Lunch");
    inbox.read("Patch");
    expect(inbox.main.querySelectorAll(".pane").length).toBe(1);
  });

  test("an answer for the last selection never shows in the next one's pane", async () => {
    expect.assertions(1);
    using inbox = mounted();
    await inbox.list("Lunch", "Patch");
    inbox.read("Lunch");
    inbox.read("Patch");
    await inbox.open("Lunch");
    expect(inbox.pane()).not.toContain("Lunch");
  });

  test("Refresh keeps the pane and its text while it loads", async () => {
    expect.assertions(1);
    using inbox = mounted();
    await inbox.list("Lunch");
    inbox.read("Lunch");
    await inbox.open("Lunch");
    const pane = inbox.find(".pane");
    inbox.choose("Refresh message");
    expect([pane.isConnected, inbox.pane()]).toEqual([
      true,
      `LunchRefreshCloseFromAdaTo${ME}Loading…Lunch, in full`,
    ]);
  });

  test("Refresh rewrites no text it already shows: a selection in it stays", async () => {
    expect.assertions(1);
    using inbox = mounted();
    await inbox.list("Lunch");
    inbox.read("Lunch");
    await inbox.open("Lunch");
    const text = inbox.find(".body").firstChild!;
    inbox.choose("Refresh message");
    await inbox.open("Lunch");
    expect(text.isConnected).toBe(true);
  });

  test("Refresh while the message loads joins that load", async () => {
    expect.assertions(1);
    using inbox = mounted();
    await inbox.list("Lunch");
    inbox.read("Lunch");
    inbox.choose("Refresh message");
    expect(inbox.calls()).toEqual(["list", "message Lunch"]);
  });

  test("Close aborts the pane's load", async () => {
    expect.assertions(1);
    using inbox = mounted();
    await inbox.list("Lunch");
    inbox.read("Lunch");
    inbox.choose("Close message");
    expect(inbox.calls()).toEqual(["list", "message Lunch (aborted)"]);
  });

  test("Close takes the pane away", async () => {
    expect.assertions(1);
    using inbox = mounted();
    await inbox.list("Lunch");
    inbox.read("Lunch");
    await inbox.open("Lunch");
    inbox.choose("Close message");
    expect(inbox.pane()).toBeUndefined();
  });

  test("Close hands the focus to the message's row", async () => {
    expect.assertions(1);
    using inbox = mounted();
    await inbox.list("Lunch", "Patch");
    inbox.read("Lunch");
    inbox.choose("Close message");
    expect(inbox.focused()).toBe("message Lunch");
  });

  test("Close, once a reload took the message's row away, hands the focus to the heading", async () => {
    expect.assertions(1);
    using inbox = mounted();
    await inbox.list("Lunch", "Patch");
    inbox.read("Patch");
    inbox.choose("Refresh");
    await inbox.list("Lunch");
    inbox.choose("Close message");
    expect(inbox.focused()).toBe("Messages");
  });

  test("the selection outlives a reload of the list", async () => {
    expect.assertions(1);
    using inbox = mounted();
    await inbox.list("Lunch", "Patch");
    inbox.read("Patch");
    inbox.choose("Refresh");
    await inbox.list("Memo", "Lunch", "Patch");
    expect(inbox.row("Patch").firstElementChild!.getAttribute("aria-current")).toBe("true");
  });

  test("a row made again for the message opened is marked", async () => {
    expect.assertions(1);
    using inbox = mounted();
    await inbox.list("Lunch", "Patch");
    inbox.read("Patch");
    inbox.choose("Refresh");
    await inbox.list("Lunch");
    inbox.choose("Refresh");
    await inbox.list("Lunch", "Patch");
    expect(inbox.row("Patch").firstElementChild!.getAttribute("aria-current")).toBe("true");
  });
});

describe.serial("Inbox: Sign out", () => {
  test("waits while a message is being sent", () => {
    expect.assertions(1);
    using inbox = mounted();
    inbox.send("Hello");
    inbox.choose("Sign out");
    expect(inbox.signOuts()).toBe(0);
  });

  test("says that it waits", () => {
    expect.assertions(1);
    using inbox = mounted();
    inbox.send("Hello");
    inbox.choose("Sign out");
    expect(inbox.notes()[0]).toBe("Signing out once every message is sent…");
  });

  test("signs out once the message is sent", async () => {
    expect.assertions(1);
    using inbox = mounted();
    inbox.send("Hello");
    inbox.choose("Sign out");
    jest.advanceTimersByTime(UNDO);
    await inbox.answer("Hello");
    expect(inbox.signOuts()).toBe(1);
  });

  test("signs out once, though a send starts and ends after", () => {
    expect.assertions(1);
    using inbox = mounted();
    inbox.choose("Sign out");
    inbox.send("Hello");
    inbox.choose("Undo Hello");
    expect(inbox.signOuts()).toBe(1);
  });

  test("pressed twice, signs out once", async () => {
    expect.assertions(1);
    using inbox = mounted();
    inbox.send("Hello");
    inbox.choose("Sign out");
    inbox.choose("Sign out");
    jest.advanceTimersByTime(UNDO);
    await inbox.answer("Hello");
    expect(inbox.signOuts()).toBe(1);
  });
});

describe.serial("Inbox: the app's root", () => {
  test("disposed, aborts the list's load, every send, and the pane's load", async () => {
    expect.assertions(1);
    using inbox = mounted();
    await inbox.list("Lunch");
    inbox.send("Hello");
    jest.advanceTimersByTime(UNDO);
    inbox.read("Lunch");
    inbox.choose("Refresh");
    dispose(inbox.app);
    expect(inbox.calls()).toEqual([
      "list",
      "send Hello (aborted)",
      "message Lunch (aborted)",
      "list (aborted)",
    ]);
  });

  test("disposed, leaves nothing of the inbox", () => {
    expect.assertions(1);
    using inbox = mounted();
    inbox.send("Hello");
    dispose(inbox.app);
    expect(inbox.main.childNodes.length).toBe(0);
  });
});
