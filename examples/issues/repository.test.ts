// The repository's lists without a picker: which load lands. Each load here settles when the test
// says, aborted or not, as a server's answer already on its way would.

import { describe, expect, test } from "bun:test";
import { dispose, sub } from "stage1/lite";
import { LISTS } from "./fake.ts";
import { createRepository, type Lists } from "./repository.ts";

/** A repository whose loads the test answers. */
const answered = () => {
  const requests: {
    resolve: (lists: Lists) => void;
    reject: (error: Error) => void;
    abort: AbortSignal;
  }[] = [];
  const repository = createRepository((abort) => {
    const { promise, resolve, reject } = Promise.withResolvers<Lists>();
    requests.push({ resolve, reject, abort });
    return promise;
  });
  return { repository, requests };
};

const settle = (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

const OTHER: Lists = { labels: [{ id: "wontfix", name: "Won't fix" }], members: [] };

describe("repository", () => {
  test("a hold acquired during abort can publish its lists", async () => {
    expect.assertions(1);
    const { repository, requests } = answered();
    const release = repository.hold();
    let renewed!: () => void;
    requests[0].abort.addEventListener("abort", () => {
      renewed = repository.hold();
    });
    release();
    requests[1].resolve(OTHER);
    await settle();
    expect(repository.lists.v).toBe(OTHER);
    renewed();
  });

  test("a reload from an abort listener supersedes the outer reload", () => {
    expect.assertions(1);
    const { repository, requests } = answered();
    const release = repository.hold();
    requests[0].abort.addEventListener("abort", repository.reload);
    repository.reload();
    release();
    expect(requests.map((request) => request.abort.aborted)).toEqual([true, true]);
  });

  test("releasing on the loading notification prevents the new request", async () => {
    expect.assertions(1);
    const { repository, requests } = answered();
    const release = repository.hold();
    requests[0].resolve(LISTS);
    await settle();
    const observer = sub(repository.lists, (value) => {
      if (value === "loading") release();
    });
    repository.reload();
    dispose(observer);
    expect(requests).toHaveLength(1);
  });

  test("a load that lands after the last release is dropped", async () => {
    expect.assertions(1);
    const { repository, requests } = answered();
    repository.hold()();
    requests[0].resolve(LISTS);
    await settle();
    expect(repository.lists.v).toBe("loading");
  });

  test("the first hold after the last release loads them again", async () => {
    expect.assertions(1);
    const { repository, requests } = answered();
    repository.hold()();
    repository.hold();
    requests[1].resolve(OTHER);
    await settle();
    expect(repository.lists.v).toBe(OTHER);
  });

  test("reload aborts the load in flight", () => {
    expect.assertions(1);
    const { repository, requests } = answered();
    repository.hold();
    repository.reload();
    expect(requests[0].abort.aborted).toBe(true);
  });

  test("a load replaced by reload that fails, as an aborted fetch does, says nothing", async () => {
    expect.assertions(1);
    const { repository, requests } = answered();
    repository.hold();
    repository.reload();
    requests[0].reject(new DOMException("aborted", "AbortError"));
    await settle();
    expect(repository.lists.v).toBe("loading");
  });

  test("a load replaced by reload that lands anyway is dropped", async () => {
    expect.assertions(1);
    const { repository, requests } = answered();
    repository.hold();
    repository.reload();
    requests[1].resolve(OTHER);
    await settle();
    requests[0].resolve(LISTS);
    await settle();
    expect(repository.lists.v).toBe(OTHER);
  });
});
