// A fake mail server, in memory: a few messages to start with and one more at each later list,
// each answer after `latency` ms, and a send failing when `fails` says so as it arrives. A message
// sent twice (a retry of one that arrived) is stored once.

import { ME, type Message, type Server } from "./mail.ts";

const ARRIVING: readonly Message[] = [
  {
    id: "minutes",
    from: "Barbara Liskov",
    to: ME,
    subject: "Reading list",
    body: "Three papers on data abstraction, the shortest first.",
  },
  {
    id: "talk",
    from: "Alan Kay",
    to: ME,
    subject: "Your talk",
    body: "The best way to predict the future is to give the talk.",
  },
];

const MESSAGES: readonly Message[] = [
  {
    id: "welcome",
    from: "Ada Lovelace",
    to: ME,
    subject: "Notes on the engine",
    body: "I have finished the notes. The last one computes Bernoulli numbers; tell me what you think.",
  },
  {
    id: "lunch",
    from: "Grace Hopper",
    to: ME,
    subject: "Lunch on Friday?",
    body: "There is a new place by the harbour. Noon?",
  },
  {
    id: "review",
    from: "Edsger Dijkstra",
    to: ME,
    subject: "Your patch",
    body: "Two of the gotos can go. The third one too, if you try.",
  },
];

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

export const createFake = (latency: number, fails: () => boolean): Server => {
  const stored = [...MESSAGES];
  const arriving = [...ARRIVING];
  let lists = 0;
  const answer = async <T>(abort: AbortSignal, respond: () => T): Promise<T> => {
    await delay(latency, abort);
    // Aborted after the timer fired, before this ran: not answered either
    abort.throwIfAborted();
    return respond();
  };
  return {
    list: (abort) =>
      answer(abort, () => {
        if (lists++ > 0 && arriving.length > 0) stored.unshift(arriving.shift()!);
        return stored.map(({ id, from, subject }) => ({ id, from, subject }));
      }),
    message: (id, abort) =>
      answer(abort, () => {
        const found = stored.find((message) => message.id === id);
        if (!found) throw new Error("No such message");
        return found;
      }),
    send: (message, abort) => {
      const failing = fails();
      return answer(abort, () => {
        if (failing) throw new Error("503 Service Unavailable");
        if (!stored.some(({ id }) => id === message.id)) stored.unshift(message);
      });
    },
  };
};
