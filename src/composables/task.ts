// A task runs a load in an effect and publishes each state as one record. Readers always
// see the status, value, and error from the same write. See README "Async data" for recipes.
//
//   const user = task(() => {
//     const key = get(id);
//     return key === undefined ? IDLE : abortable((abort) => fetchUser(key, abort));
//   });
//   effect(() => {
//     const u = get(user);
//     if (u.status === TaskStatus.Error) showError(u.error);
//     else show(u.value?.name ?? "…", u.status === TaskStatus.Pending);
//   });
//
// Outcomes
// - Plain values and synchronous throws land immediately. A thenable puts the task in
//   Pending unless already pending. Its outcome lands in a promise job only if the run
//   is still current. A throw or rejection sets Error. Disposing the owner while pending
//   drops the eventual outcome and leaves the record unchanged.
// - Pending and Error keep the current value, even across keys. The initial value is the
//   fallback (undefined by default). Returning IDLE, directly or through a promise, resets
//   the value to that fallback and clears any error. A plain undefined is a ready value.
// - Each landing writes a fresh record. Use a computed to subscribe to just the value,
//   e.g. `sub(computed(() => get(items).value), rows)` with a shared empty array as fallback.
//   Replace objects when their contents change so the computed can detect the change.
// - A subscriber error during asynchronous delivery rejects the promise returned by
//   `then` and can surface as an unhandled rejection. Synchronous delivery errors propagate
//   through the enclosing delivery boundary. Neither becomes the load's error.
//
// Tracking and delivery
// - Synchronous reads in `fn` are tracked. Read inputs before the first await. To exclude
//   a loader's own reads, capture the key first, then call `untracked(() => load(key))`.
//   A throw before any tracked read leaves no dependency to start another run.
//   A lazy thenable can start its work later in a promise job, outside tracking.
// - Read the task in a separate effect. A tracked read in its creator can recreate it on
//   every landing. Inside `fn`, calling `get` on the task itself can restart the load
//   on every landing. Use `.v` for an untracked read once `task` has returned.
// - Writing an input during the run does not itself restart the load. A later candidate
//   check still uses the values the run observed. Use `reloadable` for explicit refreshes.
//   Repeated refreshes can supersede every load before it lands.
// - A task holds current state. A subscriber that changes an input can start the next load
//   before another subscriber sees the previous landing. Registration order provides no
//   guarantee. Use `abortable` with handlers to process individual current outcomes.
//   Separate promise jobs deliver separately. A scheduled reader can still miss a
//   pending state that ends before its callback.
//
// A reader can see a new key beside the old record. Give each key its own scope or
// compare the retained value's key with the current one. For a dependent load, track
// just the matching key so status changes alone won't reload it.
//
//   const userId = computed(() => {
//     const key = get(id);
//     return key !== undefined && get(user).value?.id === key ? key : undefined;
//   });
//   const posts = task(() => {
//     const key = get(userId);
//     return key === undefined ? IDLE : fetchPosts(key);
//   });
//
// Lifetime and cancellation
// - Dispose the owner, never the returned signal. A task created without an owner has no
//   disposal handle. A subscription retains tasks across calls. For a list row, create a
//   scope in `create`, write a signal in `update` for inputs that change, and dispose the
//   scope in `drop`. A scheduled effect keeps its current task until its live rerun.
// - Capture context and register cleanup before the first await. For a live feed, subscribe
//   before requesting the snapshot so updates cannot slip through while you wait.
// - Before the first await in `fn`, `owner()` returns the task's effect. Later runs reuse it.
//   Capture a child scope for `within` if late work must belong to this run alone.
//   If `fn` disposes its own owner, a synchronous result or throw still lands.
// - Cleanup prevents a superseded promise from publishing its outcome. The underlying
//   work can continue. Pass an AbortSignal to operations that support cancellation and
//   check it before performing side effects after an await. Start saves explicitly.
// - Close resources even if their load never lands. Register cleanup before awaiting and
//   close late arrivals if the run already ended. A retained value may refer to a resource
//   the previous run closed.
// - Direct writes to the task do not cancel the load. A later landing can overwrite local edits.
//   Guard progress writes against stale runs and keep optimistic edits in a separate signal.
//
// Repository examples include examples/inbox (optimistic sends, abort, and refresh),
// examples/hacker-news (dependent tasks), and examples/inventory (debounced lookup).
//
// Implementation
// - Each run has its own landing slots. A key can recur and a record can be restored by
//   user code, so neither identifies the current run. Cleanup detaches the slots even on
//   disposal. A never-settling shared promise still accumulates inert reactions.
// - Keeping `reloadable` separate avoids allocating a refresh signal for every task.
// - Keep synchronous outcomes synchronous. Deferring IDLE could leave the last user's
//   data visible if a gate closes and reopens in one turn. A separate object identifies
//   IDLE because undefined is a valid result and a unique symbol's type can widen.
// - Development checks below diagnose feedback between landings, repeated supersession,
//   overwritten local edits, and stale input reads. They cannot trace writes across jobs.
//   See test/unit/task.test.ts, test/unit/async-*.test.ts, and test/e2e/retention.spec.ts.

