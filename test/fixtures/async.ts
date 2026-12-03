// Shared by the async tests (test/unit: task, abortable, reloadable, async-*, and examples) and
// their subprocess script (./landing-error.ts): loads settled by hand, scopes that end with a block,
// what catches a subscriber's throw, a value whose display throws, and the subprocess run. A module of
// its own, not a test file: importing a test file would run its tests again in the importer.
//
// Short names, as in the tests that use these (id-length is off for test files), and two-argument
// then() calls, which settle or forward both outcomes:
// oxlint-disable id-length promise/prefer-catch

import { type TaskState, TaskStatus } from "../../src/composables/task.ts";
import { dispose, type Scope, scope } from "../../src/signal.ts";

export const noop = (): void => {};

/** Returns once every callback chained on `p` so far has run (a promise runs them in order). */
export const after = async (p: PromiseLike<unknown>): Promise<void> => {
  await p.then(noop, noop);
};

/** Returns once the promise callbacks queued until now, and those they queue, have run. */
export const turn = async (): Promise<void> => {
  // A macrotask, not a sleep
  const { promise, resolve } = Promise.withResolvers<unknown>();
  setImmediate(resolve);
  await promise;
};

export interface Call<A, T> {
  readonly arg: A;
  /** The AbortSignal passed with the call, if any. */
  readonly signal: AbortSignal | undefined;
  /** Resolves the call; returns once the callbacks chained on it so far have run. */
  readonly resolve: (value: T) => Promise<void>;
  /** Rejects the call; returns once the callbacks chained on it so far have run. */
  readonly reject: (error: unknown) => Promise<void>;
}

/**
 * A loader whose calls are settled by hand. With `honour` (the default), an abort rejects the call
 * with the signal's reason, as fetch does.
 */
export const loader = <A, T>(
  honour = true,
): { calls: Call<A, T>[]; load: (arg: A, abort?: AbortSignal) => Promise<T> } => {
  const calls: Call<A, T>[] = [];
  return {
    calls,
    load: (arg, abort) => {
      const { promise, resolve, reject } = Promise.withResolvers<T>();
      if (honour) {
        abort?.addEventListener("abort", () => {
          reject(abort.reason);
        });
      }
      calls.push({
        arg,
        signal: abort,
        resolve: async (value) => {
          resolve(value);
          await after(promise);
        },
        reject: async (error) => {
          reject(error);
          await after(promise);
        },
      });
      return promise;
    },
  };
};

/**
 * A promise whose `then` catches the promise it returns: a subscriber's throw while an outcome
 * lands rejects that promise, which would fail the test as an unhandled rejection.
 */
export class Caught<T> extends Promise<T> {
  /** What the promise the last `then` returned rejected with (undefined: it fulfilled). */
  public rejected: Promise<unknown> | undefined;

  // Promise.resolve passes it through, so the code under test calls this then(); and then() returns
  // plain promises, so catching one does not recurse
  static {
    Reflect.defineProperty(this.prototype, "constructor", { value: Promise });
  }

  // oxlint-disable-next-line unicorn/no-thenable -- catches what the code under test's then() returns
  public override then<A = T, B = never>(
    ok?: ((value: T) => A | PromiseLike<A>) | null,
    err?: ((error: unknown) => B | PromiseLike<B>) | null,
  ): Promise<A | B> {
    // oxlint-disable-next-line promise/prefer-await-to-then -- the then() under test
    const p = super.then(ok, err);
    // oxlint-disable-next-line promise/prefer-await-to-then, promise/prefer-await-to-callbacks -- catches it without awaiting it
    this.rejected = p.then(noop, (error: unknown) => error);
    return p;
  }
}

/**
 * Runs `fn`, and catches the promise that each `then` called in it returns: a subscriber's throw
 * while an outcome lands rejects that promise, which would fail the test as an unhandled rejection.
 * Returns what `fn` returned, and what those promises were rejected with.
 */
// oxlint-disable promise/spec-only unicorn/no-thenable func-name-matching
// oxlint-disable typescript/no-floating-promises
export const catching = <T>(fn: () => T): { r: T; errors: unknown[] } => {
  const errors: unknown[] = [];
  const proto = Promise.prototype;
  // oxlint-disable-next-line typescript/unbound-method -- called on each promise
  const { then } = proto;
  const push = (error: unknown): void => {
    errors.push(error);
  };
  proto.then = function caught(this: Promise<unknown>, ...args: never[]): never {
    const p: unknown = Reflect.apply(then, this, args);
    Reflect.apply(then, p, [undefined, push]);
    return p as never;
  };
  try {
    return { r: fn(), errors };
  } finally {
    proto.then = then;
  }
};
// oxlint-enable promise/spec-only unicorn/no-thenable func-name-matching
// oxlint-enable typescript/no-floating-promises

/** A user (`name`) or a hit (`title`) whose display throws. */
export const poison = {
  id: 1,
  get name(): string {
    throw new Error("reader");
  },
  get title(): string {
    throw new Error("reader");
  },
};

/**
 * What a process reports when displaying or publishing `example`'s outcome throws
 * (./landing-error.ts): stdout, stderr, and the signal that killed it, if any.
 */
export const report = async (example: string): Promise<string> => {
  const proc = Bun.spawn(
    [process.execPath, "--preload", "./test/setup.ts", "test/fixtures/landing-error.ts", example],
    // A bound: a run that never ends (a reload loop) is killed, and the test says so
    { stderr: "pipe", timeout: 5000 },
  );
  const [out, err] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return `${out}${err}${proc.signalCode ?? ""}`;
};

/** A promise that never settles. */
export const never = (): Promise<never> => Promise.withResolvers<never>().promise;

/** What `fn` makes, in a scope that ends with the block (`using`), or at `end`. */
export const own = <T>(fn: () => T): Disposable & { r: T; sc: Scope; end: () => void } => {
  let r!: T;
  const sc = scope(() => {
    r = fn();
  });
  const end = (): void => {
    dispose(sc);
  };
  return { r, sc, end, [Symbol.dispose]: end };
};

const NAMES = {
  [TaskStatus.Pending]: "pending",
  [TaskStatus.Ready]: "ready",
  [TaskStatus.Idle]: "idle",
  [TaskStatus.Error]: "error",
};

/** A state as "status:value", and "!error" after a failure. */
export const shown = (t: { readonly v: TaskState<unknown, unknown> }): string => {
  const { v } = t;
  return `${NAMES[v.status]}:${String(v.value)}${v.status === TaskStatus.Error ? `!${String(v.error)}` : ""}`;
};
