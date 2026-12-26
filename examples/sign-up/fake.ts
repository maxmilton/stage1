// A fake account server, in memory: a few names taken to start with, each answer after `latency`
// ms, and a request failing when `fails` says so as it arrives. One name is free whenever it is
// checked, but someone else takes it just before a sign-up with it arrives. `log` hears each request
// as it starts and, through what it returns, how it ended.

import type { Server } from "./account.ts";

/** Names someone has already. */
export const TAKEN: readonly string[] = ["admin", "max", "root"];
/** Free when checked, and taken by someone else just before a sign-up with it arrives. */
export const CONTESTED = "neo";

/** Resolves after `ms`, or rejects with the abort's reason if it aborts first. */
const delay = (ms: number, abort: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    abort.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- what fetch rejects with
        reject(abort.reason);
      },
      { once: true },
    );
  });

/** How a request ended. */
export type Outcome = "ok" | "failed" | "aborted";

export const createFake = (
  latency: number,
  fails: () => boolean,
  log: (request: string) => (outcome: Outcome) => void,
): Server => {
  const taken = new Set(TAKEN);
  const answer = async <T>(request: string, abort: AbortSignal, respond: () => T): Promise<T> => {
    const end = log(request);
    const failing = fails();
    try {
      await delay(latency, abort);
      // Aborted after the timer fired, before this ran: not answered either
      abort.throwIfAborted();
    } catch (error) {
      end("aborted");
      throw error;
    }
    end(failing ? "failed" : "ok");
    if (failing) throw new Error("503 Service Unavailable");
    return respond();
  };
  return {
    check: (name, abort) =>
      answer(`check ${name}`, abort, () => (taken.has(name) ? "taken" : "free")),
    signUp: ({ name }, abort) =>
      answer(`sign up ${name}`, abort, () => {
        // Someone else signs up with it first
        if (name === CONTESTED) taken.add(name);
        if (taken.has(name)) return "taken";
        taken.add(name);
        return "created";
      }),
  };
};
