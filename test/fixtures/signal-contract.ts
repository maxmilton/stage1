// Native public-API witnesses. Each check makes one assertion over the complete observations.
// Keeping those phases separate lets adversarial tests reject a semantic result without counting
// a broken transformation, setup exception, or cleanup exception as a detected violation.
import { expect } from "bun:test";
import type * as Full from "../../src/signal.ts";

export type FullAPI = typeof Full;

interface Source<out T> {
  // oxlint-disable-next-line id-length
  readonly v: T;
}

export interface BasicAPI {
  signal: <T>(value: T) => Source<T>;
  get: <T>(source: Source<T>) => T;
  set: <T>(signal: Source<T>, value: T) => void;
  sub: <T>(source: Source<T>, fn: (value: T) => void) => unknown;
  dispose: (handle: unknown) => void;
}

export interface SharedAPI extends BasicAPI {
  batch: <T>(fn: () => T) => T;
  trigger: <T>(source: Source<T>) => void;
  scheduledSub: <T>(
    source: Source<T>,
    fn: (value: T) => void,
    schedule: (run: () => void) => unknown,
  ) => unknown;
}

export interface ContractCase<in API> {
  readonly id: string;
  run: (api: API) => unknown;
  check: (observation: unknown) => void;
}

const witness = <API, Observation>(
  id: string,
  run: (api: API) => Observation,
  check: (observation: Observation) => void,
): ContractCase<API> => ({
  id,
  run,
  check: (value) => {
    check(value as Observation);
  },
});

type Outcome<T> = { threw: false; value: T } | { threw: true; error: unknown };
const attempt = <T>(fn: () => T): Outcome<T> => {
  try {
    return { threw: false, value: fn() };
  } catch (error) {
    return { threw: true, error };
  }
};

const copy = <T>(values: readonly T[]): T[] => [...values];

const withHandles = <T>(api: BasicAPI, run: (keep: (handle: unknown) => void) => T): T => {
  const handles: unknown[] = [];
  try {
    return run((handle) => {
      handles.push(handle);
    });
  } finally {
    for (const handle of handles) api.dispose(handle);
  }
};

const withOwner = <T>(api: FullAPI, run: (root: ReturnType<FullAPI["scope"]>) => T): T => {
  const root = api.scope(() => {});
  try {
    return api.within(root, () => run(root)) as T;
  } finally {
    api.dispose(root);
  }
};

// These programs use only the basic API. The held and recursive contracts deliberately
// interpret the same observations differently, rather than adapting one into the other.
const callbackWrites = (api: BasicAPI, initial: boolean) =>
  withHandles(api, (keep) => {
    const source = api.signal(initial ? 1 : 0);
    const other = api.signal(0);
    const trace: string[] = [];
    const reads: number[] = [];
    keep(
      api.sub(other, (value) => {
        trace.push(`other:${value}`);
      }),
    );
    keep(
      api.sub(source, (value) => {
        trace.push(`enter:${value}`);
        if (value === 1) {
          api.set(other, 1);
          reads.push(api.get(other));
          api.set(other, 0);
          api.set(source, 2);
          reads.push(api.get(source));
          api.set(source, 3);
        }
        trace.push(`exit:${value}`);
      }),
    );
    trace.push("sub returned");
    if (!initial) api.set(source, 1);
    trace.push("boundary returned");
    return { trace, reads, current: [api.get(source), api.get(other)] };
  });

const nestedFailure = (api: BasicAPI) =>
  withHandles(api, (keep) => {
    const source = api.signal(0);
    const failing = api.signal(0);
    const downstream = api.signal(0);
    const seen: number[] = [];
    const error = new Error("nested write");
    keep(
      api.sub(failing, (value) => {
        if (value === 1) {
          // Work created by the failure itself must survive a held delivery boundary.
          api.set(downstream, 1);
          throw error;
        }
      }),
    );
    keep(
      api.sub(downstream, (value) => {
        seen.push(value);
      }),
    );
    let inner: Outcome<void> | undefined;
    keep(
      api.sub(source, (value) => {
        if (value === 1) {
          inner = attempt(() => {
            api.set(failing, 1);
          });
        }
      }),
    );
    const outer = attempt(() => {
      api.set(source, 1);
    });
    const afterError = [...seen];
    const stored = api.get(failing);
    api.set(failing, 2);
    api.set(downstream, 2);
    return {
      innerThrew: inner?.threw,
      innerError: inner?.threw && inner.error === error,
      outerThrew: outer.threw,
      outerError: outer.threw && outer.error === error,
      afterError,
      stored,
      seen,
      current: [api.get(source), api.get(failing), api.get(downstream)],
    };
  });

const handleReplacement = (api: BasicAPI) =>
  withHandles(api, (keep) => {
    const source = api.signal(0);
    const first: number[] = [];
    const second: number[] = [];
    const original = api.sub(source, (value) => {
      first.push(value);
    });
    keep(original);
    api.dispose(original);
    const replacement = api.sub(source, (value) => {
      second.push(value);
    });
    keep(replacement);
    api.set(source, 1);
    api.dispose(original);
    api.set(source, 2);
    return {
      first,
      second,
      current: api.get(source),
      sameHandle: original === replacement,
      sourceHandle: replacement === source,
    };
  });

