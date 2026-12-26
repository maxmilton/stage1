// A fake product catalogue, in memory: the supplier's, so it names products this room does not
// stock too. Each answer comes after `latency` ms, and a lookup fails when `fails` says so as it
// arrives.

import type { Lookup } from "./delivery.ts";

const CATALOGUE: ReadonlyMap<string, string> = new Map([
  ["GT-250", "Green tea, 250 g tin"],
  ["BT-250", "Black tea, 250 g tin"],
  ["HN-340", "Honey, 340 g jar"],
  ["MG-300", "Mug, 300 ml"],
  ["TP-900", "Teapot, 900 ml"],
  ["CF-1000", "Coffee beans, 1 kg bag"],
]);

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

export const createFake =
  (latency: number, fails: () => boolean): Lookup =>
  async (code, abort) => {
    const failing = fails();
    await delay(latency, abort);
    // Aborted after the timer fired, before this ran: not answered either
    abort.throwIfAborted();
    if (failing) throw new Error("503 Service Unavailable");
    return CATALOGUE.get(code);
  };
