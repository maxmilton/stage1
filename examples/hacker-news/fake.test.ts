import { describe, expect, jest, test } from "bun:test";
import { createFake, type Outcome } from "./fake.ts";

/** A fake whose log records "path outcome" lines once each request ends. */
const recorded = () => {
  const lines: string[] = [];
  const fake = createFake((path) => (outcome: Outcome) => {
    lines.push(`${path} ${outcome}`);
  });
  return { fake, lines };
};

const reason = (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => "answered",
    (error: unknown) => error,
  );

describe("createFake", () => {
  test("two fakes answer the same request alike", async () => {
    expect.assertions(1);
    const abort = new AbortController().signal;
    const [one, two] = [recorded().fake, recorded().fake];
    expect(await one.item(1, abort)).toEqual(await two.item(1, abort));
  });

  test("a failing fake rejects, and logs the request as failed", async () => {
    expect.assertions(2);
    const { fake, lines } = recorded();
    fake.failing = true;
    const answer = fake.feed("top", new AbortController().signal);
    expect(await reason(answer)).toBeInstanceOf(Error);
    expect(lines).toEqual(["GET /top failed"]);
  });

  test("an abort before the answer rejects with its reason, and logs the request as aborted", async () => {
    expect.assertions(2);
    const { fake, lines } = recorded();
    const controller = new AbortController();
    const answer = fake.user("ada", controller.signal);
    controller.abort(new Error("left"));
    expect(await reason(answer)).toEqual(new Error("left"));
    expect(lines).toEqual(["GET /user/ada aborted"]);
  });

  // Serial: fake timers are process-wide
  test.serial("answers once its latency has passed", async () => {
    expect.assertions(2);
    jest.useFakeTimers();
    try {
      const { fake, lines } = recorded();
      fake.latency = 300;
      const answer = fake.feed("new", new AbortController().signal);
      jest.advanceTimersByTime(299);
      const early = [...lines];
      jest.advanceTimersByTime(1);
      await answer;
      expect(early).toEqual([]);
      expect(lines).toEqual(["GET /new ok"]);
    } finally {
      jest.useRealTimers();
    }
  });

  test("has no item for an unknown id", async () => {
    expect.assertions(1);
    expect(await recorded().fake.item(99_999, new AbortController().signal)).toBeNull();
  });

  test("has no user for an unknown name", async () => {
    expect.assertions(1);
    expect(await recorded().fake.user("nobody", new AbortController().signal)).toBeNull();
  });

  test("lists a newer story first in the new feed as its clock moves", async () => {
    expect.assertions(1);
    const { fake } = recorded();
    const abort = new AbortController().signal;
    const [first] = await fake.feed("new", abort);
    await Promise.all(Array.from({ length: 10 }, () => fake.item(1, abort)));
    const [later] = await fake.feed("new", abort);
    expect(later).toBeGreaterThan(first);
  });
});