export const basicCases: readonly ContractCase<BasicAPI>[] = [
  witness(
    "VAL-storage",
    (api: BasicAPI) =>
      withHandles(api, (keep) => {
        const zeroCounts = [0, 0];
        const zeros = [api.signal(0), api.signal(-0)];
        for (const [index, source] of zeros.entries()) {
          keep(
            api.sub(source, () => {
              zeroCounts[index]++;
            }),
          );
          api.set(source, index === 0 ? -0 : 0);
        }
        let invoked = 0;
        const first = (): number => ++invoked;
        const next = (): number => ++invoked;
        const source = api.signal(first);
        const seen: (() => number)[] = [];
        keep(
          api.sub(source, (value) => {
            seen.push(value);
          }),
        );
        api.set(source, next);
        api.set(source, next);
        return {
          signs: [Object.is(api.get(zeros[0]), 0), Object.is(api.get(zeros[1]), -0)],
          zeroCounts: [...zeroCounts],
          functions: [seen.length, seen[0] === first, seen[1] === next, api.get(source) === next],
          invoked,
        };
      }),
    (value) => {
      expect(value).toEqual({
        signs: [true, true],
        zeroCounts: [1, 1],
        functions: [2, true, true, true],
        invoked: 0,
      });
    },
  ),
  witness(
    "LIFE-cancel",
    (api: BasicAPI) =>
      withHandles(api, (keep) => {
        const source = api.signal(0);
        const seen: number[] = [];
        const handle = api.sub(source, (value) => {
          seen.push(value);
        });
        keep(handle);
        api.set(source, 1);
        api.dispose(handle);
        api.dispose(handle);
        api.set(source, 2);
        return { seen: [...seen], current: api.get(source) };
      }),
    (value) => {
      expect(value).toEqual({ seen: [0, 1], current: 2 });
    },
  ),
  witness(
    "ERR-initial-and-live",
    (api: BasicAPI) =>
      withHandles(api, (keep) => {
        const source = api.signal(0);
        let failedCalls = 0;
        const failed = attempt(() =>
          api.sub(source, () => {
            failedCalls++;
            // oxlint-disable-next-line no-throw-literal typescript/only-throw-error
            throw undefined;
          }),
        );
        if (!failed.threw) keep(failed.value);
        api.set(source, 1);
        const seen: number[] = [];
        const error = new RangeError("application error");
        keep(
          api.sub(source, (value) => {
            seen.push(value);
            if (value === 2) throw error;
          }),
        );
        const live = attempt(() => {
          api.set(source, 2);
        });
        const stored = api.get(source);
        api.set(source, 2);
        api.set(source, 3);
        return {
          initialPayload: failed.threw && failed.error === undefined,
          failedCalls,
          livePayload: live.threw && live.error === error,
          stored,
          seen,
        };
      }),
    (value) => {
      expect(value).toEqual({
        initialPayload: true,
        failedCalls: 1,
        livePayload: true,
        stored: 2,
        seen: [1, 2, 3],
      });
    },
  ),
];

export const heldCases: readonly ContractCase<BasicAPI>[] = [
  witness(
    "RUN-held-callback-writes",
    (api: BasicAPI) => [callbackWrites(api, true), callbackWrites(api, false)],
    (observations) => {
      const delivered = ["enter:1", "exit:1", "enter:3", "exit:3"];
      expect(observations).toEqual([
        {
          trace: ["other:0", ...delivered, "sub returned", "boundary returned"],
          reads: [1, 2],
          current: [3, 0],
        },
        {
          trace: [
            "other:0",
            "enter:0",
            "exit:0",
            "sub returned",
            ...delivered,
            "boundary returned",
          ],
          reads: [1, 2],
          current: [3, 0],
        },
      ]);
    },
  ),
  witness("ERR-held-nested-write", nestedFailure, (value) => {
    expect(value).toEqual({
      innerThrew: false,
      innerError: false,
      outerThrew: true,
      outerError: true,
      afterError: [0, 1],
      stored: 1,
      seen: [0, 1, 2],
      current: [1, 2, 2],
    });
  }),
  witness("LIFE-independent-handles", handleReplacement, (value) => {
    // Only ultralite specifies whether the handle is the signal itself.
    expect(value).toMatchObject({
      first: [0],
      second: [0, 1, 2],
      current: 2,
      sameHandle: false,
    });
  }),
];

