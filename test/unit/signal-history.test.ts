// A bounded, independent model of VAL-01, OBS-02, RUN-01, BATCH-01 and LIFE-01. Callbacks only
// record their arguments, so per-subscriber histories are deterministic even when sibling delivery
// order is not. Every operation and holding boundary checks histories and immediate signal reads.
// The model has values, last observations, liveness and hold depth: no marks, queues or links.
// Excludes writes/errors in callbacks, NaN, trigger, computeds, scheduling and ownership.

import { describe, expect, test } from "bun:test";
import * as lite from "../../src/lite/signal.ts";
import * as semilite from "../../src/semilite/signal.ts";
import * as full from "../../src/signal.ts";
import { loadProduction } from "../fixtures/signal-module.ts";

interface Source {
  readonly v: number;
}
interface Api {
  readonly signal: (value: number) => Source;
  readonly get: (source: Source) => number;
  readonly set: (signal: Source, value: number) => void;
  readonly sub: (source: Source, fn: (value: number) => void) => unknown;
  readonly dispose: (handle: unknown) => void;
  readonly batch: <T>(fn: () => T) => T;
}
type Index = 0 | 1;
type Value = 0 | 1 | 2;
type Op =
  | { readonly kind: "set"; readonly source: Index; readonly value: Value }
  | { readonly kind: "read"; readonly source: Index }
  | { readonly kind: "sub"; readonly source: Index; readonly id: number }
  | { readonly kind: "dispose"; readonly id: number }
  | { readonly kind: "batch"; readonly body: readonly Op[] };
interface Program {
  readonly name: string;
  readonly initial: readonly [Value, Value];
  readonly ops: readonly Op[];
}
interface Subscriber {
  readonly source: Index;
  readonly history: number[];
  last: number;
  live: boolean;
}

/** This subset needs only equality against each live subscriber's own last delivered value. */
const checkHistory = (api: Api, program: Program): void => {
  const values = [...program.initial];
  const sources = program.initial.map((value) => api.signal(value));
  const subscribers: Subscriber[] = [];
  const histories: number[][] = [];
  const handles: unknown[] = [];
  const prefix: string[] = [];
  let holds = 0;
  let boundary = "initial state";

  const settle = (): void => {
    if (holds !== 0) return;
    for (const subscriber of subscribers) {
      const value = values[subscriber.source];
      if (subscriber.live && subscriber.last !== value) {
        subscriber.last = value;
        subscriber.history.push(value);
      }
    }
  };
  const check = (at: string): void => {
    boundary = at;
    expect({
      reads: sources.map((source) => api.get(source)),
      direct: sources.map((source) => source.v),
      histories,
    }).toEqual({
      reads: values,
      direct: values,
      histories: subscribers.map((subscriber) => subscriber.history),
    });
  };
  const execute = (ops: readonly Op[]): void => {
    for (const op of ops) {
      const indent = "  ".repeat(holds);
      boundary = `executing ${op.kind}`;
      if (op.kind === "batch") {
        prefix.push(`${indent}batch {`);
        let invocations = 0;
        holds++;
        api.batch(() => {
          invocations++;
          check("batch entry");
          execute(op.body);
          check("batch body complete, before exit delivery");
        });
        holds--;
        settle();
        prefix.push(`${indent}}`);
        boundary = "batch callback count";
        // Otherwise a skipped callback would suppress both actual and modeled operations.
        expect(invocations).toBe(1);
        check("batch returned");
      } else {
        if (op.kind === "set") {
          prefix.push(`${indent}set s${op.source} = ${op.value}`);
          values[op.source] = op.value;
          api.set(sources[op.source], op.value);
          settle();
        } else if (op.kind === "sub") {
          prefix.push(`${indent}sub ${op.id} <- s${op.source}`);
          const value = values[op.source];
          subscribers.push({ source: op.source, history: [value], last: value, live: true });
          const history: number[] = [];
          histories.push(history);
          handles.push(
            api.sub(sources[op.source], (next) => {
              history.push(next);
            }),
          );
        } else if (op.kind === "dispose") {
          prefix.push(`${indent}dispose ${op.id}`);
          api.dispose(handles[op.id]);
          subscribers[op.id].live = false;
        } else {
          prefix.push(`${indent}read s${op.source}`);
          // The check below reads both signals, including this explicit read operation.
        }
        check(`after ${op.kind}`);
      }
    }
  };

  try {
    check("initial state");
    execute(program.ops);
  } catch (error) {
    throw new Error(
      `${program.name}; initial=${JSON.stringify(program.initial)}; ${boundary}\n`
        + `Operation prefix:\n${prefix.join("\n")}`,
      { cause: error },
    );
  } finally {
    // Also repeat disposal of dead handles: both tiers provide independent subscription lifetimes.
    for (const handle of handles) api.dispose(handle);
  }
};

