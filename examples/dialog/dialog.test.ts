// What `ask` promises its caller, driven through the dialog's DOM. happy-dom has no top layer, no
// focus moves, and no Escape: dialog.e2e.ts shows those in browsers.

import { describe, expect, test } from "bun:test";
import { dispose, noop, scope, within } from "stage1";
import { ask } from "./dialog.ts";

/** A question asked under an owner of its own, disposed at the end of the block (`using`). */
const asked = () => {
  const owner = scope(noop);
  const content = document.createElement("p");
  content.textContent = "It cannot be restored.";
  const answer = within(owner, () => ask("Delete the draft?", content, "Delete"))!;
  const dialog = document.querySelector("dialog");
  if (!dialog) throw new Error("no dialog");
  return {
    owner,
    answer,
    dialog,
    press: (text: string): void => {
      const button = [...dialog.getElementsByTagName("button")].find(
        (candidate) => candidate.textContent === text,
      );
      if (!button) throw new Error(`no ${text} button`);
      button.click();
    },
    [Symbol.dispose]: (): void => {
      dispose(owner);
      // Also a dialog a broken `ask` left open, which the next test would find first
      document.body.textContent = "";
    },
  };
};

/** What `promise` settles to by the next task (as members.test.ts waits), or "none". */
const byNextTask = <T>(promise: Promise<T>): Promise<T | "none"> =>
  Promise.race([
    promise,
    new Promise<"none">((resolve) => {
      setTimeout(resolve, 0, "none");
    }),
  ]);

describe("ask", () => {
  test("names the dialog by its title", () => {
    expect.assertions(1);
    using question = asked();
    const title = document.getElementById(question.dialog.getAttribute("aria-labelledby")!);
    expect(title?.textContent).toBe("Delete the draft?");
  });

  test("answers true when its action is chosen", async () => {
    expect.assertions(1);
    using question = asked();
    question.press("Delete");
    expect(await byNextTask(question.answer)).toBe(true);
  });

  test("answers false when it is cancelled", async () => {
    expect.assertions(1);
    using question = asked();
    question.press("Cancel");
    expect(await byNextTask(question.answer)).toBe(false);
  });

  test("leaves the document once answered", () => {
    expect.assertions(1);
    using question = asked();
    question.press("Cancel");
    expect(question.dialog.isConnected).toBe(false);
  });

  test("answers false when its owner is disposed first", async () => {
    expect.assertions(1);
    using question = asked();
    dispose(question.owner);
    expect(await byNextTask(question.answer)).toBe(false);
  });

  test("leaves the document when its owner is disposed", () => {
    expect.assertions(1);
    using question = asked();
    dispose(question.owner);
    expect(question.dialog.isConnected).toBe(false);
  });

  test("lets a closed dialog go while its owner lives", async () => {
    expect.assertions(1);
    const owner = scope(noop);
    // Twenty, not one: a single-object collection check flakes; this needs any one collected
    const dialogs = Array.from({ length: 20 }, () => {
      void within(owner, () => ask("Delete the draft?", document.createElement("p"), "Delete"));
      const dialog = document.querySelector("dialog")!;
      dialog.querySelector<HTMLButtonElement>("button[type=button]")!.click();
      return new WeakRef(dialog);
    });
    await Bun.sleep(0);
    Bun.gc(true);
    expect(dialogs.filter((dialog) => dialog.deref() !== undefined).length).toBeLessThan(20);
    dispose(owner);
  });
});