export const sharedCases: readonly ContractCase<SharedAPI>[] = [
  ...heldCases,
  witness(
    "VAL-force-isolated-observations",
    (api: SharedAPI) =>
      withHandles(api, (keep) => {
        const original = { value: 0 };
        const source = api.signal(original);
        const first: number[] = [];
        const second: number[] = [];
        keep(
          api.sub(source, (value) => {
            first.push(value.value);
          }),
        );
        const inside = api.batch(() => {
          original.value = 1;
          api.trigger(source);
          keep(
            api.sub(source, (value) => {
              second.push(value.value);
            }),
          );
          api.set(source, { value: 2 });
          api.set(source, original);
          return [first.length, second.length, api.get(source) === original];
        });
        const forced = [[...first], [...second]];
        api.set(source, original);
        const equal = [[...first], [...second]];
        api.set(source, { value: 1 });
        return { inside, forced, equal, later: [first, second] };
      }),
    (value) => {
      expect(value).toEqual({
        inside: [1, 1, true],
        forced: [[0, 1], [1]],
        equal: [[0, 1], [1]],
        later: [
          [0, 1, 1],
          [1, 1],
        ],
      });
    },
  ),
  witness(
    "SCHED-sub-renew-force-cancel",
    (api: SharedAPI) =>
      withHandles(api, (keep) => {
        const source = api.signal(0);
        const jobs: (() => void)[] = [];
        const seen: number[] = [];
        const handle = api.scheduledSub(
          source,
          (value) => {
            seen.push(value);
          },
          (run) => jobs.push(run),
        );
        keep(handle);
        const states: number[][] = [];
        const record = (): void => {
          states.push([jobs.length, seen.length, api.get(source)]);
        };
        const commit = (): void => {
          jobs.shift()?.();
          record();
        };
        record();
        api.set(source, 1);
        api.set(source, 0);
        record();
        commit(); // restoration suppresses delivery but consumes the request
        api.set(source, 1);
        api.trigger(source); // outstanding force must survive restoration while pending
        api.set(source, 0);
        record();
        commit();
        api.set(source, 2);
        record();
        commit();
        api.set(source, 3);
        api.dispose(handle);
        record();
        commit(); // disposed host job is inert
        api.set(source, 4);
        record();
        return { states, seen };
      }),
    (value) => {
      expect(value).toEqual({
        states: [
          [0, 1, 0],
          [1, 1, 0],
          [0, 1, 0],
          [1, 1, 0],
          [0, 2, 0],
          [1, 2, 2],
          [0, 3, 2],
          [1, 3, 3],
          [0, 3, 3],
          [0, 3, 4],
        ],
        seen: [0, 0, 2],
      });
    },
  ),
  witness(
    "OBS-history",
    (api: SharedAPI) =>
      withHandles(api, (keep) => {
        const source = api.signal(0);
        const first: number[] = [];
        const second: number[] = [];
        const inside: number[] = [];
        keep(
          api.sub(source, (value) => {
            first.push(value);
          }),
        );
        const returned = api.batch(() => {
          api.set(source, 1);
          keep(
            api.sub(source, (value) => {
              second.push(value);
            }),
          );
          api.batch(() => {
            api.set(source, 2);
            inside.push(api.get(source), first.length, second.length);
            api.set(source, 0);
          });
          inside.push(first.length, second.length);
          return 42;
        });
        const restored = [[...first], [...second]];
        api.set(source, 2);
        return { returned, inside, restored, later: [[...first], [...second]] };
      }),
    (value) => {
      expect(value).toEqual({
        returned: 42,
        inside: [2, 1, 1, 1, 1],
        restored: [[0], [1, 0]],
        later: [
          [0, 2],
          [1, 0, 2],
        ],
      });
    },
  ),
  witness(
    "RUN-failed-delivery",
    (api: SharedAPI) =>
      withHandles(api, (keep) => {
        const source = api.signal(0);
        const error = new Error("delivery");
        const seen: number[] = [];
        keep(
          api.sub(source, (value) => {
            seen.push(value);
            if (value === 1) throw error;
          }),
        );
        const first = attempt(() => {
          api.set(source, 1);
        });
        const restored = attempt(() => {
          api.batch(() => {
            api.set(source, 2);
            api.set(source, 1);
          });
        });
        const afterRestore = [...seen];
        const later = attempt(() => {
          api.set(source, 3);
        });
        return {
          firstPayload: first.threw && first.error === error,
          restoredThrew: restored.threw,
          afterRestore,
          laterThrew: later.threw,
          seen: [...seen],
        };
      }),
    (value) => {
      expect(value).toEqual({
        firstPayload: true,
        restoredThrew: false,
        afterRestore: [0, 1],
        laterThrew: false,
        seen: [0, 1, 3],
      });
    },
  ),
  witness(
    "RUN-boundary-errors",
    (api: SharedAPI) =>
      withHandles(api, (keep) => {
        const sole = api.signal(0);
        keep(
          api.sub(sole, (value) => {
            // oxlint-disable-next-line no-throw-literal typescript/only-throw-error
            if (value === 1) throw undefined;
          }),
        );
        const single = attempt(() => {
          api.set(sole, 1);
        });
        const source = api.signal(0);
        const errors = [new Error("a"), new Error("b")];
        const seen: number[][] = [[], [], [], []];
        const log: string[] = [];
        let writing = false;
        let nested = false;
        let current = true;
        const subscribe = (index: number): void => {
          keep(
            api.sub(source, (value) => {
              nested ||= writing;
              current &&= value === api.get(source);
              seen[index].push(value);
              log.push(`${index}:${value}`);
              if (index === 0 && value === 1) {
                writing = true;
                try {
                  api.set(source, 2);
                } finally {
                  writing = false;
                  log.push("writer exit");
                }
              }
              if (value === 2 && (index === 1 || index === 2)) throw errors[index - 1];
            }),
          );
        };
        for (let index = 0; index < 4; index++) subscribe(index);
        const outcome = attempt(() => {
          api.set(source, 1);
        });
        log.push("boundary");
        // Snapshot before finally: cleanup must not hide an incomplete delivery boundary.
        return {
          nested,
          current,
          solePayload: single.threw && single.error === undefined,
          payload: outcome.threw && errors.includes(outcome.error as Error),
          seen: seen.map((values) => copy(values)),
          log: [...log],
        };
      }),
    ({ log, seen, ...outcome }) => {
      const exit = log.indexOf("writer exit");
      expect({
        ...outcome,
        // Sibling order determines who sees the intermediate write.
        unexpected: seen.filter(
          (history) => !Bun.deepEquals(history, [0, 2]) && !Bun.deepEquals(history, [0, 1, 2]),
        ),
        exited: exit !== -1,
        deliveredAfterExit: seen.map((_, index) => log.indexOf(`${index}:2`) > exit),
        last: log.at(-1),
      }).toEqual({
        nested: false,
        current: true,
        solePayload: true,
        payload: true,
        unexpected: [],
        exited: true,
        deliveredAfterExit: [true, true, true, true],
        last: "boundary",
      });
    },
  ),
];

