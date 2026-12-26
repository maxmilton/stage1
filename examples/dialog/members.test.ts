// What a user of the members page sees, driven through its DOM and its dialogs'. happy-dom moves no
// focus into or out of a dialog: dialog.e2e.ts shows the browser's part.

import { describe, expect, test } from "bun:test";
import { dispose, provide, type Scope, scope, signal } from "stage1";
import { type Member, Members, SignedIn } from "./members.ts";

const MAYA: Member = { id: "maya", name: "Maya Chen", role: "Owner" };
const TOM: Member = { id: "tom", name: "Tom Reyes", role: "Admin" };
const PRIYA: Member = { id: "priya", name: "Priya Natarajan", role: "Member" };

/** Lets the page act on a dialog's answer: promise callbacks, all run before the next task. */
const answered = async (): Promise<void> => {
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
};

/**
 * The page of `members` in a `<main>`, under an app root where Maya is signed in; unmounted at the
 * end of the block (`using`).
 */
const mounted = (...members: Member[]) => {
  const parent = document.body.appendChild(document.createElement("main"));
  const team = signal<readonly Member[]>(members);
  let page!: Scope;
  const app = scope(() => {
    provide(SignedIn, MAYA.id);
    page = Members(parent, team);
  });
  const find = <E extends Element>(root: ParentNode, selector: string): E => {
    const element = root.querySelector<E>(selector);
    if (!element) throw new Error(`nothing matches ${selector}`);
    return element;
  };
  const dialog = (): HTMLDialogElement => find(document.body, "dialog");
  return {
    parent,
    team,
    page,
    /** Presses the page's button labelled `label`, focused first as a press from the keyboard is. */
    press: (label: string): void => {
      const button = find<HTMLButtonElement>(parent, `[aria-label="${label}"]`);
      button.focus();
      button.click();
    },
    dialog,
    /** The open dialog's name. */
    title: (): string | undefined =>
      document.getElementById(dialog().getAttribute("aria-labelledby")!)?.textContent,
    /** Presses the open dialog's button that reads `text`. */
    choose: (text: string): void => {
      const button = [...dialog().getElementsByTagName("button")].find(
        (candidate) => candidate.textContent === text,
      );
      if (!button) throw new Error(`no ${text} button`);
      button.click();
    },
    field: <E extends Element>(selector: string): E => find(dialog(), selector),
    /** Each row as shown: name and role. */
    rows: (): string[][] =>
      Array.from(parent.querySelectorAll("tbody tr"), (tr) => [
        tr.children[0].textContent,
        tr.children[1].textContent,
      ]),
    /** What has the focus: a button's label, or an element's text. */
    focused: (): string | null | undefined =>
      document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent,
    [Symbol.dispose]: (): void => {
      dispose(app);
      // Also a dialog a broken owner left open, which the next test would find first
      document.body.textContent = "";
    },
  };
};

describe("Members: Remove", () => {
  test("asks in a dialog named for the member", () => {
    expect.assertions(1);
    using app = mounted(MAYA, TOM);
    app.press("Remove Tom Reyes");
    expect(app.title()).toBe("Remove Tom Reyes?");
  });

  test("puts the dialog in the body, outside the page", () => {
    expect.assertions(1);
    using app = mounted(MAYA, TOM);
    app.press("Remove Tom Reyes");
    expect(app.dialog().parentElement?.tagName).toBe("BODY");
  });

  test("cancelled, keeps the member", async () => {
    expect.assertions(1);
    using app = mounted(MAYA, TOM);
    app.press("Remove Tom Reyes");
    app.choose("Cancel");
    await answered();
    expect(app.rows()).toEqual([
      ["Maya Chen", "Owner"],
      ["Tom Reyes", "Admin"],
    ]);
  });

  test("confirmed, removes the member", async () => {
    expect.assertions(1);
    using app = mounted(MAYA, TOM, PRIYA);
    app.press("Remove Tom Reyes");
    app.choose("Remove");
    await answered();
    expect(app.rows()).toEqual([
      ["Maya Chen", "Owner"],
      ["Priya Natarajan", "Member"],
    ]);
  });

  test("confirmed, moves the focus to the next row's Remove", async () => {
    expect.assertions(1);
    using app = mounted(MAYA, TOM, PRIYA);
    app.press("Remove Tom Reyes");
    app.choose("Remove");
    await answered();
    expect(app.focused()).toBe("Remove Priya Natarajan");
  });

  test("confirmed on the last row, moves the focus to the previous row's Remove", async () => {
    expect.assertions(1);
    using app = mounted(MAYA, TOM, PRIYA);
    app.press("Remove Priya Natarajan");
    app.choose("Remove");
    await answered();
    expect(app.focused()).toBe("Remove Tom Reyes");
  });

  test("confirmed on the only row, moves the focus to the heading", async () => {
    expect.assertions(1);
    using app = mounted(TOM);
    app.press("Remove Tom Reyes");
    app.choose("Remove");
    await answered();
    expect(app.focused()).toBe("Members");
  });
});

