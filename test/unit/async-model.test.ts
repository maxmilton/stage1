// task, IDLE, abortable, and reloadable against a model of their documented rules: seeded random
// programs over two chained tasks (the second follows the first one's value). After each step the
// records, the runs of each fn, what each subscriber saw, and which signals are aborted must be the
// model's. The model is written from the headers, not from the code: a difference is a defect, or a
// rule that changed, and the headers with it. Not modelled: a batch over both tasks' inputs, and
// two loads that settle in one turn. Run in both modes: `bun test` and `NODE_ENV=production bun
// test`.
//
// A failure names its seed and step; `MODEL_SEED=<seed> bun test <this file>` runs that one alone,
// and `MODEL_PROGRAMS=<n>` more of them (30000 before a release that changes these modules).

// Seeded random numbers, and a model in plain fields; settles are delivered one step at a time:
// oxlint-disable no-await-in-loop node/no-process-env no-bitwise unicorn/prefer-math-trunc
// oxlint-disable typescript/parameter-properties typescript/no-unnecessary-condition
// oxlint-disable unicorn/no-useless-undefined unicorn/prefer-code-point oxclippy/excessive-nesting

import { expect, spyOn, test } from "bun:test";
import { abortable } from "../../src/composables/abortable.ts";
import { type Reloadable, reloadable } from "../../src/composables/reloadable.ts";
import {
  type Idle,
  IDLE,
  type Task,
  task,
  type TaskState,
  TaskStatus,
} from "../../src/composables/task.ts";
import {
  batch,
  type Computed,
  computed,
  dispose,
  effect,
  get,
  scope,
  set,
  signal,
} from "../../src/signal.ts";
import { noop } from "../fixtures/async.ts";

type Value = string | undefined;
type Out = string | Idle;