// Ultralite's public delivery and lifetime rules are intentionally not the held-tier rules.
// No batch, force, scheduler, independent handle or extra subscriber is emulated here.
export const ultraliteCases: readonly ContractCase<BasicAPI>[] = [
  witness(
    "RUN-recursive-callback-writes",
    (api: BasicAPI) => [callbackWrites(api, true), callbackWrites(api, false)],
    (observations) => {
      const delivered = [
        "enter:1",
        "other:1",
        "other:0",
        "enter:2",
        "exit:2",
        "enter:3",
        "exit:3",
        "exit:1",
      ];
      expect(observations).toEqual([
        {
          trace: ["other:0", ...delivered, "sub returned", "boundary returned"],
          reads: [1, 2],
          current: [3, 0],
        },
        {
          trace: [
            "other:0",
            "enter:0",
            "exit:0",
            "sub returned",
            ...delivered,
            "boundary returned",
          ],
          reads: [1, 2],
          current: [3, 0],
        },
      ]);
    },
  ),
  witness("ERR-recursive-nested-write", nestedFailure, (value) => {
    expect(value).toEqual({
      innerThrew: true,
      innerError: true,
      outerThrew: false,
      outerError: false,
      afterError: [0, 1],
      stored: 1,
      seen: [0, 1, 2],
      current: [1, 2, 2],
    });
  }),
  witness("LIFE-source-handle", handleReplacement, (value) => {
    expect(value).toEqual({
      first: [0],
      second: [0, 1],
      current: 2,
      sameHandle: true,
      sourceHandle: true,
    });
  }),
];

