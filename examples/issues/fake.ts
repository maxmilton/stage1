// The server keeps labels, members and issues in memory. Each request records its start
// and outcome in the page's log. The controls let you fail the next request.

import type { Lists, Load } from "./repository.ts";

export const LISTS: Lists = {
  labels: [
    { id: "bug", name: "Bug" },
    { id: "docs", name: "Documentation" },
    { id: "enhancement", name: "Enhancement" },
    { id: "good-first-issue", name: "Good first issue" },
  ],
  members: [
    { id: "ada", name: "Ada Lovelace" },
    { id: "grace", name: "Grace Hopper" },
    { id: "alan", name: "Alan Turing" },
  ],
};

/** An issue as the tracker made it from a form's data. */
export interface Issue {
  readonly number: number;
  readonly title: string;
  readonly labels: readonly string[];
  readonly assignees: readonly string[];
}

export interface Server {
  readonly load: Load;
  /** Makes an issue of a form's data, or rejects. */
  readonly create: (data: FormData) => Promise<Issue>;
}

/** The text entries of `data` under `name` (a form may send files too). */
const texts = (data: FormData, name: string): string[] =>
  data.getAll(name).filter((entry) => typeof entry === "string");

/** How a request ended. */
export type Outcome = "ok" | "failed" | "aborted";

export const createFake = (
  latency: number,
  fails: () => boolean,
  log: (request: string) => (outcome: Outcome) => void,
): Server => {
  let issues = 0;
  const answer = <T>(request: string, respond: () => T, abort?: AbortSignal): Promise<T> =>
    new Promise((resolve, reject) => {
      const end = log(request);
      const failing = fails();
      let done = false;
      const timer = setTimeout(() => {
        done = true;
        end(failing ? "failed" : "ok");
        if (failing) reject(new Error("503 Service Unavailable"));
        else resolve(respond());
      }, latency);
      abort?.addEventListener(
        "abort",
        () => {
          if (done) return;
          clearTimeout(timer);
          end("aborted");
          // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- what fetch rejects with
          reject(abort.reason);
        },
        { once: true },
      );
    });
  return {
    load: (abort) => answer("load lists", () => LISTS, abort),
    create: (data) =>
      answer("create issue", () => ({
        number: ++issues,
        title: texts(data, "title").join(""),
        labels: texts(data, "labels"),
        assignees: texts(data, "assignees"),
      })),
  };
};