/** A program's random numbers: `r(n)` is in 0..n-1. */
const random = (seed: number): ((n: number) => number) => {
  let s = Math.imul(seed, 2_654_435_761) >>> 0;
  return (n) => {
    s = (s + 1_831_565_813) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
};

const KINDS = ["plain", "promise", "promise", "promise", "idle", "idle later", "throw"] as const;

/** What a task's `fn` does for one input. */
interface Row {
  readonly kind: (typeof KINDS)[number];
  readonly viaAbortable: boolean;
  readonly value: string;
}

/** A load as the program sees it. */
interface Load {
  readonly id: string;
  readonly row: Row;
  signal: AbortSignal | undefined;
  settle: ((good: boolean) => void) | undefined;
}

/** A run as the model sees it: `open` while its load can still land. */
interface Run {
  readonly id: string;
  readonly row: Row;
  open: boolean;
  aborted: boolean;
}

const show = (status: TaskStatus, value: unknown, error: unknown): string =>
  `${status}:${String(value)}${status === TaskStatus.Error ? `!${String(error)}` : ""}`;

const shown = (s: TaskState<string, Value>): string =>
  show(s.status, s.value, s.status === TaskStatus.Error ? s.error : undefined);

/** What a task's row is for what it read: the first task's value (the second task), and its input. */
const rowOf = (rows: readonly Row[], value: Value, input: number): Row => {
  let at = input;
  for (const c of value ?? "") at += c.charCodeAt(0);
  return rows[at % rows.length];
};

/** The rules, for one of the two tasks. */
class Model {
  public status = TaskStatus.Pending;
  public value: Value;
  public error: unknown = undefined;
  public input = 0;
  public readonly runs: Run[] = [];
  public readonly records: string[] = [];
  public readonly values: string[] = [];
  public constructor(
    private readonly at: number,
    private readonly rows: readonly Row[],
    private readonly fallback: Value,
    /** What it follows, and what follows it. */
    private readonly first: Model | undefined,
    public next?: Model,
  ) {
    this.value = fallback;
  }

  /** The run ends: a load that has not landed is aborted, and so is one that threw. */
  public stop(): void {
    const run = this.runs.at(-1);
    if (run === undefined) return;
    if (run.row.viaAbortable && (run.open || run.row.kind === "throw")) run.aborted = true;
    run.open = false;
  }

  /** `fn` runs. `quiet`: before there are subscribers. */
  public run(quiet = false): void {
    this.stop();
    const row = rowOf(this.rows, this.first?.value, this.input);
    const id = `${this.at}.${this.runs.length + 1}`;
    const open = row.kind === "promise" || row.kind === "idle later";
    this.runs.push({ id, row, open, aborted: false });
    if (row.kind === "plain") this.put(TaskStatus.Ready, row.value, undefined, quiet);
    else if (row.kind === "idle") this.put(TaskStatus.Idle, this.fallback, undefined, quiet);
    else if (row.kind === "throw") this.put(TaskStatus.Error, this.value, `threw ${id}`, quiet);
    // Already pending: no write
    else if (this.status !== TaskStatus.Pending) this.put(TaskStatus.Pending, this.value);
  }

  public put(status: TaskStatus, value: Value, error?: unknown, quiet = false): void {
    const changed = value !== this.value;
    this.status = status;
    this.value = value;
    this.error = error;
    if (quiet) return;
    this.log();
    if (changed) this.next?.run();
  }

  /** What its subscribers see: one of the records, and one of the values. */
  public log(): void {
    this.records.push(show(this.status, this.value, this.error));
    if (this.values.at(-1) !== String(this.value)) this.values.push(String(this.value));
  }

  /** The load `id` settled. */
  public land(id: string, good: boolean): void {
    const run = this.runs.at(-1);
    if (run?.id !== id || !run.open) return;
    run.open = false;
    if (!good) this.put(TaskStatus.Error, this.value, `rejected ${id}`);
    else if (run.row.kind === "promise") this.put(TaskStatus.Ready, `loaded ${id}`);
    else this.put(TaskStatus.Idle, this.fallback);
  }
}

/** Runs the program `seed`: where it first differed from the model, if it did. */
const program = async (seed: number): Promise<string | undefined> => {
  const r = random(seed);
  const rows = [4, 5].map((n) =>
    Array.from({ length: n }, (): Row => ({
      kind: KINDS[r(KINDS.length)],
      viaAbortable: r(2) === 0,
      value: `plain ${r(2)}`,
    })),
  );
  const fallbacks = [r(2) === 0 ? undefined : "none", r(2) === 0 ? undefined : "nothing"];
  const inputs = [signal(0), signal(0)];
  const loads: Load[][] = [[], []];
  const seen = [0, 1].map(() => ({ records: [] as string[], values: [] as string[] }));
  const tasks: Task<string, Value>[] = [];
  const values: Computed<Value>[] = [];
  const fns: Reloadable<Out | PromiseLike<Out>>[] = [];

  const makeFn = (at: number): Reloadable<Out | PromiseLike<Out>> =>
    reloadable(() => {
      const input = get(inputs[at]);
      const row = rowOf(rows[at], at === 1 ? get(values[0]) : undefined, input);
      const id = `${at}.${loads[at].length + 1}`;
      const load: Load = { id, row, signal: undefined, settle: undefined };
      loads[at].push(load);
      const start = (abort?: AbortSignal): Out | Promise<Out> => {
        load.signal = abort;
        if (row.kind === "plain") return row.value;
        if (row.kind === "idle") return IDLE;
        // oxlint-disable-next-line no-throw-literal typescript/only-throw-error -- a reason to show
        if (row.kind === "throw") throw `threw ${id}`;
        const { promise, resolve, reject } = Promise.withResolvers<Out>();
        load.settle = (good) => {
          if (good) resolve(row.kind === "promise" ? `loaded ${id}` : IDLE);
          else reject(`rejected ${id}`);
        };
        return promise;
      };
      return row.viaAbortable ? abortable<string>(start) : start();
    });

  const sc = scope(() => {
    for (const at of [0, 1]) {
      const fn = makeFn(at);
      fns.push(fn);
      const t: Task<string, Value> = task(fn, fallbacks[at]);
      tasks.push(t);
      values.push(computed(() => get(t).value));
    }
    for (const at of [0, 1]) {
      effect(() => {
        seen[at].records.push(shown(get(tasks[at])));
      });
      effect(() => {
        seen[at].values.push(String(get(values[at])));
      });
    }
  });

  const first = new Model(0, rows[0], fallbacks[0], undefined);
  const models = [first, new Model(1, rows[1], fallbacks[1], first)];
  for (const m of models) m.run(true);
  for (const m of models) m.log();
  [, first.next] = models;
  let alive = true;
  const end = (): void => {
    dispose(sc);
    for (const m of models) m.stop();
    alive = false;
  };

  const differs = (): string | undefined => {
    const is = tasks.map((t, at) => [
      shown(t.v),
      ...seen[at].records,
      "values",
      ...seen[at].values,
      "loads",
      ...loads[at].map(({ id, signal: s }) => `${id} ${s?.aborted ?? false}`),
    ]);
    const should = models.map((m) => [
      show(m.status, m.value, m.error),
      ...m.records,
      "values",
      ...m.values,
      "loads",
      ...m.runs.map(({ id, aborted }) => `${id} ${aborted}`),
    ]);
    const [a, b] = [JSON.stringify(is), JSON.stringify(should)];
    return a === b ? undefined : `\n  is    ${a}\n  model ${b}`;
  };

  /** Writes inputs and reloads (more than one: in a batch), or sets the task (`local`). */
  const write = (at: number, count: number, local: string | undefined): void => {
    const m = models[at];
    const mayBeLocal = local !== undefined && alive && r(5) === 0;
    if (mayBeLocal) {
      set(tasks[at], { status: TaskStatus.Ready, value: local });
      m.put(TaskStatus.Ready, local);
      return;
    }
    let { input } = m;
    let reloaded = false;
    const act = (): void => {
      for (let i = 0; i < count; i++) {
        if (r(2) === 0) {
          input = r(rows[at].length);
          set(inputs[at], input);
        } else {
          reloaded = true;
          fns[at].reload();
        }
      }
    };
    if (count === 1) act();
    else batch(act);
    const runs = reloaded || input !== m.input;
    m.input = input;
    if (alive && runs) m.run();
  };

  let found = differs();
  for (let step = 0; step < 14; step++) {
    if (found !== undefined) return `seed ${seed}, before step ${step}:${found}`;
    const at = r(2);
    const what = r(12);
    const pending = loads[at].filter((load) => load.settle !== undefined);
    if (what < 4) write(at, 1, `local ${step}`);
    else if (what < 6) write(at, 2 + r(2), undefined);
    else if (what < 11) {
      // Mostly the newest
      const load = r(3) === 0 ? pending[0] : pending.at(-1);
      if (load?.settle) {
        const good = r(4) !== 0;
        load.settle(good);
        load.settle = undefined;
        // It has settled, and has not landed
        if (r(3) === 0) write(at, 1, undefined);
        models[at].land(load.id, good);
        for (let i = 0; i < 10; i++) await Promise.resolve();
      }
    } else if (alive && step > 5) end();
    found = differs();
  }
  if (alive) end();
  found ??= differs();
  return found && `seed ${seed}, at its end:${found}`;
};

test.serial(
  "random programs do what the model of the documented rules does",
  async () => {
    expect.assertions(1);
    // The development checks warn of some of these programs, rightly
    using _ = spyOn(console, "warn").mockImplementation(noop);
    const only = process.env["MODEL_SEED"];
    const from = only === undefined ? 1 : Number(only);
    const count = only === undefined ? Number(process.env["MODEL_PROGRAMS"] ?? 1000) : 1;
    let found: string | undefined;
    for (let seed = from; seed < from + count && found === undefined; seed++) {
      found = await program(seed);
    }
    expect(found).toBeUndefined();
  },
  600_000,
);
