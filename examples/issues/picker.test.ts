// The picker element in happy-dom: its lists, its connections and moves, and its interface. happy-dom
// 21 has no ElementInternals, so the form's side (data, reset, restore, validity, a disabled
// fieldset) and moveBefore are in issues.e2e.ts, in browsers.
//
// The registry is the window's, and defines a tag once: each test defines a class of its own, over
// a repository of its own, under a tag of its own.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { LISTS } from "./fake.ts";
import { type Picker, pickerFor } from "./picker.ts";
import { createRepository, type Lists } from "./repository.ts";

interface Request {
  readonly resolve: (lists: Lists) => void;
  readonly reject: (error: Error) => void;
  readonly abort: AbortSignal;
}

// Bun's globals, which the element uses, as happy-dom's: what its class extends (Bun has no
// HTMLElement), and the Event it sends (happy-dom ignores Bun's). Restored after the file
const globals = { HTMLElement: globalThis.HTMLElement, Event: globalThis.Event };
beforeAll(() => {
  globalThis.HTMLElement = window.HTMLElement;
  globalThis.Event = window.Event;
  // A stand-in that drops what the picker hands the form
  window.HTMLElement.prototype.attachInternals = () =>
    ({ setFormValue() {}, setValidity() {} }) as unknown as ElementInternals;
});
afterAll(() => {
  Object.assign(globalThis, globals);
  delete (window.HTMLElement.prototype as Partial<HTMLElement>).attachInternals;
});