// oxlint-disable node/no-process-env no-negated-condition no-use-before-define

import { report, taskRunners } from "../dev.ts";
import {
  effect,
  owner,
  type ReadonlySignal,
  set,
  type Signal,
  signal,
  untracked,
} from "../signal.ts";
import { loadPromise } from "./_internal.ts";

/** The status of a task. Pending is zero. */
export const enum TaskStatus {
  Pending = 0, // must be zero for conditional checks of a load in flight
  Ready = 1,
  Idle = 2,
  Error = 3,
}

/**
 * Each state is one immutable record. Pending and Error retain the previous value.
 * The initial and idle value is the fallback (undefined by default).
 */
export type TaskState<T = unknown, Fallback = undefined> =
  | { readonly status: TaskStatus.Pending; readonly value: T | Fallback }
  | { readonly status: TaskStatus.Ready; readonly value: T }
  | { readonly status: TaskStatus.Idle; readonly value: T | Fallback }
  | { readonly status: TaskStatus.Error; readonly value: T | Fallback; readonly error: unknown };

/** A read-only view of a task. Omit the type arguments to observe just status and errors. */
export type ReadonlyTask<T = unknown, Fallback = undefined> = ReadonlySignal<
  TaskState<T, Fallback>
>;

/** The writable signal returned by `task`. A local write leaves the load in flight. */
export type Task<T, Fallback = undefined> = Signal<TaskState<T, Fallback>>;

// A property no other type has: a value type that happens to match would be taken for Idle
declare const idle: unique symbol;

/** The type of `IDLE`. */
export interface Idle {
  readonly [idle]: true;
}

/**
 * Return or resolve to `IDLE` when there is nothing to load. This restores the fallback
 * and clears any error until the next run.
 */
// Compared by identity; an object (a symbol's type widens where a function is passed on)
export const IDLE: Idle = {} as Idle;

/** Every task's state until its first write, if it has no fallback (shared: no allocation). */
const START: TaskState<never> = { status: TaskStatus.Pending, value: undefined };

/**
 * Runs `fn` in an effect under the current owner. Plain values and synchronous failures
 * update the returned signal immediately. A thenable updates it only while that run is
 * current. A throw from `fn` or a rejection becomes a `TaskStatus.Error` record.
 */
export const task: {
  <T>(fn: () => T | Idle | PromiseLike<T | Idle>): Task<T>;
  <T, Fallback>(fn: () => T | Idle | PromiseLike<T | Idle>, fallback: Fallback): Task<T, Fallback>;
} = <T, Fallback>(
  fn: () => T | Idle | PromiseLike<T | Idle>,
  fallback?: Fallback,
): Task<T, Fallback> => {
  const state = signal(
    (fallback === undefined ? START : { status: TaskStatus.Pending, value: fallback }) as TaskState<
      T,
      Fallback
    >,
  );
  let checks: Checks;
  if (process.env.NODE_ENV !== "production") checks = checkCreate();
  effect(() =>
    process.env.NODE_ENV !== "production"
      ? runTask(fn, state, fallback, checks)
      : runTask(fn, state, fallback),
  );
  return state;
};

