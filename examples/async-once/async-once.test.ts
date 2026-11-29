import { beforeAll, describe, expect, test } from "bun:test";
import { dispose } from "stage1";
import { after, Caught, loader, poison, report } from "../../test/fixtures/async.ts";
import { Profile, type User } from "./async-once.ts";

let result: Promise<string>;
beforeAll(() => {
  result = report("once");
});

describe("examples/async-once/async-once.ts: Profile", () => {
  /** A Profile in a new parent; disposed at the end of the block (`using`). */
  const profile = (load: () => Promise<User>): { parent: HTMLDivElement } & Disposable => {
    const parent = document.createElement("div");
    const card = Profile(parent, load);
    return {
      parent,
      [Symbol.dispose]: () => {
        dispose(card);
      },
    };
  };

  test("shows … while the load is pending", () => {
    expect.assertions(1);
    const l = loader<string, User>();
    using m = profile(() => l.load("me"));
    expect(m.parent.textContent).toBe("…");
  });

  test("shows the user's name when the load resolves", async () => {
    expect.assertions(1);
    const l = loader<string, User>();
    using m = profile(() => l.load("me"));
    await l.calls[0].resolve({ name: "Ada" });
    expect(m.parent.textContent).toBe("Ada");
  });

  test("shows the error when the load rejects", async () => {
    expect.assertions(1);
    const l = loader<string, User>();
    using m = profile(() => l.load("me"));
    await l.calls[0].reject(new Error("x"));
    expect(m.parent.textContent).toBe("error: Error: x");
  });

  test("a synchronous throw from load shows the error", () => {
    expect.assertions(1);
    using m = profile(() => {
      throw new Error("bad");
    });
    expect(m.parent.textContent).toBe("error: Error: bad");
  });

  test("a synchronous throw from load does not throw out of Profile", () => {
    expect.assertions(1);
    expect(() => {
      dispose(
        Profile(document.createElement("div"), () => {
          throw new Error("bad");
        }),
      );
    }).not.toThrow();
  });

  test("a load resolving after disposal writes nothing", async () => {
    expect.assertions(1);
    const l = loader<string, User>();
    const m = profile(() => l.load("me"));
    m[Symbol.dispose]();
    const shown = m.parent.textContent;
    await l.calls[0].resolve({ name: "Ada" });
    expect(m.parent.textContent).toBe(shown);
  });

  test("a load rejecting after disposal writes nothing", async () => {
    expect.assertions(1);
    const l = loader<string, User>();
    const m = profile(() => l.load("me"));
    m[Symbol.dispose]();
    const shown = m.parent.textContent;
    await l.calls[0].reject(new Error("x"));
    expect(m.parent.textContent).toBe(shown);
  });

  test("an error thrown while showing the user is not shown as a failed load", async () => {
    expect.assertions(1);
    const user = Caught.resolve<User>(poison);
    using m = profile(() => user);
    const shown = m.parent.textContent;
    await after(user);
    expect(m.parent.textContent).toBe(shown);
  });

  test("an error thrown while showing the user is reported as an unhandled rejection", () => {
    expect.assertions(1);
    expect(result).resolves.toBe("Error: reader");
  });
});
