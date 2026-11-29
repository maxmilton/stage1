import { describe, expect, test } from "bun:test";
import { dispose, get, set, type Signal, signal } from "stage1";
import { type Call, loader } from "../../test/fixtures/async.ts";
import { type User as Author, type Post, Posts } from "./dependent-requests.ts";

/** The text of each `li` under `parent`, in order. */
const rows = (parent: Element): string[] =>
  Array.from(parent.querySelectorAll("li"), (li) => li.textContent);

describe("examples/dependent-requests/dependent-requests.ts: Posts", () => {
  /**
   * Posts for the user named "ada" in a new parent; disposed at the end of the block. Both loaders
   * read `lang`, as a locale would.
   */
  const page = (): {
    name: Signal<string>;
    lang: Signal<string>;
    users: Call<string, Author>[];
    posts: Call<number, readonly Post[]>[];
    heading: () => string | undefined;
    status: () => string | undefined;
    rows: () => string[];
    loading: () => boolean | undefined;
    hidden: () => HTMLElement["hidden"] | undefined;
  } & Disposable => {
    const parent = document.createElement("div");
    const name = signal("ada");
    const lang = signal("en");
    const users = loader<string, Author>();
    const posts = loader<number, readonly Post[]>();
    const p = Posts(
      parent,
      name,
      (key) => {
        get(lang);
        return users.load(key);
      },
      (key) => {
        get(lang);
        return posts.load(key);
      },
    );
    return {
      name,
      lang,
      users: users.calls,
      posts: posts.calls,
      heading: () => parent.querySelector("h2")?.textContent,
      status: () => parent.querySelector("p")?.textContent,
      rows: () => rows(parent),
      loading: () => parent.querySelector("ul")?.classList.contains("loading"),
      hidden: () => parent.querySelector("section")?.hidden,
      [Symbol.dispose]: () => {
        dispose(p);
      },
    };
  };
  const ada: Author = { id: 1, name: "Ada" };
  const grace: Author = { id: 2, name: "Grace" };

  test("shows … while the user loads", () => {
    expect.assertions(1);
    using p = page();
    expect(p.heading()).toBe("…");
  });

  test("shows the user's name when the user loads", async () => {
    expect.assertions(1);
    using p = page();
    await p.users[0].resolve(ada);
    expect(p.heading()).toBe("Ada");
  });

  test("the posts wait while the user loads", () => {
    expect.assertions(1);
    using p = page();
    expect(p.posts).toHaveLength(0);
  });

  test("the posts have the loading class while the user loads", () => {
    expect.assertions(1);
    using p = page();
    expect(p.loading()).toBe(true);
  });

  test("the posts have the loading class while they load", async () => {
    expect.assertions(1);
    using p = page();
    await p.users[0].resolve(ada);
    expect(p.loading()).toBe(true);
  });

  test("the loading class goes when the posts load", async () => {
    expect.assertions(1);
    using p = page();
    await p.users[0].resolve(ada);
    await p.posts[0].resolve([{ id: 1, title: "Notes" }]);
    expect(p.loading()).toBe(false);
  });

  test("the loading class goes when the posts fail to load", async () => {
    expect.assertions(1);
    using p = page();
    await p.users[0].resolve(ada);
    await p.posts[0].reject(new Error("x"));
    expect(p.loading()).toBe(false);
  });

  test("loads the user's posts once the user loads", async () => {
    expect.assertions(1);
    using p = page();
    await p.users[0].resolve(ada);
    expect(p.posts.map((call) => call.arg)).toEqual([1]);
  });

  test("shows the posts when they load", async () => {
    expect.assertions(1);
    using p = page();
    await p.users[0].resolve(ada);
    await p.posts[0].resolve([{ id: 1, title: "Notes" }]);
    expect(p.rows()).toEqual(["Notes"]);
  });

  test("a user that fails to load shows the error", async () => {
    expect.assertions(1);
    using p = page();
    await p.users[0].reject(new Error("x"));
    expect(p.heading()).toBe("error: Error: x");
  });

  test("a user that fails to load never loads the posts", async () => {
    expect.assertions(1);
    using p = page();
    await p.users[0].reject(new Error("x"));
    expect(p.posts).toHaveLength(0);
  });

  test("a later user that fails to load hides the last user's posts", async () => {
    expect.assertions(1);
    using p = page();
    await p.users[0].resolve(ada);
    await p.posts[0].resolve([{ id: 1, title: "Notes" }]);
    set(p.name, "grace");
    await p.users[1].reject(new Error("x"));
    expect(p.hidden()).toBe(true);
  });

  test("a new name after a user that failed to load shows the posts again", async () => {
    expect.assertions(1);
    using p = page();
    await p.users[0].resolve(ada);
    set(p.name, "grace");
    await p.users[1].reject(new Error("x"));
    set(p.name, "linus");
    expect(p.hidden()).toBe(false);
  });

  test("posts that fail to load show the error", async () => {
    expect.assertions(1);
    using p = page();
    await p.users[0].resolve(ada);
    await p.posts[0].reject(new Error("x"));
    expect(p.status()).toBe("error: Error: x");
  });

  test("a new name loads the new user's posts once that user loads", async () => {
    expect.assertions(1);
    using p = page();
    await p.users[0].resolve(ada);
    set(p.name, "grace");
    await p.users[1].resolve(grace);
    expect(p.posts.map((call) => call.arg)).toEqual([1, 2]);
  });

  test("the last posts stay until the next user's posts land", async () => {
    expect.assertions(1);
    using p = page();
    await p.users[0].resolve(ada);
    await p.posts[0].resolve([{ id: 1, title: "Notes" }]);
    set(p.name, "grace");
    await p.users[1].resolve(grace);
    expect(p.rows()).toEqual(["Notes"]);
  });

  test("a next user's post with an id the last posts had shows its own title", async () => {
    expect.assertions(1);
    using p = page();
    await p.users[0].resolve(ada);
    await p.posts[0].resolve([{ id: 1, title: "Notes" }]);
    set(p.name, "grace");
    await p.users[1].resolve(grace);
    await p.posts[1].resolve([{ id: 1, title: "COBOL" }]);
    expect(p.rows()).toEqual(["COBOL"]);
  });

  test("the same user loaded again does not load the posts again", async () => {
    expect.assertions(1);
    using p = page();
    await p.users[0].resolve(ada);
    set(p.name, "Ada");
    await p.users[1].resolve({ id: 1, name: "Ada" });
    expect(p.posts).toHaveLength(1);
  });

  test("a previous user's posts resolving after the next user's never show", async () => {
    expect.assertions(1);
    using p = page();
    await p.users[0].resolve(ada);
    set(p.name, "grace");
    await p.users[1].resolve(grace);
    await p.posts[1].resolve([{ id: 2, title: "COBOL" }]);
    await p.posts[0].resolve([{ id: 1, title: "Notes" }]);
    expect(p.rows()).toEqual(["COBOL"]);
  });

  test("posts resolving after disposal show nothing", async () => {
    expect.assertions(1);
    const p = page();
    await p.users[0].resolve(ada);
    p[Symbol.dispose]();
    await p.posts[0].resolve([{ id: 1, title: "Notes" }]);
    expect(p.rows()).toEqual([]);
  });

  test("a signal the user's loader reads does not load the user again", () => {
    expect.assertions(1);
    using p = page();
    set(p.lang, "fr");
    expect(p.users).toHaveLength(1);
  });

  test("a signal the posts' loader reads does not load the posts again", async () => {
    expect.assertions(1);
    using p = page();
    await p.users[0].resolve(ada);
    set(p.lang, "fr");
    expect(p.posts).toHaveLength(1);
  });

  test("pages disposed while their posts wait can be collected", async () => {
    expect.assertions(1);
    // Loads that never settle and that nothing holds: only what the posts wait on could keep a page
    const refs = Array.from({ length: 20 }, () => {
      const parent = document.createElement("div");
      dispose(
        Posts(
          parent,
          signal("ada"),
          () => Promise.withResolvers<Author>().promise,
          () => Promise.withResolvers<readonly Post[]>().promise,
        ),
      );
      return new WeakRef(parent);
    });
    await Bun.sleep(0); // a WeakRef keeps its target until the current job ends
    Bun.gc(true);
    // A bound, not 0: a conservative stack scan can keep a few
    expect(refs.filter((ref) => ref.deref() !== undefined).length).toBeLessThan(10);
  });
});