// One call context per effect run: the reactions share only the landing slots that cleanup clears.
// No reaction or cleanup captures `fn` itself.
/* oxlint-disable typescript/non-nullable-type-assertion-style -- a live dev run has its checks */
const runTask = <T, Fallback>(
  fn: () => T | Idle | PromiseLike<T | Idle>,
  state: Task<T, Fallback> | undefined,
  fallback: Fallback | undefined,
  checks?: Checks,
): (() => void) | undefined => {
  if (process.env.NODE_ENV !== "production") {
    checkRun(checks as Checks);
    taskRunners.add(owner() as object);
  }
  // A synchronous outcome reaches these handlers before cleanup can be registered.
  const ok = (value: T | Idle): void => {
    if (state) {
      const next = {
        status: value === IDLE ? TaskStatus.Idle : TaskStatus.Ready,
        value: value === IDLE ? fallback : value,
      } as TaskState<T, Fallback>;
      if (process.env.NODE_ENV !== "production") land(checks as Checks, state, next);
      else set(state, next);
    }
  };
  const err = (error: unknown): void => {
    if (state) {
      // Written out twice, not held in a const: Bun would keep that const (it reads `state`)
      if (process.env.NODE_ENV !== "production") {
        checkError(error);
        land(checks as Checks, state, { status: TaskStatus.Error, value: state.v.value, error });
      } else set(state, { status: TaskStatus.Error, value: state.v.value, error });
    }
  };
  try {
    const result = fn();
    if (process.env.NODE_ENV !== "production") checkSelfWrite(checks as Checks);
    const promise = loadPromise<T | Idle>(result);
    if (promise) {
      // Read after fn to keep any value it wrote. A tracked read would restart the task on
      // landing. Pending is zero, so replacing an in-flight load skips a redundant write.
      // oxlint-disable-next-line typescript/no-non-null-assertion -- this run is still active
      if (state!.v.status) set(state!, { status: TaskStatus.Pending, value: state!.v.value });
      if (process.env.NODE_ENV !== "production") (checks as Checks).loading = true;
      // Attach directly to preserve reaction order. The intrinsic bypasses a patched
      // `then`. Pairing the handlers keeps subscriber errors out of the load's error state.
      // oxlint-disable-next-line promise/spec-only -- use the intrinsic reaction method
      void Promise.prototype.then.call(promise, ok, err);
      return () => {
        // oxlint-disable-next-line no-multi-assign no-param-reassign -- detach both retained slots
        state = fallback = undefined;
        // oxlint-disable-next-line no-param-reassign -- dev check state is a retained slot too
        if (process.env.NODE_ENV !== "production") checks = undefined;
      };
    }
    ok(result as T | Idle);
  } catch (error) {
    err(error);
  }
  // Synchronous runs need no cleanup.
  return undefined;
};
/* oxlint-enable typescript/non-nullable-type-assertion-style */

// ── Dev Builds ───────────────────────────────────────────────────────────────

// This module's own dev state; `report` is shared (../dev.ts).

/**
 * `chain` counts consecutive task creations during landings. `by` links a run to the
 * task whose landing started it. The warning flags suppress repeated reports per task.
 */
interface Checks {
  chain: number;
  by: Checks | undefined;
  loading: boolean;
  superseded: number;
  warned: boolean;
  lost: boolean;
  selfWrite: boolean;
  starved: boolean;
}

/** Dev builds only: the task whose landing is being delivered, if any. */
let landing: Checks | undefined;