/**
 * Enumerate each source, each unequal restoration pair, and cancellation of either pending
 * subscription.
 */
const restorations: Program[] = [];
for (const source of [0, 1] as const) {
  const other = (1 - source) as Index;
  for (const start of [0, 1, 2] as const) {
    for (const middle of ([0, 1, 2] as const).filter((value) => value !== start)) {
      for (const cancel of [1, 2]) {
        const initial: [Value, Value] = [0, 0];
        initial[source] = start;
        restorations.push({
          name: `restoration s${source}: ${start}->${middle}->${start}, cancel ${cancel}`,
          initial,
          ops: [
            { kind: "sub", source, id: 0 },
            { kind: "sub", source: other, id: 1 },
            {
              kind: "batch",
              body: [
                { kind: "set", source, value: middle },
                { kind: "sub", source, id: 2 },
                {
                  kind: "batch",
                  body: [
                    { kind: "set", source, value: start },
                    { kind: "set", source: other, value: 1 },
                    { kind: "read", source },
                    { kind: "dispose", id: cancel },
                  ],
                },
                { kind: "read", source: other },
                { kind: "dispose", id: cancel },
              ],
            },
            { kind: "set", source, value: middle },
            { kind: "set", source: other, value: 0 },
            { kind: "read", source },
          ],
        });
      }
    }
  }
}

/** Seeded generation tracks only handle validity/capacity; it does not predict observations. */
const generated = (seed: number): Program => {
  let state = seed;
  const pick = (limit: number): number => {
    // xorshift32 makes the seed independent of host randomness and module execution order.
    // oxlint-disable-next-line no-bitwise
    state ^= state << 13;
    // oxlint-disable-next-line no-bitwise
    state ^= state >>> 17;
    // oxlint-disable-next-line no-bitwise
    state ^= state << 5;
    // oxlint-disable-next-line no-bitwise
    return (state >>> 0) % limit;
  };
  const live = new Set<number>();
  let next = 0;
  const attach = (source: Index): Op => {
    const id = next++;
    live.add(id);
    return { kind: "sub", source, id };
  };
  const dispose = (id: number): Op => {
    live.delete(id);
    return { kind: "dispose", id };
  };
  // Every seed exercises intermediate subscription history, nested holds, cancellation, and an
  // old first handle disposed again after a replacement subscription has been installed.
  const ops: Op[] = [
    attach(0),
    attach(1),
    {
      kind: "batch",
      body: [
        { kind: "set", source: 0, value: 1 },
        attach(0),
        {
          kind: "batch",
          body: [
            { kind: "set", source: 0, value: 0 },
            { kind: "set", source: 1, value: 2 },
            { kind: "read", source: 0 },
            dispose(1),
          ],
        },
        { kind: "read", source: 1 },
        dispose(1),
      ],
    },
    { kind: "set", source: 0, value: 2 },
    dispose(0),
    attach(0),
    dispose(0),
    { kind: "set", source: 0, value: 1 },
  ];
  // The shared budget includes batch nodes. Recursion is at most two holding levels.
  let remaining = 64;
  const append = (depth: number, count: number): Op[] => {
    const result: Op[] = [];
    for (let i = 0; i < count && remaining > 0; i++) {
      remaining--;
      const choice = pick(6);
      const source = pick(2) as Index;
      if (choice === 0 && depth < 2) {
        result.push({ kind: "batch", body: append(depth + 1, 2 + pick(3)) });
      } else if (choice === 1 && live.size < 3) {
        result.push(attach(source));
      } else if (choice === 2) {
        // Both live and already-dead handles are valid. Prefer live ones to exercise churn.
        const active = [...live];
        const id = active.length > 0 && pick(2) === 0 ? active[pick(active.length)] : pick(next);
        result.push(dispose(id));
      } else if (choice === 3) {
        result.push({ kind: "read", source });
      } else {
        result.push({ kind: "set", source, value: pick(3) as Value });
      }
    }
    return result;
  };
  ops.push(...append(0, remaining));
  return { name: `seed 0x${seed.toString(16)}`, initial: [0, 1], ops };
};

