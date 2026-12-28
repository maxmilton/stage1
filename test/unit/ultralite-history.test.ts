// A single-slot, recursive oracle for VAL-01, RUN-01, LIFE-01 and ERR-01.
// Unlike the held-tier history model, this model must deliver intermediate writes,
// propagate nested errors at the point of the write, and let old handles clear a slot.
// No pending queue, observation records, ownership or emulated batch.
import { describe, expect, test } from "bun:test";
import * as ultralite from "../../src/ultralite/signal.ts";
import { loadProduction } from "../fixtures/signal-module.ts";

type Api = typeof ultralite;
type Mode = "record" | "self-write" | "forward-write" | "throw";
const modes: readonly Mode[] = ["record", "self-write", "forward-write", "throw"];
interface Subscription {
  readonly source: number;
  readonly id: number;
  readonly mode: Mode;
}
const failure = new Error("application callback failed");
const returned = Symbol("returned");

/** Distinguishes a thrown payload from a normal return, including undefined. */
const outcome = (fn: () => void): unknown => {
  try {
    fn();
    return returned;
  } catch (error) {
    return error;
  }
};

/** Callback program; only the delivery/lifetime machinery differs between the two executions. */
const executeCallback = (
  sub: Subscription,
  value: number,
  trace: string[],
  write: (source: number, value: number) => void,
): void => {
  trace.push(`enter ${sub.id}:${value}`);
  if (value === 1) {
    if (sub.mode === "self-write") {
      write(sub.source, 2);
      write(sub.source, 0);
    } else if (sub.mode === "forward-write" && sub.source < 2) {
      write(sub.source + 1, 1);
      write(sub.source + 1, 2);
      write(sub.source + 1, 0);
    }
  }
  if (value === 2 && sub.mode === "throw") throw failure;
  trace.push(`exit ${sub.id}:${value}`);
};

/** Model the public single slot, not ultralite's object layout or callback representation. */
const checkHistory = (api: Api, seed: number): void => {
  const values = [0, 1, 2];
  const sources = values.map((value) => api.signal(value));
  const slots: (Subscription | undefined)[] = [undefined, undefined, undefined];
  const handles: { source: number; actual: ultralite.Effect }[] = [];
  const expected: string[] = [];
  const actual: string[] = [];
  const prefix: string[] = [];
  let next = 0;
  let state = seed;
  const pick = (limit: number): number => {
    // oxlint-disable-next-line no-bitwise
    state ^= state << 13;
    // oxlint-disable-next-line no-bitwise
    state ^= state >>> 17;
    // oxlint-disable-next-line no-bitwise
    state ^= state << 5;
    // oxlint-disable-next-line no-bitwise
    return (state >>> 0) % limit;
  };

  const modelWrite = (source: number, value: number): void => {
    if (values[source] === value) return;
    values[source] = value;
    const sub = slots[source];
    if (sub !== undefined) executeCallback(sub, value, expected, modelWrite);
  };
  const actualWrite = (source: number, value: number): void => {
    api.set(sources[source], value);
  };
  const check = (payloadMatches = true, handleMatches = true): void => {
    expect({
      reads: sources.map((source) => api.get(source)),
      direct: sources.map((source) => source.v),
      trace: actual,
      payloadMatches,
      handleMatches,
    }).toEqual({
      reads: values,
      direct: values,
      trace: expected,
      payloadMatches: true,
      handleMatches: true,
    });
    actual.length = 0;
    expected.length = 0;
  };
  const set = (source: number, value: number): void => {
    prefix.push(`set s${source} = ${value}`);
    const error = outcome(() => {
      modelWrite(source, value);
    });
    const result = outcome(() => {
      actualWrite(source, value);
    });
    check(result === error);
  };
  const subscribe = (source: number, mode: Mode): void => {
    const sub = { source, mode, id: next++ };
    prefix.push(`sub ${sub.id} <- s${source} (${mode})`);
    // Call only with a free slot; subscribing over a live one is unsupported.
    if (slots[source] !== undefined)
      throw new Error("Model attempted to subscribe over a live slot");
    slots[source] = sub;
    const error = outcome(() => {
      executeCallback(sub, values[source], expected, modelWrite);
    });
    if (error !== returned) slots[source] = undefined;
    const result = outcome(() => {
      const handle = api.sub(sources[source], (value) => {
        executeCallback(sub, value, actual, actualWrite);
      });
      handles.push({ source, actual: handle });
    });
    check(
      result === error,
      result !== returned
        || handles.at(-1)?.actual === (sources[source] as unknown as ultralite.Effect),
    );
  };
  const dispose = (index: number): void => {
    const handle = handles[index];
    prefix.push(`dispose handle ${index} (s${handle.source})`);
    // Handle identity follows the source, not the subscription generation.
    slots[handle.source] = undefined;
    api.dispose(handle.actual);
    check();
  };

  try {
    check();
    // Every seed includes a failing initial call, recursive initial and live calls,
    // a nested write that aborts its caller, and a stale handle clearing a replacement.
    subscribe(2, "throw"); // initial value is 2: failure leaves the slot free
    set(2, 0);
    subscribe(2, "throw");
    subscribe(1, "self-write"); // initial value is 1: recursive 2, then 0
    subscribe(0, "forward-write");
    dispose(1);
    subscribe(1, "forward-write");
    set(0, 1); // the downstream throw aborts both writers
    set(1, 0);
    set(1, 1);
    dispose(1); // old handle of s1 disposes its replacement
    set(1, 0); // differing write must not reach the replacement
    set(1, 1);
    subscribe(1, "forward-write"); // nested failure on initial call leaves slot free
    subscribe(1, "record");
    set(1, 2);
    set(2, 1);

    for (let step = 0; step < 96; step++) {
      const source = pick(values.length);
      const choice = pick(5);
      if (choice === 0 && slots[source] === undefined) subscribe(source, modes[pick(modes.length)]);
      else if (choice === 1 && handles.length > 0) dispose(pick(handles.length));
      else set(source, pick(3));
    }
  } catch (error) {
    throw new Error(`seed 0x${seed.toString(16)}\nOperation prefix:\n${prefix.join("\n")}`, {
      cause: error,
    });
  } finally {
    for (const handle of handles) api.dispose(handle.actual);
  }
};

const production = await loadProduction<Api>(
  new URL("../../src/ultralite/signal.ts", import.meta.url),
);
describe.each([
  ["source", ultralite],
  ["minified production", production],
] as const)("ultralite recursive history: %s", (_name, api) => {
  for (let index = 1; index <= 32; index++) {
    // oxlint-disable-next-line no-bitwise
    const seed = Math.imul(index, 0x9e3779b9) >>> 0;
    test(`seed 0x${seed.toString(16)}`, () => {
      // One initial state check, 17 fixed operations and 96 generated operations.
      expect.assertions(1 + 17 + 96);
      checkHistory(api, seed);
    });
  }
});