/** Dev builds only: a new task's check state; warns at the 10th task in a chain of landings. */
const checkCreate = (): Checks => {
  const by = landing;
  const checks: Checks = {
    chain: by === undefined ? 0 : by.chain + 1,
    by: undefined,
    loading: false,
    superseded: 0,
    warned: false,
    lost: false,
    selfWrite: false,
    starved: false,
  };
  if (by?.chain === 9) {
    // Once per landing task: the tasks it makes after this one count on from 11
    by.chain = 10;
    report(
      "warn",
      "10 tasks in a row, each made inside the landing of the one before; an effect that makes a task reads it (read it in an effect of its own)",
    );
  }
  return checks;
};

/**
 * Warn once per task for each sign of feedback. Follow up to ten links to detect a run
 * caused by its own landing. Also flag 100 consecutive runs that supersede a pending load.
 */
const checkRun = (checks: Checks): void => {
  checks.superseded = checks.loading ? checks.superseded + 1 : 0;
  checks.loading = false;
  if (checks.superseded === 100 && !checks.starved) {
    checks.starved = true;
    report(
      "warn",
      "100 runs of a task in a row, each before the last one's load landed; none lands until they stop (pause in fn, or wait for the landing)",
    );
  }
  let at = landing;
  for (let hop = 0; at !== undefined && at !== checks && hop < 10; hop++) at = at.by;
  checks.by = landing;
  if (at === checks && !checks.warned) {
    checks.warned = true;
    report(
      "warn",
      "task run inside its own landing, or one it led to; its fn reads the task with get (use .v), or a subscriber writes what fn reads",
    );
  }
};

/**
 * Warn once if a source's last direct observation differs from its stored value. This
 * suggests a self-write, though a trigger or nested write can also cause a mismatch.
 * Stop at the cursor. The remaining links belong to the previous run.
 */
// The core's field names:
// oxlint-disable id-length
const checkSelfWrite = (checks: Checks): void => {
  interface Link {
    readonly S: { readonly v: unknown };
    readonly v: unknown;
    readonly d: Link | undefined;
  }
  // The core's node: `d` its links, `v` its cursor; each link's `S` is its source
  const runner = owner() as unknown as {
    readonly d: Link | undefined;
    readonly v: Link | undefined;
  };
  const stale = new Set<Link["S"]>();
  let l = runner.v === undefined ? undefined : runner.d;
  while (l !== undefined) {
    if (Object.is(l.v, l.S.v)) stale.delete(l.S);
    else stale.add(l.S);
    l = l === runner.v ? undefined : l.d;
  }
  if (stale.size > 0 && !checks.selfWrite) {
    checks.selfWrite = true;
    report(
      "warn",
      "a task's fn wrote a signal it had read; that write does not run it again (write to it in a sub callback for that signal)",
    );
  }
};
// oxlint-enable id-length

/**
 * Track the landing during synchronous delivery. A load leaves a pending record, so
 * any other status before it lands indicates a local write.
 */
const land = <T, Fallback>(
  checks: Checks,
  state: Task<T, Fallback>,
  next: TaskState<T, Fallback>,
): void => {
  if (
    next.status !== TaskStatus.Error
    && state.v.status !== TaskStatus.Pending
    && checks.loading
    && !checks.lost
  ) {
    checks.lost = true;
    report(
      "warn",
      "a task's load landed over a local set; keep a local value in a signal of its own (progress: set a pending record)",
    );
  }
  checks.loading = false;
  // A subscriber may make, or run, a task whose plain value lands inside this landing
  const prev = landing;
  landing = checks;
  try {
    set(state, next);
  } finally {
    landing = prev;
  }
};

/** Logs a development check's error without invoking a load error's message getter. */
const checkError = (error: unknown): void => {
  // A proxy can read signals or throw even during inspection.
  let message: unknown;
  try {
    message = untracked((): unknown =>
      error instanceof Error ? Object.getOwnPropertyDescriptor(error, "message")?.value : undefined,
    );
  } catch {
    return;
  }
  if (typeof message === "string" && message.startsWith("stage1: ")) {
    report("error", "a development check's error became a task's error state", error);
  }
};