const seeds = [1, 2, 3, 305_419_896, 2_147_483_647, 2_654_435_769, 2_779_096_485, 3_735_928_559];
const programs = [...restorations, ...seeds.map((seed) => generated(seed))];
const [fullProduction, semiliteProduction, liteProduction] = await Promise.all([
  loadProduction<Api>(new URL("../../src/signal.ts", import.meta.url)),
  loadProduction<Api>(new URL("../../src/semilite/signal.ts", import.meta.url)),
  loadProduction<Api>(new URL("../../src/lite/signal.ts", import.meta.url)),
]);
const cores: readonly (readonly [string, Api])[] = [
  ["full source", full as unknown as Api],
  ["semilite source", semilite as unknown as Api],
  ["lite source", lite as unknown as Api],
  ["full minified production", fullProduction],
  ["semilite minified production", semiliteProduction],
  ["lite minified production", liteProduction],
];

// A batch checks entry, body completion, invocation count and the state after delivery.
const checks = (ops: readonly Op[]): number => {
  let count = 0;
  for (const op of ops) count += op.kind === "batch" ? 4 + checks(op.body) : 1;
  return count;
};

describe.each(cores)("history model: %s", (_name, api) => {
  for (const program of programs) {
    test(`[OBS-02, BATCH-01, LIFE-01] ${program.name}`, () => {
      expect.assertions(1 + checks(program.ops));
      checkHistory(api, program);
    });
  }
});

// This second model follows one scheduled effect through parity changes and self-writes.
// A relevant write can request a check. Only live execution changes the observed pair.
type Graph = Pick<
  typeof full,
  "signal" | "computed" | "get" | "set" | "scheduledEffect" | "dispose"
>;
const graphs = [
  ["full source", full],
  ["semilite source", semilite],
  ["full minified production", fullProduction],
  ["semilite minified production", semiliteProduction],
] as unknown as readonly (readonly [string, Graph])[];

describe.each(graphs)("scheduled history: %s", (_name, api) => {
  test.each([false, true])("[OBS-02, COMP-01, SCHED-01] initial self-write %s", (stale) => {
    expect.assertions(1);
    const histories = [];
    const expected = [];
    for (const first of [0, 1, 2]) {
      for (const second of [0, 1, 2]) {
        const input = api.signal(0);
        const other = api.signal(0);
        const unrelated = api.signal(0);
        const parity = api.computed(() => api.get(input) % 2);
        const jobs: (() => void)[] = [];
        const seen: number[][] = [];
        const handle = api.scheduledEffect(
          () => {
            seen.push([api.get(parity), api.get(other)]);
            if (stale) api.set(other, 1);
          },
          (commit) => jobs.push(commit),
        );
        try {
          api.set(unrelated, 1);
          const idle = jobs.length;
          api.set(input, first);
          const requests = jobs.length;
          api.set(input, second);
          const pending = jobs.length;
          jobs.shift()?.();
          histories.push({ first, second, idle, requests, pending, seen });

          const needsCheck = (value: number): boolean => value !== 0 && (stale || value % 2 !== 0);
          const requested = needsCheck(first);
          const accepted = requested || needsCheck(second);
          const live = accepted && (stale || second % 2 !== 0);
          expected.push({
            first,
            second,
            idle: 0,
            requests: Number(requested),
            pending: Number(accepted),
            seen: live
              ? [
                  [0, 0],
                  [second % 2, Number(stale)],
                ]
              : [[0, 0]],
          });
        } finally {
          api.dispose(handle);
          api.dispose(parity);
        }
      }
    }
    expect(histories).toEqual(expected);
  });
});