export const fullCases: readonly ContractCase<FullAPI>[] = [
  witness(
    "COMP-equal-path",
    (api: FullAPI) =>
      (["memo", "before", "after", "indirect", "scheduled"] as const).map((mode) =>
        withOwner(api, () => {
          const input = api.signal(0);
          const other = api.signal(0);
          const unrelated = api.signal(0);
          const parity = api.computed(() => api.get(input) % 2);
          const source = mode === "indirect" ? api.computed(() => api.get(parity)) : parity;
          const jobs: (() => void)[] = [];
          const seen: number[] = [];
          const render = (): void => {
            if (mode === "before") seen.push(api.get(other));
            const value = api.get(source);
            if (mode !== "before") seen.push(mode === "memo" ? value : api.get(other));
            if (seen.length === 1) api.set(mode === "memo" ? input : other, 1);
          };
          if (mode === "scheduled") api.scheduledEffect(render, (commit) => jobs.push(commit));
          else api.effect(render);
          if (mode === "indirect") {
            // A current direct reader cannot certify readers behind another computed.
            api.effect(() => {
              api.get(parity);
            });
          }
          // Pin the previous cache independently of when self-write repair refreshed it.
          const cached = api.get(parity);
          api.set(unrelated, 1);
          const idle = [seen.length, jobs.length];
          api.set(input, input.v + 2);
          const beforeCommit = [seen.length, jobs.length];
          jobs.shift()?.();
          api.set(input, input.v + 2);
          return { cached, idle, beforeCommit, seen, pending: jobs.length };
        }),
      ),
    (observations) => {
      const current = { cached: 0, idle: [1, 0], beforeCommit: [2, 0], seen: [0, 1], pending: 0 };
      expect(observations).toEqual([
        { ...current, cached: 1 },
        current,
        current,
        current,
        { ...current, beforeCommit: [1, 1] },
      ]);
    },
  ),
  witness(
    "COMP-signed-zero",
    (api: FullAPI) =>
      withOwner(api, () => {
        const negative = api.signal(false);
        const zero = api.computed(() => (api.get(negative) ? -0 : 0));
        const inverse = api.computed(() => 1 / api.get(zero));
        const initial = api.get(inverse);
        api.set(negative, true);
        return [initial, api.get(inverse), 1 / api.get(zero)];
      }),
    (values) => {
      expect(values).toEqual([Infinity, Infinity, -Infinity]);
    },
  ),
  witness(
    "OBS-restored-eligibility",
    (api: FullAPI) =>
      (["sole", "repeat", "observer", "batch"] as const).flatMap((arrangement) =>
        [0, 1].map((otherFinal) =>
          withOwner(api, () => {
            const source = api.signal(0);
            const other = api.signal(0);
            const seen: number[][] = [];
            let first = true;
            api.effect(() => {
              const value = api.get(source);
              if (arrangement === "repeat") api.get(source);
              seen.push([value, api.get(other)]);
              if (first) {
                first = false;
                api.set(source, 1);
                api.set(other, 1);
                if (otherFinal === 0) api.set(other, 0);
              }
            });
            if (arrangement === "observer") api.sub(source, () => {});
            const initial = seen.map((pair) => copy(pair));
            api.set(source, 1); // Equal storage is still a no-op, even with stale observations.
            const equalStorage = seen.map((pair) => copy(pair));
            if (arrangement === "batch")
              api.batch(() => {
                api.set(source, 0);
              });
            else api.set(source, 0);
            return {
              arrangement,
              otherFinal,
              initial,
              equalStorage,
              restored: seen.map((pair) => copy(pair)),
            };
          }),
        ),
      ),
    (observations) => {
      const initial = [[0, 0]];
      expect(observations).toEqual(
        (["sole", "repeat", "observer", "batch"] as const).flatMap((arrangement) => [
          { arrangement, otherFinal: 0, initial, equalStorage: initial, restored: initial },
          {
            arrangement,
            otherFinal: 1,
            initial,
            equalStorage: initial,
            restored: [
              [0, 0],
              [0, 1],
            ],
          },
        ]),
      );
    },
  ),
  witness(
    "COMP-next-write",
    (api: FullAPI) =>
      withOwner(api, () => {
        const source = api.signal(0);
        const memo = api.computed(() => api.get(source));
        const seen: number[] = [];
        api.effect(() => {
          seen.push(api.get(memo));
        });
        const during = api.batch(() => {
          api.set(source, 1);
          api.set(source, 0);
          const restored = api.get(memo);
          api.set(source, 2);
          return [restored, ...seen];
        });
        return { during, seen };
      }),
    (value) => {
      expect(value).toEqual({ during: [0, 0], seen: [0, 2] });
    },
  ),
  witness(
    "COMP-restored-validation",
    (api: FullAPI) =>
      (["changed", "equal", "changed failure", "cached failure"] as const).map((mode) =>
        withOwner(api, () => {
          const source = api.signal(0);
          const other = api.signal(0);
          const stable = { value: 0 };
          const errors = [new Error("before"), new Error("after")];
          let evaluations = 0;
          const memo = api.computed(() => {
            evaluations++;
            const value = api.get(other);
            if (mode === "changed failure") throw errors[value];
            // oxlint-disable-next-line typescript/only-throw-error
            if (mode === "cached failure") throw Number.NaN;
            return mode === "equal" ? stable : { value };
          });
          const seen: string[] = [];
          const outcomes: Outcome<{ value: number }>[] = [];
          let first = true;
          api.effect(() => {
            api.get(source);
            const outcome = attempt(() => api.get(memo));
            outcomes.push(outcome);
            if (!outcome.threw) seen.push(`return ${outcome.value.value}`);
            else if (outcome.error === errors[0]) seen.push("throw before");
            else if (outcome.error === errors[1]) seen.push("throw after");
            else if (Number.isNaN(outcome.error)) seen.push("throw NaN");
            else seen.push("unexpected failure");
            if (first) {
              first = false;
              api.set(source, 1);
              if (mode !== "cached failure") api.set(other, 1);
            }
          });
          // Prime a clean outcome explicitly: admissible earlier validation timing is irrelevant.
          const primed = attempt(() => api.get(memo));
          const before = evaluations;
          api.set(source, 0);
          const last = outcomes.at(-1);
          const cached =
            last !== undefined
            && (primed.threw
              ? last.threw && Object.is(last.error, primed.error)
              : !last.threw && last.value === primed.value);
          return { mode, seen: [...seen], cached, stayedClean: evaluations === before };
        }),
      ),
    (observations) => {
      const cached = { cached: true, stayedClean: true };
      expect(observations).toEqual([
        { mode: "changed", seen: ["return 0", "return 1"], ...cached },
        { mode: "equal", seen: ["return 0"], ...cached },
        { mode: "changed failure", seen: ["throw before", "throw after"], ...cached },
        { mode: "cached failure", seen: ["throw NaN"], ...cached },
      ]);
    },
  ),
  witness(
    "FORCE-restored-eligibility",
    (api: FullAPI) =>
      withOwner(api, () => {
        const source = api.signal(0);
        const other = api.signal(0);
        let calls = 0;
        api.effect(() => {
          calls++;
          api.get(source);
          api.get(other);
          if (calls === 1) {
            api.set(source, 1);
            api.trigger(other);
            api.get(other);
          }
        });
        const counts = [calls];
        api.set(source, 1);
        counts.push(calls);
        api.set(source, 0);
        counts.push(calls);
        api.batch(() => {
          api.set(source, 1);
          api.set(source, 0);
        });
        counts.push(calls);
        return { counts, values: [api.get(source), api.get(other)] };
      }),
    (value) => {
      expect(value).toEqual({ counts: [1, 1, 2, 2], values: [0, 0] });
    },
  ),
  witness(
    "RUN-restored-boundaries",
    (api: FullAPI) => {
      const scheduled = withOwner(api, () => {
        const source = api.signal(0);
        const other = api.signal(0);
        const jobs: (() => void)[] = [];
        const seen: number[][] = [];
        let first = true;
        api.scheduledEffect(
          () => {
            seen.push([api.get(source), api.get(other)]);
            if (first) {
              first = false;
              api.set(source, 1);
              api.set(other, 1);
            }
          },
          (job) => {
            jobs.push(job);
          },
        );
        const initial = { pending: jobs.length, seen: seen.map((pair) => copy(pair)) };
        api.set(source, 0);
        const requested = { pending: jobs.length, seen: seen.map((pair) => copy(pair)) };
        api.set(other, 2);
        const coalesced = { pending: jobs.length, seen: seen.map((pair) => copy(pair)) };
        jobs.shift()?.();
        const completed = { pending: jobs.length, seen: seen.map((pair) => copy(pair)) };
        api.batch(() => {
          api.set(other, 3);
          api.set(other, 2);
        });
        return {
          initial,
          requested,
          coalesced,
          completed,
          restored: { pending: jobs.length, seen: seen.map((pair) => copy(pair)) },
        };
      });
      const failure = withOwner(api, () => {
        const source = api.signal(0);
        const other = api.signal(0);
        const output = api.signal(0);
        const seen: number[][] = [];
        const drained: number[] = [];
        api.effect(() => {
          drained.push(api.get(output));
        });
        let first = true;
        api.effect(() => {
          seen.push([api.get(source), api.get(other)]);
          if (first) {
            first = false;
            api.set(source, 1);
            api.set(other, 1);
          } else {
            api.set(output, 1);
            // oxlint-disable-next-line no-throw-literal typescript/only-throw-error
            throw undefined;
          }
        });
        const outcome = attempt(() => {
          api.set(source, 0);
        });
        return {
          payload: outcome.threw && outcome.error === undefined,
          seen: seen.map((pair) => copy(pair)),
          drained: [...drained],
        };
      });
      return { scheduled, failure };
    },
    (value) => {
      expect(value).toEqual({
        scheduled: {
          initial: { pending: 0, seen: [[0, 0]] },
          requested: { pending: 1, seen: [[0, 0]] },
          coalesced: { pending: 1, seen: [[0, 0]] },
          completed: {
            pending: 0,
            seen: [
              [0, 0],
              [0, 2],
            ],
          },
          restored: {
            pending: 0,
            seen: [
              [0, 0],
              [0, 2],
            ],
          },
        },
        failure: {
          payload: true,
          seen: [
            [0, 0],
            [0, 1],
          ],
          drained: [0, 1],
        },
      });
    },
  ),
  witness(
    "OBS-multiple",
    (api: FullAPI) =>
      withOwner(api, () => {
        const source = api.signal(1);
        const seen: number[] = [];
        let first = true;
        api.effect(() => {
          seen.push(api.get(source));
          if (first) {
            first = false;
            api.set(source, 0);
            api.get(source);
            api.set(source, 1);
          }
        });
        const initial = [...seen];
        api.set(source, 0);

        const other = api.signal(0);
        const wake = api.signal(0);
        const pairs: number[][] = [];
        let mixed = true;
        api.effect(() => {
          const before = api.get(other);
          if (mixed) {
            mixed = false;
            api.set(other, 1);
          }
          const after = api.get(other);
          api.get(wake);
          pairs.push([before, after]);
        });
        api.batch(() => {
          api.set(wake, 1);
          api.set(wake, 0);
        });
        return { initial, seen: [...seen], pairs: pairs.map((pair) => copy(pair)) };
      }),
    (value) => {
      expect(value).toEqual({
        initial: [1],
        seen: [1, 0],
        pairs: [
          [0, 1],
          [1, 1],
        ],
      });
    },
  ),
  witness(
    "OBS-force",
    (api: FullAPI) =>
      withOwner(api, () => {
        const afterSource = api.signal({});
        const afterWake = api.signal(0);
        let afterCalls = 0;
        api.effect(() => {
          afterCalls++;
          api.get(afterSource);
          if (afterCalls === 1) api.trigger(afterSource);
          api.get(afterSource);
          api.get(afterWake);
        });
        const after = [afterCalls];
        for (let check = 0; check < 2; check++) {
          api.batch(() => {
            api.set(afterWake, 1);
            api.set(afterWake, 0);
          });
          after.push(afterCalls);
        }

        const beforeSource = api.signal({});
        const beforeWake = api.signal(0);
        let beforeCalls = 0;
        let fire = false;
        api.effect(() => {
          beforeCalls++;
          api.get(beforeWake);
          if (fire) {
            fire = false;
            api.trigger(beforeSource);
          }
          api.get(beforeSource);
        });
        const before = [beforeCalls];
        fire = true;
        api.set(beforeWake, 1);
        before.push(beforeCalls);
        api.batch(() => {
          api.set(beforeWake, 2);
          api.set(beforeWake, 1);
        });
        before.push(beforeCalls);
        return { after, before };
      }),
    (value) => {
      expect(value).toEqual({ after: [1, 2, 2], before: [1, 2, 2] });
    },
  ),
  witness(
    "COMP-clean-cache",
    (api: FullAPI) =>
      withOwner(api, () => {
        const source = api.signal(Number.NaN);
        const sample = api.signal(0);
        let evaluations = 0;
        const memo = api.computed(() => {
          evaluations++;
          return { value: api.get(source), sample: api.untracked(() => api.get(sample)) };
        });
        const first = api.get(memo);
        const same = [api.get(memo) === first];
        const subscriber = api.effect(() => {
          api.get(memo);
        });
        api.dispose(subscriber);
        api.set(sample, 1);
        same.push(api.get(memo) === first);

        const normal = api.signal(0);
        let normalEvaluations = 0;
        const restored = api.computed(() => {
          normalEvaluations++;
          return { value: api.get(normal) };
        });
        const before = api.get(restored);
        api.batch(() => {
          api.set(normal, 1);
          api.set(normal, 0);
        });
        const last = api.get(memo);
        const restoredIdentity = api.get(restored) === before;
        return {
          same,
          evaluations,
          sample: last.sample,
          restoredIdentity,
          normalEvaluations,
        };
      }),
    (value) => {
      expect(value).toEqual({
        same: [true, true],
        evaluations: 1,
        sample: 0,
        restoredIdentity: true,
        normalEvaluations: 1,
      });
    },
  ),
  witness(
    "COMP-outcomes",
    (api: FullAPI) =>
      withOwner(api, () => {
        const mode = api.signal(0);
        const payload = { label: "same return and throw" };
        const other = { label: "different throw" };
        const memo = api.computed(() => {
          const value = api.get(mode);
          // These payloads deliberately are not Error instances.
          // oxlint-disable-next-line typescript/only-throw-error
          if (value === 1) throw payload;
          // oxlint-disable-next-line typescript/only-throw-error
          if (value === 3) throw other;
          return payload;
        });
        const seen: string[] = [];
        api.effect(() => {
          const result = attempt(() => api.get(memo));
          if (result.threw) {
            if (result.error === payload) seen.push("throw:same");
            else if (result.error === other) seen.push("throw:other");
            else seen.push("throw:wrong");
          } else seen.push(`return:${result.value === payload ? "same" : "wrong"}`);
        });
        api.set(mode, 1);
        const cached = attempt(() => api.get(memo));
        api.set(mode, 3);
        api.set(mode, 2);

        const source = api.signal(0);
        const wake = api.signal(0);
        let evaluations = 0;
        let calls = 0;
        const failure = api.computed(() => {
          evaluations++;
          api.get(source);
          // oxlint-disable-next-line typescript/only-throw-error
          throw Number.NaN;
        });
        const nanPayloads: boolean[] = [];
        const readFailure = (): void => {
          const result = attempt(() => api.get(failure));
          nanPayloads.push(result.threw && Number.isNaN(result.error));
        };
        api.effect(() => {
          calls++;
          readFailure();
          api.get(wake);
        });
        api.batch(() => {
          api.set(wake, 1);
          api.set(wake, 0);
        });
        readFailure();
        readFailure();
        return {
          seen: [...seen],
          cachedPayload: cached.threw && cached.error === payload,
          cachedNaN: { evaluations, calls, payloads: [...nanPayloads] },
        };
      }),
    (value) => {
      expect(value).toEqual({
        seen: ["return:same", "throw:same", "throw:other", "return:same"],
        cachedPayload: true,
        cachedNaN: { evaluations: 1, calls: 1, payloads: [true, true, true] },
      });
    },
  ),
  witness(
    "COMP-equality",
    (api: FullAPI) =>
      withOwner(api, () => {
        const source = api.signal(0);
        const parity = api.computed(() => api.get(source) % 2);
        const boxed = api.computed(() => ({ value: api.get(parity) }));
        const seen: number[] = [];
        api.effect(() => {
          seen.push(api.get(boxed).value);
        });
        const first = api.get(boxed);
        api.set(source, 2);
        const same = api.get(boxed) === first;
        api.set(source, 3);
        return { same, different: api.get(boxed) !== first, seen: [...seen] };
      }),
    (value) => {
      expect(value).toEqual({ same: true, different: true, seen: [0, 1] });
    },
  ),
  witness(
    "COMP-demand",
    (api: FullAPI) =>
      withOwner(api, () => {
        const on = api.signal(true);
        const source = api.signal(0);
        const sample = api.signal(0);
        let cold = 0;
        api.computed(() => {
          cold++;
          return api.get(source);
        });
        let evaluations = 0;
        const memo = api.computed(() => {
          evaluations++;
          return [api.get(source), api.untracked(() => api.get(sample))];
        });
        const seen: number[][] = [];
        api.effect(() => {
          if (api.get(on)) seen.push(api.get(memo));
        });
        api.batch(() => {
          api.set(on, false);
          api.set(source, 1);
        });
        const afterHide = evaluations;
        api.set(sample, 10);
        api.set(on, true);
        const last = api.get(memo);
        const cached = api.get(memo) === last;
        return {
          afterHide,
          evaluations,
          seen: seen.map((pair) => copy(pair)),
          cold,
          cached,
        };
      }),
    (value) => {
      expect([
        {
          afterHide: 1,
          evaluations: 2,
          seen: [
            [0, 0],
            [1, 10],
          ],
          cold: 0,
          cached: true,
        },
        {
          afterHide: 2,
          evaluations: 2,
          seen: [
            [0, 0],
            [1, 0],
          ],
          cold: 0,
          cached: true,
        },
      ]).toContainEqual(value);
    },
  ),
  witness(
    "OWN-scope",
    (api: FullAPI) =>
      withOwner(api, (root) => {
        const clock = api.signal(0);
        const shielded = api.signal(0);
        const childSource = api.signal(0);
        const seen: number[] = [];
        const owners: boolean[] = [];
        let runs = 0;
        api.effect(() => {
          runs++;
          api.get(clock);
          const parent = api.owner();
          const scope = api.scope(() => {
            api.get(shielded);
            const current = api.owner();
            const child = api.effect(() => {
              seen.push(api.get(childSource));
            });
            owners.push(api.ownerOf(child) === current);
          });
          owners.push(api.ownerOf(scope) === parent);
        });
        api.set(shielded, 1);
        const afterShielded = runs;
        api.set(childSource, 1);
        api.set(clock, 1);
        api.set(childSource, 2);
        return {
          afterShielded,
          runs,
          seen: [...seen],
          owners: owners.every(Boolean),
          restoredOwner: api.owner() === root,
        };
      }),
    (value) => {
      expect(value).toEqual({
        afterShielded: 1,
        runs: 2,
        seen: [0, 1, 1, 2],
        owners: true,
        restoredOwner: true,
      });
    },
  ),
  witness(
    "OWN-parent",
    (api: FullAPI) =>
      withOwner(api, () => {
        const source = api.signal(0);
        const log: string[] = [];
        let generation = 0;
        api.effect(() => {
          const id = ++generation;
          log.push(`parent enter ${id}`);
          // Child subscribes first: the current stack order needs ancestor validation here.
          api.effect(() => {
            log.push(`child ${id}:${api.get(source)}`);
            return () => {
              log.push(`child cleanup ${id}`);
            };
          });
          log.push(`parent ${id}:${api.get(source)}`);
          return () => {
            log.push(`parent cleanup ${id}`);
          };
        });
        log.length = 0;
        api.set(source, 1);
        return [...log];
      }),
    (value) => {
      expect(value).toEqual([
        "child cleanup 1",
        "parent cleanup 1",
        "parent enter 2",
        "child 2:1",
        "parent 2:1",
      ]);
    },
  ),
  witness(
    "LIFE-cleanups",
    (api: FullAPI) =>
      withOwner(api, () => {
        let registrations = 0;
        const shared = (): void => {
          registrations++;
        };
        const repeated = api.scope(() => {
          api.defer(shared);
          api.defer(shared);
          return shared;
        });
        api.dispose(repeated);
        api.dispose(repeated);
        const log: string[] = [];
        const parent: ReturnType<FullAPI["scope"]> = api.scope(() => {
          api.defer(() => {
            log.push("older");
          });
          api.scope(() => () => {
            log.push("child enter");
            api.dispose(parent);
            log.push("child exit");
          });
          return () => {
            log.push("parent");
          };
        });
        api.dispose(parent);
        return { registrations, log: [...log], detached: api.ownerOf(parent) === undefined };
      }),
    ({ registrations, log, detached }) => {
      // Reentrant disposal can finish the remaining cleanup before the child returns.
      expect({
        registrations,
        detached,
        calls: log.toSorted(),
        first: log[0],
        olderBeforeParent: log.indexOf("older") < log.indexOf("parent"),
      }).toEqual({
        registrations: 3,
        detached: true,
        calls: ["child enter", "child exit", "older", "parent"],
        first: "child enter",
        olderBeforeParent: true,
      });
    },
  ),
  witness(
    "ERR-constructor",
    (api: FullAPI) =>
      withOwner(api, () => {
        const poke = api.signal(0);
        const source = api.signal(0);
        const childSource = api.signal(0);
        const error = new Error("constructor boundary");
        api.effect(() => {
          if (api.get(poke) === 1) throw error;
        });
        let runs = 0;
        let childRuns = 0;
        let cleanups = 0;
        const outcome = attempt(() =>
          api.effect(() => {
            runs++;
            api.get(source);
            api.effect(() => {
              api.get(childSource);
              childRuns++;
            });
            api.set(poke, 1);
            return () => {
              cleanups++;
            };
          }),
        );
        api.set(source, 1);
        api.set(childSource, 1);
        return { payload: outcome.threw && outcome.error === error, runs, childRuns, cleanups };
      }),
    (value) => {
      expect(value).toEqual({ payload: true, runs: 1, childRuns: 1, cleanups: 1 });
    },
  ),
  witness(
    "SCHED-renew",
    (api: FullAPI) =>
      withOwner(api, () => {
        const input = api.signal(0);
        const parity = api.computed(() => api.get(input) % 2);
        const force = api.signal(0);
        const jobs: (() => void)[] = [];
        const seen: number[] = [];
        api.scheduledEffect(
          () => {
            seen.push(api.get(parity));
            api.get(force);
          },
          (job) => jobs.push(job),
        );
        const commits: number[][] = [];
        const commit = (): void => {
          const pending = jobs.length;
          jobs.shift()?.();
          commits.push([pending, seen.length]);
        };
        for (const next of [1, 3]) {
          api.set(input, next);
          api.set(input, next + 1);
          if (next === 3) api.trigger(force);
          commit();
        }
        api.set(input, 5);
        commit();
        return { commits, seen };
      }),
    (result) => {
      expect(result).toEqual({
        commits: [
          [1, 1],
          [1, 2],
          [1, 3],
        ],
        seen: [0, 0, 1],
      });
    },
  ),
  witness(
    "SCHED-pending",
    (api: FullAPI) =>
      withOwner(api, () => {
        const source = api.signal(0);
        const childSource = api.signal(0);
        const jobs: (() => void)[] = [];
        const live: number[] = [];
        const children: number[][] = [];
        const cleanups: number[] = [];
        const handle = api.scheduledEffect(
          () => {
            const value = api.get(source);
            live.push(value);
            api.effect(() => {
              children.push([value, api.get(childSource)]);
            });
            return () => {
              cleanups.push(value);
            };
          },
          (job) => {
            jobs.push(job);
          },
        );
        const snapshot = () => ({
          live: [...live],
          children: children.map((pair) => copy(pair)),
          cleanups: [...cleanups],
          pending: jobs.length,
        });
        api.set(source, 1);
        api.set(childSource, 1);
        const pending = snapshot();
        api.set(source, 0);
        jobs.shift()?.();
        const restored = snapshot();
        api.set(source, 2);
        jobs.shift()?.();
        api.set(childSource, 2);
        const committed = snapshot();
        api.set(source, 3);
        api.dispose(handle);
        jobs.shift()?.();
        return { pending, restored, committed, disposed: snapshot() };
      }),
    (value) => {
      expect(value).toEqual({
        pending: {
          live: [0],
          children: [
            [0, 0],
            [0, 1],
          ],
          cleanups: [],
          pending: 1,
        },
        restored: {
          live: [0],
          children: [
            [0, 0],
            [0, 1],
          ],
          cleanups: [],
          pending: 0,
        },
        committed: {
          live: [0, 2],
          children: [
            [0, 0],
            [0, 1],
            [2, 1],
            [2, 2],
          ],
          cleanups: [0],
          pending: 0,
        },
        disposed: {
          live: [0, 2],
          children: [
            [0, 0],
            [0, 1],
            [2, 1],
            [2, 2],
          ],
          cleanups: [0, 2],
          pending: 0,
        },
      });
    },
  ),
  witness(
    "CTX-lifetime",
    (api: FullAPI) =>
      withOwner(api, () => {
        const key = api.context<string | undefined>();
        api.provide(key, "root");
        const clock = api.signal(0);
        const reads: (string | undefined)[] = [];
        const cleanups: (string | undefined)[] = [];
        const handle = api.effect(() => {
          const value = api.get(clock);
          api.provide(key, `run ${value}`);
          api.scope(() => {
            reads.push(api.inject(key));
            return () => {
              cleanups.push(api.inject(key));
            };
          });
        });
        api.set(clock, 1);
        const inherited = api.within(handle, () => api.inject(key));
        api.within(handle, () => {
          api.provide(key, "replacement");
        });
        const replaced = api.within(handle, () => api.inject(key));
        let shadowed = false;
        api.scope(() => {
          // oxlint-disable-next-line unicorn/no-useless-undefined
          api.provide(key, undefined);
          shadowed = api.inject(key) === undefined;
        });
        api.dispose(handle);
        let calledDead = false;
        api.within(handle, () => {
          calledDead = true;
        });
        return {
          reads: [...reads],
          cleanups: [...cleanups],
          inherited,
          replaced,
          shadowed,
          calledDead,
          outer: api.inject(key),
        };
      }),
    (value) => {
      expect(value).toEqual({
        reads: ["run 0", "run 1"],
        cleanups: ["run 0", "root"],
        inherited: "run 1",
        replaced: "replacement",
        shadowed: true,
        calledDead: false,
        outer: "root",
      });
    },
  ),
];