describe("Members: Edit", () => {
  /** Opens Tom's Edit and types `name` as his name. */
  const rename = (app: ReturnType<typeof mounted>, name: string): void => {
    app.press("Edit Tom Reyes");
    app.field<HTMLInputElement>("input").value = name;
  };

  test("asks in a dialog named for the member, showing their name and role", () => {
    expect.assertions(2);
    using app = mounted(MAYA, TOM);
    app.press("Edit Tom Reyes");
    expect(app.title()).toBe("Edit Tom Reyes");
    expect([
      app.field<HTMLInputElement>("input").value,
      app.field<HTMLSelectElement>("select").value,
    ]).toEqual(["Tom Reyes", "Admin"]);
  });

  test("saved, shows the member as edited", async () => {
    expect.assertions(1);
    using app = mounted(MAYA, TOM, PRIYA);
    rename(app, "Tomás Reyes");
    app.field<HTMLSelectElement>("select").value = "Member";
    app.choose("Save");
    await answered();
    expect(app.rows()).toEqual([
      ["Maya Chen", "Owner"],
      ["Tomás Reyes", "Member"],
      ["Priya Natarajan", "Member"],
    ]);
  });

  test("saved, keeps the focus on the member's Edit, now named for the new name", async () => {
    expect.assertions(1);
    using app = mounted(MAYA, TOM);
    rename(app, "Tomás Reyes");
    app.choose("Save");
    await answered();
    expect(app.focused()).toBe("Edit Tomás Reyes");
  });

  test("saved, names the member's Remove for the new name", async () => {
    expect.assertions(1);
    using app = mounted(MAYA, TOM);
    rename(app, "Tomás Reyes");
    app.choose("Save");
    await answered();
    expect(app.parent.querySelectorAll('[aria-label="Remove Tomás Reyes"]').length).toBe(1);
  });

  test("saved, can then be removed", async () => {
    expect.assertions(1);
    using app = mounted(MAYA, TOM);
    rename(app, "Tomás Reyes");
    app.choose("Save");
    await answered();
    app.press("Remove Tomás Reyes");
    app.choose("Remove");
    await answered();
    expect(app.rows()).toEqual([["Maya Chen", "Owner"]]);
  });

  test("saves the name without spaces around it", async () => {
    expect.assertions(1);
    using app = mounted(TOM);
    rename(app, "  Tomás Reyes ");
    app.choose("Save");
    await answered();
    expect(app.rows()).toEqual([["Tomás Reyes", "Admin"]]);
  });

  test("refuses to save an empty name", () => {
    expect.assertions(1);
    using app = mounted(TOM);
    rename(app, "");
    app.choose("Save");
    expect(app.dialog().open).toBe(true);
  });

  test("refuses to save a name of spaces only", () => {
    expect.assertions(1);
    using app = mounted(TOM);
    rename(app, "   ");
    app.choose("Save");
    expect(app.dialog().open).toBe(true);
  });

  test("cancelled, keeps the member as they were", async () => {
    expect.assertions(1);
    using app = mounted(MAYA, TOM);
    rename(app, "Tomás Reyes");
    app.choose("Cancel");
    await answered();
    expect(app.rows()).toEqual([
      ["Maya Chen", "Owner"],
      ["Tom Reyes", "Admin"],
    ]);
  });
});

describe("Members: who is signed in", () => {
  // The dialog's nodes are in <body>: only the owners it is made under lead to the app's root
  test("reaches the Edit dialog: their own role cannot be changed", () => {
    expect.assertions(2);
    using app = mounted(MAYA, TOM);
    app.press("Edit Maya Chen");
    const role = app.field<HTMLSelectElement>("select");
    expect(role.disabled).toBe(true);
    expect(document.getElementById(role.getAttribute("aria-describedby")!)?.textContent).toBe(
      "You cannot change your own role.",
    );
  });

  test("another member's role can be changed, with no note", () => {
    expect.assertions(2);
    // Another Owner: the lock follows who is signed in, not the role
    using app = mounted(MAYA, { ...TOM, role: "Owner" });
    app.press("Edit Tom Reyes");
    expect(app.field<HTMLSelectElement>("select").disabled).toBe(false);
    expect(app.dialog().textContent).not.toContain("You cannot change your own role.");
  });
});

describe("Members: unmounted with a dialog open", () => {
  test("the dialog leaves the document", () => {
    expect.assertions(1);
    using app = mounted(MAYA, TOM);
    app.press("Remove Tom Reyes");
    const dialog = app.dialog();
    dispose(app.page);
    expect(dialog.isConnected).toBe(false);
  });

  test("its question is answered no: the team keeps the member", async () => {
    expect.assertions(1);
    using app = mounted(MAYA, TOM);
    app.press("Remove Tom Reyes");
    dispose(app.page);
    await answered();
    expect(app.team.v).toEqual([MAYA, TOM]);
  });
});
