import { describe, expect, test } from "bun:test";
import { dispose, set, signal } from "stage1";
import type { Api, Comment, Item, Story, User } from "./api.ts";
import { App } from "./hacker-news.ts";

/** What the test server answers from; a test may replace any of it between answers. */
interface Data {
  /** Every feed's ids. */
  feed?: readonly number[];
  /** Stories unlike `story(id)`. */
  stories?: Readonly<Record<number, Story>>;
  items?: Readonly<Record<number, Item>>;
  users?: Readonly<Record<string, User>>;
}

interface Request {
  readonly path: string;
  readonly abort: AbortSignal;
  readonly settle: (error?: Error) => void;
}

const story = (id: number): Story => ({
  id,
  title: `Story ${id}`,
  url: `https://example.com/${id}`,
  domain: "example.com",
  points: id,
  user: "ada",
  timeAgo: "1 hour ago",
  commentsCount: 0,
});

const comment = (id: number, text: string, comments: readonly Comment[] = []): Comment => ({
  id,
  user: "grace",
  timeAgo: "5 minutes ago",
  text,
  comments,
});

const item = (id: number, comments: readonly Comment[]): Item => ({
  ...story(id),
  text: "",
  comments,
});

// New objects on every call, as each answer of a server is
const discussion = (): Comment[] => [
  comment(11, "first", [comment(12, "reply", [comment(13, "reply to reply")])]),
  comment(14, "second"),
];

const range = (from: number, to: number): number[] =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index);

const titled = (ids: readonly number[]): string[] => ids.map((id) => `Story ${id}`);

// A macrotask: the answers given before it, and their landings (microtasks), are done
const landed = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

/**
 * The reader at `at`, on a server that answers from `data` only when told. It answers even what
 * was aborted, as a server does whose answer is already on its way.
 */
const mount = (at: string, data: Data = {}) => {
  const asked: Request[] = [];
  let waiting: Request[] = [];
  const request = <T>(path: string, abort: AbortSignal, respond: () => T): Promise<T> =>
    new Promise((resolve, reject) => {
      const entry = {
        path,
        abort,
        settle: (error?: Error) => {
          if (error) reject(error);
          else resolve(respond());
        },
      };
      asked.push(entry);
      waiting.push(entry);
    });
  const api: Api = {
    feed: (name, abort) => request(`feed ${name}`, abort, () => data.feed ?? []),
    stories: (ids, abort) =>
      request(`stories ${ids.join(",")}`, abort, () =>
        ids.map((id) => data.stories?.[id] ?? story(id)),
      ),
    item: (id, abort) => request(`item ${id}`, abort, () => data.items?.[id] ?? null),
    user: (name, abort) => request(`user ${name}`, abort, () => data.users?.[name] ?? null),
  };
  const main = document.body.appendChild(document.createElement("main"));
  const hash = signal(at);
  const app = App(main, api, hash);
  return {
    main,
    hash,
    data,
    asked,
    /** Answers every request, and those the answers lead to, until none is waiting. */
    async answer(): Promise<void> {
      while (waiting.length > 0) {
        const now = waiting;
        waiting = [];
        for (const entry of now) entry.settle();
        // oxlint-disable-next-line no-await-in-loop -- a round's answers ask the next round's requests
        await landed();
      }
    },
    /** Fails every request waiting. */
    async fail(error: Error): Promise<void> {
      const now = waiting;
      waiting = [];
      for (const entry of now) entry.settle(error);
      await landed();
    },
    [Symbol.dispose](): void {
      dispose(app);
      main.remove();
    },
  };
};

const titles = (main: Element): (string | null)[] =>
  [...main.querySelectorAll("ol > li > a")].map((link) => link.textContent);

/** The pager's "Page x of y". */
const pager = (main: Element): string | null | undefined =>
  main.querySelector(".pager")?.childNodes[1]?.nodeValue;

/** What the page's status lines say, together. */
const status = (main: Element): string =>
  [...main.querySelectorAll(".status")].map((line) => line.firstChild!.nodeValue).join("");

const button = (main: Element, name: string): HTMLButtonElement =>
  [...main.querySelectorAll("button")].find((element) => element.textContent === name)!;

/** A thread's comments, as [text, replies] pairs. */
const outline = (thread: Element): unknown[] =>
  [...thread.children].map((row) => [
    row.querySelector("div > p")!.textContent,
    outline(row.querySelector("ul")!),
  ]);

