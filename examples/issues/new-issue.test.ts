// The form's submit, on the page's form as served (index.html's <main>). Its pickers stay undefined
// here: happy-dom's form data has no entries of theirs (no ElementInternals), which issues.e2e.ts
// shows in browsers.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { Issue } from "./fake.ts";
import { NewIssue } from "./new-issue.ts";

const [MAIN] = /<main>[^]*<\/main>/u.exec(readFileSync(`${import.meta.dir}/index.html`, "utf8"))!;

// Bun's FormData, which the form uses, as happy-dom's: Bun's reads no form. Restored after the file
const bunFormData = globalThis.FormData;
beforeAll(() => {
  globalThis.FormData = window.FormData;
});
afterAll(() => {
  globalThis.FormData = bunFormData;
});

const ISSUE: Issue = { number: 7, title: "Crash on save", labels: ["bug"], assignees: [] };

/** The page's form, its creates answered by the test. */
const page = () => {
  document.body.innerHTML = MAIN;
  const sent: {
    data: FormData;
    resolve: (issue: Issue) => void;
    reject: (error: Error) => void;
  }[] = [];
  const form = document.querySelector("form")!;
  const unmount = NewIssue(form, (data) => {
    const { promise, resolve, reject } = Promise.withResolvers<Issue>();
    sent.push({ data, resolve, reject });
    return promise;
  });
  return {
    sent,
    /** Types `title` as the title, as one input, and submits. */
    submit: (title: string): void => {
      document.querySelector("input")!.value = title;
      form.requestSubmit();
    },
    status: (): string => document.querySelector("output")!.textContent,
    unmount,
    [Symbol.dispose]: (): void => {
      document.body.textContent = "";
    },
  };
};

const settle = (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

describe.serial("new issue", () => {
  test("a submit sends the form's data", () => {
    expect.assertions(1);
    using form = page();
    form.submit("Crash on save");
    expect(form.sent.map(({ data }) => data.get("title"))).toStrictEqual(["Crash on save"]);
  });

  test("says Creating… while it sends", () => {
    expect.assertions(1);
    using form = page();
    form.submit("Crash on save");
    expect(form.status()).toBe("Creating…");
  });

  test("says what the tracker made", async () => {
    expect.assertions(1);
    using form = page();
    form.submit("Crash on save");
    form.sent[0].resolve({ ...ISSUE, labels: ["bug", "docs"], assignees: ["ada"] });
    await settle();
    expect(form.status()).toBe("Created #7, Crash on save. Labels: bug, docs. Assignees: ada.");
  });

  test("says none for a list sent empty", async () => {
    expect.assertions(1);
    using form = page();
    form.submit("Crash on save");
    form.sent[0].resolve({ ...ISSUE, labels: [] });
    await settle();
    expect(form.status()).toBe("Created #7, Crash on save. Labels: none. Assignees: none.");
  });

  test("empties the form once the issue is made", async () => {
    expect.assertions(1);
    using form = page();
    form.submit("Crash on save");
    form.sent[0].resolve(ISSUE);
    await settle();
    expect(document.querySelector("input")!.value).toBe("");
  });

  test("keeps edits made while the issue is sent", async () => {
    expect.assertions(1);
    using form = page();
    form.submit("Crash on save");
    const title = document.querySelector("input")!;
    title.value = "Next issue";
    title.dispatchEvent(new window.Event("input", { bubbles: true }));
    form.sent[0].resolve(ISSUE);
    await settle();
    expect(title.value).toBe("Next issue");
  });

  test("Create reads as unavailable while the issue is sent", async () => {
    expect.assertions(1);
    using form = page();
    form.submit("Crash on save");
    const sending = document.querySelector("button")!.getAttribute("aria-disabled");
    form.sent[0].resolve(ISSUE);
    await settle();
    expect([
      sending,
      document.querySelector("button")!.getAttribute("aria-disabled"),
    ]).toStrictEqual(["true", null]);
  });

  test("a submit while one is sending sends nothing", () => {
    expect.assertions(1);
    using form = page();
    form.submit("Crash on save");
    form.submit("Crash on save");
    expect(form.sent).toHaveLength(1);
  });

  test("a submit after one failed sends again", async () => {
    expect.assertions(1);
    using form = page();
    form.submit("Crash on save");
    form.sent[0].reject(new Error("503"));
    await settle();
    form.submit("Crash on save");
    expect(form.sent).toHaveLength(2);
  });

  test("after unmount, a submit sends nothing", () => {
    expect.assertions(1);
    using form = page();
    form.unmount();
    // Dispatched, not requested: the form as served would submit itself
    document.querySelector("form")!.dispatchEvent(new window.Event("submit", { cancelable: true }));
    expect(form.sent).toHaveLength(0);
  });

  test("after unmount, a create that lands changes nothing in the form", async () => {
    expect.assertions(1);
    using form = page();
    form.submit("Crash on save");
    form.unmount();
    form.sent[0].resolve(ISSUE);
    await settle();
    expect([
      form.status(),
      document.querySelector("input")!.value,
      document.querySelector("form button")!.getAttribute("aria-disabled"),
    ]).toStrictEqual(["", "Crash on save", null]);
  });

  test("a failed create says so, and keeps the form", async () => {
    expect.assertions(1);
    using form = page();
    form.submit("Crash on save");
    form.sent[0].reject(new Error("503"));
    await settle();
    expect([form.status(), document.querySelector("input")!.value]).toStrictEqual([
      "Could not create the issue. Try again.",
      "Crash on save",
    ]);
  });
});
