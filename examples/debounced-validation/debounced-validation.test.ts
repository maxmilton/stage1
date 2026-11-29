import { describe, expect, spyOn, test } from "bun:test";
import { dispose } from "stage1";
import { Validate } from "./debounced-validation.ts";
import { loader } from "../../test/fixtures/async.ts";

/**
 * Fakes setTimeout and clearTimeout until disposed (`using`): `advance(ms)` moves the clock on and
 * runs the timers due, then returns once the promise callbacks they led to have run.
 */
const clock = (): { advance: (ms: number) => Promise<void> } & Disposable => {
  const due = new Map<number, { at: number; fn: () => void }>();
  let now = 0;
  let last = 0;
  const setTimer = spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms = 0) => {
    due.set(++last, { at: now + ms, fn });
    return last;
  }) as unknown as typeof setTimeout);
  const clearTimer = spyOn(globalThis, "clearTimeout").mockImplementation(((id: number) => {
    due.delete(id);
  }) as typeof clearTimeout);
  return {
    advance: async (ms) => {
      now += ms;
      for (const [id, timer] of due) {
        if (timer.at <= now) {
          due.delete(id);
          timer.fn();
        }
      }
      // A macrotask, not a sleep: the promise callbacks queued until then run before it
      const turn = Promise.withResolvers<unknown>();
      setImmediate(turn.resolve);
      await turn.promise;
    },
    [Symbol.dispose]: () => {
      setTimer.mockRestore();
      clearTimer.mockRestore();
    },
  };
};

describe("examples/debounced-validation/debounced-validation.ts: Validate", () => {
  /** A Validate of a new input holding `text`, with a 300 ms pause; disposed (`using`). */
  const field = (
    check: (text: string) => string | PromiseLike<string>,
    text = "",
  ): { type: (text: string) => void; note: () => string | null } & Disposable => {
    const input = document.createElement("form").appendChild(document.createElement("input"));
    input.value = text;
    const v = Validate(input, check, 300);
    return {
      type: (next) => {
        input.value = next;
        input.dispatchEvent(new window.Event("input"));
      },
      note: () => input.nextSibling?.textContent ?? null,
      [Symbol.dispose]: () => {
        dispose(v);
      },
    };
  };
  const short = (text: string): string => (text.length < 3 ? "at least 3 characters" : "");

  // test.serial: the clock replaces the global setTimeout and clearTimeout
  test.serial("checks nothing until typing pauses for ms", async () => {
    expect.assertions(1);
    using time = clock();
    const l = loader<string, string>();
    using f = field(l.load);
    f.type("ab");
    await time.advance(299);
    expect(l.calls).toHaveLength(0);
  });

  test.serial("checks the text once typing pauses for ms", async () => {
    expect.assertions(1);
    using time = clock();
    const l = loader<string, string>();
    using f = field(l.load);
    f.type("ab");
    await time.advance(300);
    expect(l.calls.map((call) => call.arg)).toEqual(["ab"]);
  });

  test.serial("checks the starting text once the pause ends", async () => {
    expect.assertions(1);
    using time = clock();
    const l = loader<string, string>();
    using _ = field(l.load, "ab");
    await time.advance(300);
    expect(l.calls.map((call) => call.arg)).toEqual(["ab"]);
  });

  test.serial("typing again before the pause ends checks only the latest text", async () => {
    expect.assertions(1);
    using time = clock();
    const l = loader<string, string>();
    using f = field(l.load);
    f.type("a");
    await time.advance(200);
    f.type("ab");
    await time.advance(300);
    expect(l.calls.map((call) => call.arg)).toEqual(["ab"]);
  });

  test.serial("shows a synchronous check's message", async () => {
    expect.assertions(1);
    using time = clock();
    using f = field(short);
    f.type("ab");
    await time.advance(300);
    expect(f.note()).toBe("at least 3 characters");
  });

  test.serial("shows an async check's message when it resolves", async () => {
    expect.assertions(1);
    using time = clock();
    const l = loader<string, string>();
    using f = field(l.load);
    f.type("ada");
    await time.advance(300);
    await l.calls[0].resolve("taken");
    expect(f.note()).toBe("taken");
  });

  test.serial("the last message stays while the next check waits", async () => {
    expect.assertions(1);
    using time = clock();
    using f = field(short);
    f.type("ab");
    await time.advance(300);
    f.type("abc");
    expect(f.note()).toBe("at least 3 characters");
  });

  test.serial("a check still running when the text changes never shows its message", async () => {
    expect.assertions(1);
    using time = clock();
    const l = loader<string, string>();
    using f = field(l.load);
    f.type("ada");
    await time.advance(300);
    f.type("adam");
    await time.advance(300);
    await l.calls[1].resolve("");
    await l.calls[0].resolve("taken");
    expect(f.note()).toBe("");
  });

  test.serial("a check that throws shows the error", async () => {
    expect.assertions(1);
    using time = clock();
    using f = field(() => {
      throw new Error("bad");
    });
    await time.advance(300);
    expect(f.note()).toBe("error: Error: bad");
  });

  test.serial("disposal during a pause checks nothing", async () => {
    expect.assertions(1);
    using time = clock();
    const l = loader<string, string>();
    const f = field(l.load);
    f.type("ab");
    f[Symbol.dispose]();
    await time.advance(300);
    expect(l.calls).toHaveLength(0);
  });

  test.serial("a check resolving after disposal shows nothing", async () => {
    expect.assertions(1);
    using time = clock();
    const l = loader<string, string>();
    const f = field(l.load);
    f.type("ada");
    await time.advance(300);
    f[Symbol.dispose]();
    await l.calls[0].resolve("taken");
    expect(f.note()).toBe("");
  });

  // test.serial: the inputs sit in the shared document, as a form that stays open would hold them
  test.serial("disposed Validates keep no check reachable while their inputs live on", async () => {
    expect.assertions(1);
    const form = document.body.appendChild(document.createElement("form"));
    using _ = {
      [Symbol.dispose]: () => {
        form.remove();
      },
    };
    const refs = Array.from({ length: 20 }, () => {
      const check = (): string => "";
      const input = form.appendChild(document.createElement("input"));
      dispose(Validate(input, check, 300));
      return new WeakRef(check);
    });
    await Bun.sleep(0); // a WeakRef keeps its target until the current job ends
    Bun.gc(true);
    // A bound, not 0: a conservative stack scan can keep a few
    expect(refs.filter((ref) => ref.deref() !== undefined).length).toBeLessThan(10);
  });
});