describe("feed page", () => {
  test("lists the stories of the page its route names", async () => {
    expect.assertions(1);
    using page = mount("#/top/2", { feed: range(1, 65) });
    await page.answer();
    expect(titles(page.main)).toEqual(titled(range(31, 60)));
  });

  test("numbers its stories from the page's first", async () => {
    expect.assertions(1);
    using page = mount("#/top/2", { feed: range(1, 65) });
    await page.answer();
    expect(page.main.querySelector("ol")!.start).toBe(31);
  });

  test("links to the pages beside it", async () => {
    expect.assertions(1);
    using page = mount("#/new/2", { feed: range(1, 65) });
    await page.answer();
    const links = page.main.querySelectorAll("nav a");
    expect([...links].map((link) => link.getAttribute("href"))).toEqual(["#/new/1", "#/new/3"]);
  });

  test("past the last page, shows the last page", async () => {
    expect.assertions(2);
    using page = mount("#/top/9", { feed: range(1, 65) });
    await page.answer();
    expect(titles(page.main)).toEqual(titled(range(61, 65)));
    expect(page.main.querySelector("nav")!.textContent).toContain("Page 3 of 3");
  });

  test("links a question's title to its own discussion", async () => {
    expect.assertions(1);
    using page = mount("#/ask", {
      feed: [7],
      stories: { 7: { ...story(7), url: undefined, domain: undefined } },
    });
    await page.answer();
    expect(page.main.querySelector("ol > li > a")!.getAttribute("href")).toBe("#/item/7");
  });

  test("a failed load shows its error and a Retry button", async () => {
    expect.assertions(2);
    using page = mount("#/top", { feed: [1, 2] });
    await page.fail(new Error("offline"));
    expect(status(page.main)).toBe("offline");
    expect(button(page.main, "Retry").hidden).toBe(false);
  });

  test("Retry loads again in the same page", async () => {
    expect.assertions(2);
    using page = mount("#/top", { feed: [1, 2] });
    await page.fail(new Error("offline"));
    const section = page.main.firstElementChild;
    button(page.main, "Retry").click();
    await page.answer();
    expect(titles(page.main)).toEqual(titled([1, 2]));
    expect(page.main.firstElementChild).toBe(section);
  });

  test("Refresh keeps the stories shown while it loads", async () => {
    expect.assertions(2);
    using page = mount("#/top", { feed: [1, 2] });
    await page.answer();
    button(page.main, "Refresh").click();
    expect(status(page.main)).toBe("Loading…");
    expect(titles(page.main)).toEqual(titled([1, 2]));
  });

  test("Refresh keeps the row of each story still listed", async () => {
    expect.assertions(3);
    using page = mount("#/top", { feed: [1, 2, 3] });
    await page.answer();
    const [one, , three] = page.main.querySelectorAll("ol > li");
    page.data.feed = [3, 1, 4];
    button(page.main, "Refresh").click();
    await page.answer();
    const rows = page.main.querySelectorAll("ol > li");
    expect(titles(page.main)).toEqual(titled([3, 1, 4]));
    expect(rows[0]).toBe(three);
    expect(rows[1]).toBe(one);
  });
});

describe("feed page, loads in flight", () => {
  test("Refresh while the feed is on its way asks for it once", async () => {
    expect.assertions(1);
    using page = mount("#/top", { feed: [1, 2] });
    await page.answer();
    button(page.main, "Refresh").click();
    button(page.main, "Refresh").click();
    expect(page.asked.filter((request) => request.path === "feed top")).toHaveLength(2);
  });

  test("a page that failed to load keeps the pager and numbers of the rows it shows", async () => {
    expect.assertions(1);
    using page = mount("#/top/3", { feed: range(1, 65) });
    await page.answer();
    page.data.feed = range(1, 40);
    button(page.main, "Refresh").click();
    page.asked.at(-1)!.settle(); // the feed: page 3 no longer exists
    await page.fail(new Error("offline")); // the stories of the page now shown
    const ol = page.main.querySelector("ol")!;
    expect([pager(page.main), ol.start, titles(page.main)[0]]).toEqual([
      "Page 3 of 3",
      61,
      "Story 61",
    ]);
  });

  test("Retry, focused, gives the focus to its status line when it is done", async () => {
    expect.assertions(1);
    using page = mount("#/top", { feed: [1, 2] });
    await page.fail(new Error("offline"));
    const retry = button(page.main, "Retry");
    retry.focus();
    retry.click();
    await page.answer();
    expect(document.activeElement?.className).toBe("status");
  });
});