/** Lets promise landings and queued microtasks run. */
const settle = (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

/** Defines a picker class over a repository whose loads the test answers, under a new tag. */
const define = () => {
  const requests: Request[] = [];
  const repository = createRepository((abort) => {
    const { promise, resolve, reject } = Promise.withResolvers<Lists>();
    requests.push({ resolve, reject, abort });
    return promise;
  });
  const tag = `repo-picker-${crypto.randomUUID()}`;
  window.customElements.define(tag, pickerFor(repository));
  return {
    tag,
    requests,
    /** Puts `html` in the page, `{}` standing for the tag. */
    show: (html: string): void => {
      document.body.innerHTML = html.replaceAll("{}", tag);
    },
    /** The picker with `id`. */
    picker: (id: string): Picker => {
      const found = document.getElementById(id);
      if (!found) throw new Error(`no picker #${id}`);
      return found as Picker;
    },
    async [Symbol.asyncDispose](): Promise<void> {
      document.body.textContent = "";
      await settle(); // the releases
    },
  };
};

/** Each checkbox `picker` shows: its name, and whether it is checked. */
const boxes = (picker: Picker): [string, boolean][] =>
  Array.from(picker.shadowRoot!.querySelectorAll("label"), (label) => [
    label.textContent,
    label.querySelector("input")!.checked,
  ]);
const checked = (picker: Picker): string[] =>
  boxes(picker).flatMap(([name, on]) => (on ? [name] : []));
const status = (picker: Picker): string =>
  picker.shadowRoot!.querySelector("[role=status]")!.textContent;
const box = (picker: Picker, name: string): HTMLInputElement => {
  for (const label of picker.shadowRoot!.querySelectorAll("label")) {
    if (label.textContent === name) return label.querySelector("input")!;
  }
  throw new Error(`no checkbox ${name}`);
};

describe.serial("repo-picker", () => {
  describe("the lists", () => {
    test("say Loading… until they land", async () => {
      expect.assertions(1);
      await using page = define();
      page.show(`<{} id=labels from=labels>Labels</{}>`);
      const loading = status(page.picker("labels"));
      page.requests[0].resolve(LISTS);
      await settle();
      expect([loading, status(page.picker("labels"))]).toStrictEqual(["Loading…", ""]);
    });

    test("show a checkbox per label once they land, the ids of `value` checked", async () => {
      expect.assertions(1);
      await using page = define();
      page.show(`<{} id=labels from=labels value="docs bug">Labels</{}>`);
      page.requests[0].resolve(LISTS);
      await settle();
      expect(boxes(page.picker("labels"))).toStrictEqual([
        ["Bug", true],
        ["Documentation", true],
        ["Enhancement", false],
        ["Good first issue", false],
      ]);
    });

    test("show the members in a picker from members", async () => {
      expect.assertions(1);
      await using page = define();
      page.show(`<{} id=assignees from=members>Assignees</{}>`);
      page.requests[0].resolve(LISTS);
      await settle();
      expect(boxes(page.picker("assignees")).map(([name]) => name)).toStrictEqual([
        "Ada Lovelace",
        "Grace Hopper",
        "Alan Turing",
      ]);
    });

    test("load once for the pickers connected together", async () => {
      expect.assertions(1);
      await using page = define();
      page.show(`<{} id=labels from=labels></{}><{} id=assignees from=members></{}>`);
      expect(page.requests).toHaveLength(1);
    });

    test("show at once in a picker connected after they landed, with no new load", async () => {
      expect.assertions(1);
      await using page = define();
      page.show(`<{} id=labels from=labels></{}>`);
      page.requests[0].resolve(LISTS);
      await settle();
      const late = document.createElement(page.tag) as Picker;
      late.setAttribute("from", "members");
      document.body.append(late);
      expect([boxes(late).length, page.requests.length]).toStrictEqual([3, 1]);
    });

    test("go on loading while one picker of two is removed", async () => {
      expect.assertions(1);
      await using page = define();
      page.show(`<{} id=labels from=labels></{}><{} id=assignees from=members></{}>`);
      page.picker("labels").remove();
      await settle();
      expect(page.requests[0].abort.aborted).toBe(false);
    });

    test("stop loading once the last picker is removed", async () => {
      expect.assertions(1);
      await using page = define();
      page.show(`<{} id=labels from=labels></{}><{} id=assignees from=members></{}>`);
      page.picker("labels").remove();
      page.picker("assignees").remove();
      await settle();
      expect(page.requests[0].abort.aborted).toBe(true);
    });

    test("go on loading while the only picker moves by appendChild", async () => {
      expect.assertions(1);
      await using page = define();
      page.show(`<div><{} id=labels from=labels></{}></div><div id=side></div>`);
      document.getElementById("side")!.append(page.picker("labels"));
      await settle();
      expect([page.requests.length, page.requests[0].abort.aborted]).toStrictEqual([1, false]);
    });

    test("load nothing for a picker made and never connected", async () => {
      expect.assertions(1);
      await using page = define();
      document.createElement(page.tag);
      expect(page.requests).toHaveLength(0);
    });

    test("never show in a picker made and never connected", async () => {
      expect.assertions(1);
      await using page = define();
      const detached = document.createElement(page.tag) as Picker;
      detached.setAttribute("from", "labels");
      page.show(`<{} id=labels from=labels></{}>`);
      page.requests[0].resolve(LISTS);
      await settle();
      expect([status(detached), boxes(detached)]).toStrictEqual(["", []]);
    });

    test("never show in a picker removed before they land", async () => {
      expect.assertions(1);
      await using page = define();
      page.show(`<{} id=labels from=labels></{}><{} id=assignees from=members></{}>`);
      const removed = page.picker("labels");
      removed.remove();
      page.requests[0].resolve(LISTS);
      await settle();
      expect([status(removed), boxes(removed)]).toStrictEqual(["Loading…", []]);
    });

    test("say a failed load failed, in every picker, with Retry", async () => {
      expect.assertions(1);
      await using page = define();
      page.show(`<{} id=labels from=labels></{}><{} id=assignees from=members></{}>`);
      page.requests[0].reject(new Error("503"));
      await settle();
      expect(
        ["labels", "assignees"].map((id) => [
          status(page.picker(id)),
          page.picker(id).shadowRoot!.querySelector("button")!.hidden,
        ]),
      ).toStrictEqual([
        ["Could not load them.", false],
        ["Could not load them.", false],
      ]);
    });

    test("Retry in one picker loads them again for every picker", async () => {
      expect.assertions(1);
      await using page = define();
      page.show(`<{} id=labels from=labels></{}><{} id=assignees from=members></{}>`);
      page.requests[0].reject(new Error("503"));
      await settle();
      page.picker("labels").shadowRoot!.querySelector("button")!.click();
      page.requests[1].resolve(LISTS);
      await settle();
      expect(boxes(page.picker("assignees"))).toHaveLength(3);
    });

    test("hide Retry once the lists land again", async () => {
      expect.assertions(1);
      await using page = define();
      page.show(`<{} id=labels from=labels></{}>`);
      page.requests[0].reject(new Error("503"));
      await settle();
      const retry = page.picker("labels").shadowRoot!.querySelector("button")!;
      retry.click();
      page.requests[1].resolve(LISTS);
      await settle();
      expect(retry.hidden).toBe(true);
    });

    test("Retry hands the focus to the status, which says Loading…", async () => {
      expect.assertions(1);
      await using page = define();
      page.show(`<{} id=labels from=labels></{}>`);
      page.requests[0].reject(new Error("503"));
      await settle();
      const shadow = page.picker("labels").shadowRoot!;
      shadow.querySelector("button")!.focus();
      shadow.querySelector("button")!.click();
      expect(shadow.activeElement?.textContent).toBe("Loading…");
    });
  });

  describe("its value", () => {
    test("a click on a checkbox adds its id, in the lists' order", async () => {
      expect.assertions(1);
      await using page = define();
      page.show(`<{} id=labels from=labels value=docs></{}>`);
      page.requests[0].resolve(LISTS);
      await settle();
      box(page.picker("labels"), "Bug").click();
      expect(page.picker("labels").value).toStrictEqual(["bug", "docs"]);
    });

    test("a click sends one change, from the element, that bubbles", async () => {
      expect.assertions(1);
      await using page = define();
      page.show(`<form><{} id=labels from=labels></{}></form>`);
      page.requests[0].resolve(LISTS);
      await settle();
      const changes: unknown[] = [];
      document.querySelector("form")!.addEventListener("change", (event) => {
        changes.push((event.target as Picker).value);
      });
      box(page.picker("labels"), "Enhancement").click();
      expect(changes).toStrictEqual([["enhancement"]]);
    });

    test("setting the property sends no change, as on a native control", async () => {
      expect.assertions(1);
      await using page = define();
      page.show(`<{} id=labels from=labels></{}>`);
      let changes = 0;
      document.body.addEventListener("change", () => {
        changes++;
      });
      page.picker("labels").value = ["docs"];
      expect(changes).toBe(0);
    });

    test("setting the property checks its ids", async () => {
      expect.assertions(1);
      await using page = define();
      page.show(`<{} id=labels from=labels value=bug></{}>`);
      page.requests[0].resolve(LISTS);
      await settle();
      page.picker("labels").value = ["enhancement", "docs"];
      expect(checked(page.picker("labels"))).toStrictEqual(["Documentation", "Enhancement"]);
    });

    test("setting the value attribute sets it", async () => {
      expect.assertions(1);
      await using page = define();
      page.show(`<{} id=labels from=labels value=bug></{}>`);
      page.picker("labels").setAttribute("value", "good-first-issue docs");
      expect(page.picker("labels").value).toStrictEqual(["good-first-issue", "docs"]);
    });

    test("a value set before the element was defined wins over its value attribute", async () => {
      expect.assertions(1);
      await using page = define();
      // A tag of its own, defined only once the markup is in and the property set
      const tag = `${page.tag}-late`;
      document.body.innerHTML = `<${tag} id=late from=labels value=bug></${tag}>`;
      (document.getElementById("late") as Partial<Picker>).value = ["docs"];
      window.customElements.define(tag, pickerFor(createRepository(() => Promise.resolve(LISTS))));
      await settle();
      expect(checked(page.picker("late"))).toStrictEqual(["Documentation"]);
    });

    test("a picker moved by appendChild keeps it", async () => {
      expect.assertions(1);
      await using page = define();
      page.show(`<div><{} id=labels from=labels value=bug></{}></div><div id=side></div>`);
      page.requests[0].resolve(LISTS);
      await settle();
      box(page.picker("labels"), "Documentation").click();
      document.getElementById("side")!.append(page.picker("labels"));
      expect(checked(page.picker("labels"))).toStrictEqual(["Bug", "Documentation"]);
    });

    test("a removed picker paints no change to it", async () => {
      expect.assertions(1);
      await using page = define();
      page.show(`<{} id=labels from=labels value=bug></{}>`);
      page.requests[0].resolve(LISTS);
      await settle();
      const removed = page.picker("labels");
      removed.remove();
      removed.value = ["docs"];
      expect(checked(removed)).toStrictEqual(["Bug"]);
    });

    test("a picker put back shows what it was set to while removed", async () => {
      expect.assertions(1);
      await using page = define();
      page.show(`<{} id=labels from=labels value=bug></{}>`);
      page.requests[0].resolve(LISTS);
      await settle();
      const picker = page.picker("labels");
      picker.remove();
      picker.value = ["docs"];
      document.body.append(picker);
      expect(checked(picker)).toStrictEqual(["Documentation"]);
    });
  });
});
