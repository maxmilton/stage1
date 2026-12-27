// What a user of the form sees, driven through its DOM. The server answers only when told; the
// pause runs on Bun's fake timers. happy-dom judges the HTML rules (its messages are generic) but
// moves no focus when the form reports a field: sign-up.e2e.ts shows :user-invalid, the focus a
// report gives, and a filled password, which only a browser judges as browsers do.

import { describe, expect, jest, test } from "bun:test";
import type { Account, Server } from "./account.ts";
import { PAUSE } from "./check.ts";
import { SignUp } from "./sign-up.ts";

/** Lets the promise callbacks of what was answered run: one task, as a browser's network gives. */
const settled = (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

interface Call<out In, in Out> {
  readonly input: In;
  readonly abort: AbortSignal;
  /** Answers the call; returns once what the form chained on it has run. */
  readonly answer: (out: Out) => Promise<void>;
  readonly fail: (error: Error) => Promise<void>;
}

/**
 * The form in a `<main>` in the document, on Bun's fake timers, over a server that answers only
 * when told and, with `honour`, rejects at an abort as `fetch` does; `overrides` replace its calls.
 * Unmounted at the end of the block (`using`).
 */
const mounted = ({ honour = true, ...overrides }: { honour?: boolean } & Partial<Server> = {}) => {
  jest.useFakeTimers();
  const checks: Call<string, "free" | "taken">[] = [];
  const signUps: Call<Account, "created" | "taken">[] = [];
  const call = <In, Out>(calls: Call<In, Out>[], input: In, abort: AbortSignal): Promise<Out> =>
    new Promise((resolve, reject) => {
      if (honour) {
        abort.addEventListener("abort", () => {
          // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- what fetch rejects with
          reject(abort.reason);
        });
      }
      calls.push({
        input,
        abort,
        answer: async (out) => {
          resolve(out);
          await settled();
        },
        fail: async (error) => {
          reject(error);
          await settled();
        },
      });
    });
  const server: Server = {
    check: (name, abort) => call(checks, name, abort),
    signUp: (account, abort) => call(signUps, account, abort),
    ...overrides,
  };
  const parent = document.body.appendChild(document.createElement("main"));
  const unmount = SignUp(parent, server);
  /** The field labelled `label`. */
  const field = (label: string): HTMLInputElement => {
    for (const each of parent.querySelectorAll("label")) {
      if (each.textContent.trim() === label) return each.querySelector("input")!;
    }
    throw new Error(`no field ${label}`);
  };
  const [note, status] = parent.querySelectorAll("[role=status]");
  const username = field("Username");
  const confirmation = field("Confirm password");
  /** Types `text` over what `target` holds, as one input event. */
  const type = (target: HTMLInputElement, text: string, isComposing = false): void => {
    target.value = text;
    target.dispatchEvent(new window.InputEvent("input", { bubbles: true, isComposing }));
  };
  return {
    parent,
    checks,
    signUps,
    username,
    confirmation,
    field,
    type,
    /** Types `name`, and lets the pause end: its check starts. */
    name: (name: string): void => {
      type(username, name);
      jest.advanceTimersByTime(PAUSE);
    },
    /** Fills the other fields as valid. */
    fill: (): void => {
      type(field("Email"), "maxi@example.com");
      type(field("Password"), "secret12");
      type(confirmation, "secret12");
    },
    submit: (): void => {
      parent.querySelector("button")!.click();
    },
    note: (): string => note.textContent,
    status: (): string => status.textContent,
    unmount,
    [Symbol.dispose]: (): void => {
      unmount();
      parent.remove();
      jest.useRealTimers();
    },
  };
};

/** A form filled as valid, its name "maxi" answered free. */
const ready = async (overrides?: Partial<Server>) => {
  const app = mounted(overrides);
  app.fill();
  app.name("maxi");
  await app.checks[0].answer("free");
  return app;
};

// These tests replace the global clock.
describe.serial("SignUp: the confirmation", () => {
  test("one that differs from the password is invalid, in its own words", () => {
    expect.assertions(1);
    using app = mounted();
    app.type(app.field("Password"), "secret12");
    app.type(app.confirmation, "secret13");
    expect(app.confirmation.validationMessage).toBe("The passwords do not match.");
  });

  test("a new password makes a confirmation that matched invalid", () => {
    expect.assertions(1);
    using app = mounted();
    app.type(app.field("Password"), "secret12");
    app.type(app.confirmation, "secret12");
    const matched = app.confirmation.validity.valid;
    app.type(app.field("Password"), "secret123");
    expect([matched, app.confirmation.validationMessage]).toEqual([
      true,
      "The passwords do not match.",
    ]);
  });

  test("one corrected to match is valid again", () => {
    expect.assertions(1);
    using app = mounted();
    app.type(app.field("Password"), "secret12");
    app.type(app.confirmation, "secret13");
    app.type(app.confirmation, "secret12");
    expect(app.confirmation.validity.valid).toBe(true);
  });
});

describe.serial("SignUp: the email", () => {
  test("an address without a domain is invalid", () => {
    expect.assertions(1);
    using app = mounted();
    app.type(app.field("Email"), "maxi");
    expect(app.field("Email").validity.valid).toBe(false);
  });
});

describe.serial("SignUp: the name's check", () => {
  test("a fresh form says nothing and sets no error of its own", () => {
    expect.assertions(1);
    using app = mounted();
    expect([
      app.note(),
      app.username.validity.customError,
      app.confirmation.validity.customError,
    ]).toEqual(["", false, false]);
  });

  test("starts no check before typing pauses", () => {
    expect.assertions(1);
    using app = mounted();
    app.type(app.username, "maxi");
    jest.advanceTimersByTime(PAUSE - 1);
    expect(app.checks).toHaveLength(0);
  });

  test("checks only the last name when typing is faster than the pause", () => {
    expect.assertions(1);
    using app = mounted();
    app.type(app.username, "max");
    jest.advanceTimersByTime(PAUSE - 1);
    app.type(app.username, "maxi");
    jest.advanceTimersByTime(PAUSE - 1);
    app.name("maxim");
    expect(app.checks.map((check) => check.input)).toEqual(["maxim"]);
  });

  test.each(["ab", "a".repeat(21), "Maxi", "max-i"])(
    "never checks %p, which the field's own rules reject",
    (name) => {
      expect.assertions(1);
      using app = mounted();
      app.name(name);
      expect(app.checks).toHaveLength(0);
    },
  );

  test("a name being checked is not invalid", () => {
    expect.assertions(1);
    using app = mounted();
    app.type(app.username, "maxi");
    expect(app.username.validity.valid).toBe(true);
  });

  test("says the name is being checked as soon as it is typed", () => {
    expect.assertions(1);
    using app = mounted();
    app.type(app.username, "maxi");
    expect(app.note()).toBe("Checking whether this name is free…");
  });

  test("a free name: says so", async () => {
    expect.assertions(1);
    using app = mounted();
    app.name("maxi");
    await app.checks[0].answer("free");
    expect(app.note()).toBe("This name is free.");
  });

  test("a taken name: says so, and the field is invalid in the same words", async () => {
    expect.assertions(1);
    using app = mounted();
    app.name("max");
    await app.checks[0].answer("taken");
    expect([app.note(), app.username.validationMessage]).toEqual([
      "This name is taken.",
      "This name is taken.",
    ]);
  });

  test("a failed check says so", async () => {
    expect.assertions(1);
    using app = mounted();
    app.name("maxi");
    await app.checks[0].fail(new Error("503 Service Unavailable"));
    expect(app.note()).toBe("Could not check this name: signing up checks it again.");
  });

  test("a check that throws at once says it could not check", () => {
    expect.assertions(1);
    using app = mounted({
      check: () => {
        throw new Error("offline");
      },
    });
    app.name("maxi");
    expect(app.note()).toBe("Could not check this name: signing up checks it again.");
  });

  test("a taken name changed into one the field's rules reject is no longer taken", async () => {
    expect.assertions(1);
    using app = mounted();
    app.name("max");
    await app.checks[0].answer("taken");
    app.type(app.username, "Max");
    expect(app.username.validity.customError).toBe(false);
  });

  test("a name typed after an answer waits for its own, not the last name's", async () => {
    expect.assertions(1);
    using app = mounted();
    app.name("maxi");
    await app.checks[0].answer("free");
    app.type(app.username, "maxim");
    expect(app.note()).toBe("Checking whether this name is free…");
  });

  test("the latest name's answer wins when an older one lands after it", async () => {
    expect.assertions(1);
    // Its checks ignore the abort: only the form drops a late answer
    using app = mounted({ honour: false });
    app.name("maxi");
    app.name("maxim");
    await app.checks[1].answer("taken");
    await app.checks[0].answer("free");
    expect(app.note()).toBe("This name is taken.");
  });

  test("aborts the check in flight when the name changes", () => {
    expect.assertions(1);
    using app = mounted();
    app.name("maxi");
    app.type(app.username, "maxim");
    expect(app.checks.map((check) => check.abort.aborted)).toEqual([true]);
  });

  test("a check that landed is not aborted when the name changes", async () => {
    expect.assertions(1);
    using app = mounted();
    app.name("maxi");
    await app.checks[0].answer("free");
    app.type(app.username, "maxim");
    expect(app.checks[0].abort.aborted).toBe(false);
  });

  test("a name typed again after its check was aborted waits for a new answer", async () => {
    expect.assertions(1);
    using app = mounted();
    app.name("maxi");
    app.type(app.username, "maxim");
    // The aborted check's AbortError has landed
    await settled();
    app.type(app.username, "maxi");
    expect(app.note()).toBe("Checking whether this name is free…");
  });

  test("unmounting during the pause starts no check", () => {
    expect.assertions(1);
    using app = mounted();
    app.type(app.username, "maxi");
    app.unmount();
    jest.advanceTimersByTime(PAUSE);
    expect(app.checks).toHaveLength(0);
  });

  test("unmounting aborts the check in flight", () => {
    expect.assertions(1);
    using app = mounted();
    app.name("maxi");
    app.unmount();
    expect(app.checks[0].abort.aborted).toBe(true);
  });
});

describe.serial("SignUp: signing up", () => {
  test("refuses while the name is being checked, focusing its field", () => {
    expect.assertions(1);
    using app = mounted();
    app.fill();
    app.name("maxi");
    app.submit();
    expect([app.signUps.length, document.activeElement === app.username]).toEqual([0, true]);
  });

  test("signs up with the fields' values", async () => {
    expect.assertions(1);
    using app = await ready();
    app.submit();
    expect(app.signUps.map((signUp) => signUp.input)).toEqual([
      { name: "maxi", email: "maxi@example.com", password: "secret12" },
    ]);
  });

  test("a failed check blocks nothing: the form signs up", async () => {
    expect.assertions(1);
    using app = mounted();
    app.fill();
    app.name("maxi");
    await app.checks[0].fail(new Error("503 Service Unavailable"));
    app.submit();
    expect(app.signUps).toHaveLength(1);
  });

  test("a second submit while signing up sends nothing", async () => {
    expect.assertions(1);
    using app = await ready();
    app.submit();
    app.submit();
    expect(app.signUps).toHaveLength(1);
  });

  test("says it is signing up, its button marked unavailable", async () => {
    expect.assertions(1);
    using app = await ready();
    app.submit();
    expect([
      app.status(),
      app.parent.querySelector("button")!.getAttribute("aria-disabled"),
    ]).toEqual(["Signing up…", "true"]);
  });

  test("a sign-up made replaces the form with a welcome", async () => {
    expect.assertions(1);
    using app = await ready();
    app.submit();
    await app.signUps[0].answer("created");
    const welcome = app.parent.querySelector("h2")!;
    expect([
      app.parent.querySelector("form") === null,
      welcome.hidden,
      welcome.textContent,
    ]).toEqual([true, false, "Welcome, maxi!"]);
  });

  test("the welcome names the account made, not a name typed while it was made", async () => {
    expect.assertions(1);
    using app = await ready();
    app.submit();
    app.type(app.username, "maxim");
    await app.signUps[0].answer("created");
    expect(app.parent.querySelector("h2")!.textContent).toBe("Welcome, maxi!");
  });

  test("a sign-up made gives the focus to the welcome", async () => {
    expect.assertions(1);
    using app = await ready();
    app.submit();
    await app.signUps[0].answer("created");
    // By tag too: with the form gone, the body's text is the welcome's
    expect(`${document.activeElement?.localName}: ${document.activeElement?.textContent}`).toBe(
      "h2: Welcome, maxi!",
    );
  });

  test("a sign-up refused for its name marks the field taken", async () => {
    expect.assertions(1);
    using app = await ready();
    app.submit();
    await app.signUps[0].answer("taken");
    expect(app.username.validationMessage).toBe("This name is taken.");
  });

  test("a sign-up refused for its name says so in the form's status", async () => {
    expect.assertions(1);
    using app = await ready();
    app.submit();
    await app.signUps[0].answer("taken");
    expect(app.status()).toBe("Not signed up: maxi was taken meanwhile.");
  });

  test("a refusal for a name typed over leaves the new name's answer", async () => {
    expect.assertions(1);
    using app = await ready();
    app.submit();
    app.name("maxim");
    await app.checks[1].answer("free");
    await app.signUps[0].answer("taken");
    expect(app.note()).toBe("This name is free.");
  });

  test("a failed sign-up says why, its button available again", async () => {
    expect.assertions(1);
    using app = await ready();
    app.submit();
    await app.signUps[0].fail(new Error("503 Service Unavailable"));
    expect([
      app.status(),
      app.parent.querySelector("button")!.getAttribute("aria-disabled"),
    ]).toEqual(["Not signed up: 503 Service Unavailable. Try again.", null]);
  });

  test("a sign-up that throws at once says why", async () => {
    expect.assertions(1);
    using app = await ready({
      signUp: () => {
        throw new Error("offline");
      },
    });
    app.submit();
    await settled();
    expect(app.status()).toBe("Not signed up: offline. Try again.");
  });

  test("after a failed sign-up, Sign up tries again", async () => {
    expect.assertions(1);
    using app = await ready();
    app.submit();
    await app.signUps[0].fail(new Error("503 Service Unavailable"));
    app.submit();
    expect(app.signUps).toHaveLength(2);
  });

  test("unmounting aborts the sign-up in flight", async () => {
    expect.assertions(1);
    using app = await ready();
    app.submit();
    app.unmount();
    expect(app.signUps[0].abort.aborted).toBe(true);
  });

  test("unmounting after a sign-up made aborts nothing", async () => {
    expect.assertions(1);
    using app = await ready();
    app.submit();
    await app.signUps[0].answer("created");
    app.unmount();
    expect(app.signUps[0].abort.aborted).toBe(false);
  });

  test("unmounting removes what it mounted", () => {
    expect.assertions(1);
    using app = mounted();
    app.unmount();
    expect(app.parent.childNodes).toHaveLength(0);
  });
});

describe.serial("SignUp: reading the fields", () => {
  test("a name filled with no input event is checked at submit, which refuses until it lands", () => {
    expect.assertions(1);
    using app = mounted();
    app.fill();
    // As a password manager may fill it
    app.username.value = "maxi";
    app.submit();
    jest.advanceTimersByTime(PAUSE);
    expect([app.signUps.length, app.checks.map((check) => check.input)]).toEqual([0, ["maxi"]]);
  });

  test("a name filled with no input event over a taken one is judged at submit", async () => {
    expect.assertions(1);
    using app = mounted();
    app.fill();
    app.name("max");
    await app.checks[0].answer("taken");
    app.username.value = "maxi";
    app.submit();
    expect([app.signUps.length, app.note()]).toEqual([0, "Checking whether this name is free…"]);
  });

  test("a password filled with no input event is judged against the confirmation at submit", async () => {
    expect.assertions(1);
    using app = await ready();
    app.field("Password").value = "otherpass1";
    app.submit();
    expect([app.signUps.length, app.confirmation.validationMessage]).toEqual([
      0,
      "The passwords do not match.",
    ]);
  });

  test("a confirmation filled with no input event is judged at submit", async () => {
    expect.assertions(1);
    using app = await ready();
    app.confirmation.value = "otherpass1";
    app.submit();
    expect([app.signUps.length, app.confirmation.validationMessage]).toEqual([
      0,
      "The passwords do not match.",
    ]);
  });

  test("a name refilled with no input event before pageshow is checked", () => {
    expect.assertions(1);
    using app = mounted();
    app.username.value = "maxi";
    window.dispatchEvent(Object.assign(new window.Event("pageshow"), { persisted: false }));
    jest.advanceTimersByTime(PAUSE);
    expect(app.checks.map((check) => check.input)).toEqual(["maxi"]);
  });

  test("a name being composed is not checked", () => {
    expect.assertions(1);
    using app = mounted();
    app.type(app.username, "maxi", true);
    jest.advanceTimersByTime(PAUSE);
    expect(app.checks).toHaveLength(0);
  });

  test("the composed name is checked once its composition ends", () => {
    expect.assertions(1);
    using app = mounted();
    app.type(app.username, "maxi", true);
    app.username.dispatchEvent(new window.CompositionEvent("compositionend", { bubbles: true }));
    jest.advanceTimersByTime(PAUSE);
    expect(app.checks.map((check) => check.input)).toEqual(["maxi"]);
  });
});