describe("item page", () => {
  test("shows each comment under the comment it answers", async () => {
    expect.assertions(1);
    using page = mount("#/item/1", { items: { 1: item(1, discussion()) } });
    await page.answer();
    expect(outline(page.main.querySelector(".thread")!)).toEqual([
      ["first", [["reply", [["reply to reply", []]]]]],
      ["second", []],
    ]);
  });

  test("collapsing a comment hides its text and replies", async () => {
    expect.assertions(2);
    using page = mount("#/item/1", { items: { 1: item(1, discussion()) } });
    await page.answer();
    const toggle = page.main.querySelector<HTMLButtonElement>(".thread button")!;
    toggle.click();
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect((toggle.parentElement!.nextElementSibling as HTMLElement).hidden).toBe(true);
  });

  test("Refresh keeps a collapsed reply collapsed", async () => {
    expect.assertions(1);
    using page = mount("#/item/1", { items: { 1: item(1, discussion()) } });
    await page.answer();
    page.main.querySelector<HTMLButtonElement>(".thread li li button")!.click();
    page.data.items = { 1: item(1, [comment(10, "newest"), ...discussion()]) };
    button(page.main, "Refresh").click();
    await page.answer();
    const reply = page.main.querySelector(".thread li li button")!;
    expect(reply.getAttribute("aria-expanded")).toBe("false");
  });

  test("Refresh shows a new reply under the comment it answers", async () => {
    expect.assertions(1);
    using page = mount("#/item/1", { items: { 1: item(1, discussion()) } });
    await page.answer();
    const [first, second] = discussion();
    page.data.items = {
      1: item(1, [{ ...first, comments: [comment(15, "late reply")] }, second]),
    };
    button(page.main, "Refresh").click();
    await page.answer();
    expect(outline(page.main.querySelector(".thread")!)).toEqual([
      ["first", [["late reply", []]]],
      ["second", []],
    ]);
  });

  test("Refresh shows a comment's edited text", async () => {
    expect.assertions(1);
    using page = mount("#/item/1", { items: { 1: item(1, [comment(11, "first")]) } });
    await page.answer();
    page.data.items = { 1: item(1, [comment(11, "first, edited")]) };
    button(page.main, "Refresh").click();
    await page.answer();
    expect(outline(page.main.querySelector(".thread")!)).toEqual([["first, edited", []]]);
  });

  test("an item gone by a refresh shows none of its story", async () => {
    expect.assertions(2);
    using page = mount("#/item/7", { items: { 7: item(7, discussion()) } });
    await page.answer();
    page.data.items = {};
    button(page.main, "Refresh").click();
    await page.answer();
    expect(page.main.querySelector("h1")!.textContent).toBe("No such item");
    expect(page.main.querySelectorAll(".thread li")).toHaveLength(0);
  });

  test("keeps the comment count hidden until the item has loaded", () => {
    expect.assertions(1);
    using page = mount("#/item/1");
    expect(page.main.querySelector("h2")!.hidden).toBe(true);
  });

  test("an unknown item's page says so", async () => {
    expect.assertions(1);
    using page = mount("#/item/404");
    await page.answer();
    expect(page.main.querySelector("h1")!.textContent).toBe("No such item");
  });
});

describe("user page", () => {
  const users = {
    ada: { id: "ada", created: "2008-01-14", karma: 61, about: "Notes.", submitted: [6, 5] },
  };

  test("shows the user", async () => {
    expect.assertions(1);
    using page = mount("#/user/ada", { users });
    await page.answer();
    expect(page.main.querySelector("dl")!.textContent).toBe("Created2008-01-14Karma61AboutNotes.");
  });

  test("keeps the Submissions heading hidden until the user has loaded", () => {
    expect.assertions(1);
    using page = mount("#/user/ada", { users });
    expect(page.main.querySelector("h2")!.hidden).toBe(true);
  });

  test("lists the user's stories once the user has loaded", async () => {
    expect.assertions(1);
    using page = mount("#/user/ada", { users });
    await page.answer();
    expect(titles(page.main)).toEqual(titled([6, 5]));
  });

  test("an unknown user's page says so", async () => {
    expect.assertions(1);
    using page = mount("#/user/nobody");
    await page.answer();
    expect(page.main.querySelector("h1")!.textContent).toBe("No such user");
  });

  test("an unknown user's page loads no stories", async () => {
    expect.assertions(1);
    using page = mount("#/user/nobody");
    await page.answer();
    expect(page.asked.map((request) => request.path)).toEqual(["user nobody"]);
  });
});

describe("routes", () => {
  test("leaving a page while it loads aborts its load", () => {
    expect.assertions(1);
    using page = mount("#/item/1");
    set(page.hash, "#/item/2");
    expect(page.asked[0].abort.aborted).toBe(true);
  });

  test("an answer for a page the user has left never shows", async () => {
    expect.assertions(1);
    using page = mount("#/item/1", { items: { 1: item(1, []), 2: item(2, []) } });
    set(page.hash, "#/item/2");
    await page.answer();
    expect(page.main.textContent).not.toContain("Story 1");
  });

  test("a new page takes focus to its heading", () => {
    expect.assertions(1);
    using page = mount("#/top");
    set(page.hash, "#/item/2");
    expect(document.activeElement?.tagName).toBe("H1");
  });

  test("an unknown route shows Page not found", () => {
    expect.assertions(1);
    using page = mount("#/jobs");
    expect(page.main.querySelector("h1")!.textContent).toBe("Page not found");
  });

  test("an unknown route links to the top stories", () => {
    expect.assertions(1);
    using page = mount("#/jobs");
    expect(page.main.querySelector("a")!.getAttribute("href")).toBe("#/");
  });

  test("disposing the app removes its page", () => {
    expect.assertions(1);
    const main = document.createElement("main");
    const app = App(main, {} as Api, signal("#/jobs"));
    dispose(app);
    expect(main.childNodes.length).toBe(0);
  });
});
