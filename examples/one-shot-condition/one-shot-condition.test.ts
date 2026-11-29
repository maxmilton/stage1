import { describe, expect, test } from "bun:test";
import * as lite from "stage1/lite";
import { whenSource } from "./one-shot-condition.ts";

describe("examples/one-shot-condition/one-shot-condition.ts: whenSource", () => {
  test("a value that already matches calls fn with it before whenSource returns", () => {
    expect.assertions(1);
    const seen: string[] = [];
    whenSource(
      lite.signal("ready"),
      (s) => s === "ready",
      (s) => {
        seen.push(s);
      },
    );
    expect(seen).toEqual(["ready"]);
  });

  test("a value that already matches makes no sub: whenSource returns undefined", () => {
    expect.assertions(1);
    expect(
      whenSource(
        lite.signal("ready"),
        (s) => s === "ready",
        () => {},
      ),
    ).toBeUndefined();
  });

  test("a write that matches calls fn once, with that value", () => {
    expect.assertions(1);
    const status = lite.signal("idle");
    const seen: string[] = [];
    whenSource(
      status,
      (s) => s === "ready",
      (s) => {
        seen.push(s);
      },
    );
    lite.set(status, "loading");
    lite.set(status, "ready");
    lite.set(status, "idle");
    lite.set(status, "ready");
    expect(seen).toEqual(["ready"]);
  });

  test("fn's write to the source does not call fn again", () => {
    expect.assertions(1);
    const n = lite.signal(0);
    let calls = 0;
    whenSource(
      n,
      (v) => v > 0,
      (v) => {
        calls++;
        lite.set(n, v + 1);
      },
    );
    lite.set(n, 1);
    expect(calls).toBe(1);
  });

  test("disposing the returned sub first cancels fn", () => {
    expect.assertions(1);
    const status = lite.signal("idle");
    let calls = 0;
    const pending = whenSource(
      status,
      (s) => s === "ready",
      () => {
        calls++;
      },
    );
    if (pending !== undefined) lite.dispose(pending);
    lite.set(status, "ready");
    expect(calls).toBe(0);
  });

  test("a match then a mismatch within one batch calls nothing", () => {
    expect.assertions(1);
    const status = lite.signal("idle");
    let calls = 0;
    whenSource(
      status,
      (s) => s === "ready",
      () => {
        calls++;
      },
    );
    lite.batch(() => {
      lite.set(status, "ready");
      lite.set(status, "idle");
    });
    expect(calls).toBe(0);
  });

  test("a trigger of the source checks the value it changed in place", () => {
    expect.assertions(1);
    const items: number[] = [];
    const list = lite.signal(items);
    let calls = 0;
    whenSource(
      list,
      (l) => l.length > 0,
      () => {
        calls++;
      },
    );
    items.push(1);
    lite.trigger(list);
    expect(calls).toBe(1);
  });

  test("a write to another signal the predicate reads does not check it", () => {
    expect.assertions(1);
    const status = lite.signal("idle");
    const enabled = lite.signal(false);
    let checks = 0;
    whenSource(
      status,
      (s) => {
        checks++;
        return enabled.v && s === "ready";
      },
      () => {},
    );
    lite.set(enabled, true);
    // The check before the sub, then the sub's first call
    expect(checks).toBe(2);
  });
});
