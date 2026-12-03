// task: an async load held in a signal, for loads that follow other signals.
//
// Prefer the README "Async data" recipes: written out, they give the most control and clarity.
//
//   const user = task(() => fetchUser(get(id))); // reloads when id changes
//   effect(() => {
//     const u = get(user);
//     if (u.status === TaskStatus.Error) show(`error: ${String(u.error)}`);
//     else show(u.value?.name ?? "…", u.status === TaskStatus.Pending);
//   });
//
// What it does for you: the latest run wins (the promise of a superseded or disposed run never
// lands, and neither does its rejection); a plain value lands at once, with no pending state
// (`IDLE`: nothing to load); a thenable settles as a promise does, once and in a job, so never
// inside a teardown; a throw from `fn`, or a rejection of what it returned, becomes the error
// state, never an unhandled rejection; the value is kept while pending and after an error; each
// state is one record, so no reader sees one state's status with another's value; `fn` may be
// async.
//
// Examples: examples/profile.ts (a keyed load with abort and refresh), todos.ts (a list with an
// optimistic add), posts.ts (one task waiting for another), validate.ts (a debounced check).
//
// Rules:
// - Inputs: what `fn` reads before it returns its promise (before its first `await`) is tracked;
//   nothing after an `await` is, and nothing owns what it creates there (a cleanup registered
//   with `defer` there never runs). Call the loader `untracked` only if it reads signals itself
//   (`fetch` reads none):
//   `task(() => { const k = get(id); return untracked(() => load(k)); })`.
// - Reading: read the task in an effect of its own, never in the effect that makes it (that effect
//   runs again on every landing and makes a new task each time). In `fn`, read it only with `.v` (a
//   tracked read reloads it on every landing), and not on its first run: `task` has not returned,
//   so `user.v` throws there, which becomes the error state.
// - Keys: the value is kept across keys, under the next key's pending or error state. A subscriber
//   to both the key and the task can run before the task does (one made before it, say), with the new
//   key and the old record, a ready one included. Where that matters, compare a key the value
//   carries (an error carries none), or give each key a scope for the task and its subscribers,
//   using `sub` on the key (README "Async data"; an effect misses a write of the key by what
//   it makes).
// - Lifetime: like an effect, it belongs to the current owner until that owner is disposed (a load
//   in flight then never lands: a pending task stays pending and its subscribers are told nothing)
//   or, for an effect, runs again (its next run makes a new task). Make it in a scope you dispose (for
//   a list row, in `drop`): made in a `sub` or `scheduledSub` callback or a list's `create`, it
//   outlives the call that made it, and made at top level it lives on. From an event handler or
//   a later callback, make it inside `within(parent, …)`. The returned signal is not accepted by
//   `dispose`: disposing a signal throws in development builds and, when it has subscribers,
//   never returns in production ones.
// - Records: every landing writes a new record, so it notifies subscribers even when the value
//   is the same.
//   A reader of the value alone goes through a computed, `computed(() => get(user).value)`, and so
//   does a list, whose rows function takes arrays: `sub(computed(() => get(items).value), rows)`
//   with a fallback (below), or `?? NONE` (one shared empty array) without one.
// - Writes: a `set` of the returned signal is an ordinary write: the load in flight lands over it
//   (an error keeps its value), and with none in flight it stays until the next run, a pending
//   record put back late too. So keep an optimistic value in a signal of its own, and combine the
//   two in a computed (todos.ts). An async `fn` may set its task after an `await` (progress), to a
//   pending record; once its run is over that is a write over the newer run's state: ask the
//   abort's signal. To drop a load, have `fn` read a signal, and return `IDLE` for it.
// - What a load changes: the latest run wins for the record alone. Whatever else `fn` does after an
//   `await` (changes data in place, commits a transaction, sends the next request) it does for a
//   superseded run too: do it where the outcome is told (`abortable`'s handlers), or ask the
//   abort's signal first. Data changed in place is not a task's value: the computed above then
//   gives the same object, and notifies its subscribers of the first landing only.
// - What a load opens (a connection, a lock, a stream): a dropped outcome is told to nobody, so
//   nobody closes it. Give it to the run's owner where it arrives: call `defer` in `fn` before the
//   first `await` with a cleanup that closes it, or marks it to be closed when it comes. The kept value is then
//   the last one, closed: use it while the task is ready, and only then.
// - Commands: a save is not a load. Started in `fn` (or under `abortable`) it is dropped, and
//   aborted, by the next run and by the disposal: start it where the user asks for it.
// - Subscriptions: subscribe in `fn` before the first `await`, register its cleanup with
//   `defer`, then ask for the snapshot. After an `await` the cleanup registered with `defer` never
//   runs, and a late subscription loses what came meanwhile.
// - Rows: a row's task reads the item that `create` was given, so an update with a new item loads
//   nothing: have `fn` read a signal that the row's `update` writes.
// - Owners: what `fn` makes lives until the next run or the disposal, not until the landing. After
//   an `await` there is no context (`inject` before it), and `within(the owner kept, …)` belongs to
//   the run that is current then: keep a scope that `fn` made instead, which ends with its run.
// - Schedulers: schedule the runners (`scheduledSub(task, …)`, which also shows no pending state
//   for a load that lands before its turn), or the key; a load in a `scheduledEffect` goes on, and
//   lands, under the new key until its turn.
// - Landings: each has its own delivery (two that land in one turn run a subscriber of both twice),
//   and not every subscriber sees every one: a subscriber that writes what `fn` reads starts the
//   next load before those after it have run. A subscription to the task that is made after
//   such a subscriber misses that landing too: what must be told of each, once, is for `abortable`'s
//   handlers, or for one subscription made before all other subscribers.
//
// Recipes:
// - Fallback: `task(load, NONE)` gives `value` the loader's type in every record: it is `NONE`
//   until the first value lands (`task(fn)`: undefined).
// - Refresh: `const load = reloadable(() => …)`, `task(load)`, and `load.reload()`
//   (./reloadable.ts). The latest run wins, so reloads that keep coming faster than a load takes
//   land nothing until they stop (a poll that is slower than its timer, say): reload once the task
//   is not pending, or pause in `fn` (validate.ts).
// - Abort: `abortable` (./abortable.ts) aborts a load before the next run and on disposal:
//     const user = task(() => abortable((abort) => fetchUser(get(id), abort)));
// - Nothing to load (no id yet, a closed panel): return `IDLE`, plain or from an async `fn`. It
//   drops the load in flight and the last error:
//     const user = task(() => {
//       const key = get(id);
//       return key === undefined ? IDLE : fetchUser(key);
//     });
//     effect(() => {
//       const u = get(user);
//       if (u.status === TaskStatus.Idle) showNothingSelected();
//       else if (u.status === TaskStatus.Error) showError(u.error);
//       else if (u.status === TaskStatus.Pending) showLoading(u.value);
//       else showUser(u.value);
//     });
//   An idle task's value is the fallback, as before its first load: the last value belongs to what
//   is no longer asked for, and would come back as the next load's. So a view that shows only the
//   value, a list with an empty array as the fallback, needs no idle branch.
//   To keep the last value, pending, return a promise of this run's that never settles:
//   `new Promise<never>(() => {})`.
// - Waiting for another task: read what this one needs of it through a computed (its pending flips
//   then do not run this one), and return `IDLE` while that is missing. The other task keeps its
//   value while its next one loads, or fails, so compare a key that value carries (if the key may
//   be undefined, test that first):
//     const userId = computed(() => {
//       const u = get(user).value;
//       return u?.name === get(name) ? u.id : undefined;
//     });
//     const posts = task(() => {
//       const id = get(userId);
//       return id === undefined ? IDLE : fetchPosts(id);
//     }, NONE);
//   Each level has a reload of its own: a refresh of the user to the same id runs nothing here, so
//   it does not try failed posts again. Read in `fn` itself, not through the computed, the user
//   loads the posts again with each of its records.
//   With `get(user).value?.id` alone the last user's posts stay, ready, through a switch, and their
//   load, if in flight, lands: only for a view that keeps them, and shows the user's status as well
//   (posts.ts). With the user's status, every refresh of the user loads the posts again.
//   Take the compare where one view stays and what it shows changes; where the view is the key's,
//   or has several levels, a scope per key (Keys, above), in which `get(user).value?.id` is enough.
//
// Edge cases:
// - Writing in `fn`: a `set` of a signal `fn` read does not run it again (a run's own write): the
//   load for the value it read goes on, and a later write back to that value does nothing. A `set`
//   of the task itself is kept: the pending or error record its run then writes carries that value
//   (a plain value, or `IDLE`, replaces it).
// - An `fn` that throws before it has read anything has no input: nothing runs it again.
// - An `fn` that disposes the task's owner: its promise never lands, but its plain value, or what
//   it throws, is still written (a throw would otherwise be nowhere).
// - A plain value lands during the run: a burst of synchronous changes notifies subscribers each time
//   (a `batch` delivers once).
// - A subscriber's throw is never the task's error. During a promise's landing it rejects the promise
//   the task's `then` returned, so it is reported as an unhandled rejection; during a run (a plain
//   value, the pending state) it reaches the write that ran the task again.
// - A thenable's `then` is called in a job: a query builder starts its work there, untracked and
//   with no owner, even if its run is over.
// - A `then` set on a native promise itself (by a library that patches promises, say) is not asked,
//   as `await` does not: the promise's own outcome lands (one that is no function makes the promise
//   a plain value). A thenable's is, and a Promise subclass's (a lazy promise starts its work
//   there), whose getter, if it has one, has to give it each time (./_internal.ts).
// - A shared promise that never settles keeps the ended runs' inert reaction closures, but they
//   no longer keep the task, fallback, or `fn`. Wait with `IDLE`, not with a shared promise that
//   collects reactions.
//
// Why it is written so. The other ways were tried; those that change what it does fail a test
// (test/unit/task.test.ts and async-*.test.ts, test/e2e/retention.spec.ts):
// - Each async run's cleanup detaches its landing references on rerun or disposal. Invalidating
//   only at the next run would miss disposal; a record as the token makes a local `set` drop the
//   load, or, put back, gives a superseded run its right again; a key as the token lets a key's
//   first load land for its second.
// - `then(ok, err)`: with `.catch`, or an `await` in the `try`, what a subscriber throws becomes the
//   task's error; with any wrapper (`new Promise`, an async function, one more `then`) a native
//   promise lands a turn late, after those who await it. The intrinsic `then`: one that was set on
//   the promise lands in the run, twice, or in the teardown (the old run's value under the next
//   load; a disposed task that is ready), or never.
// - A plain value, `IDLE`, and a throw land in the run: in a job, a gate that closes and opens
//   again in one turn keeps the last user's value for the next one's whole load.
// - The value is kept by a run that loads (a refresh needs it); `IDLE` alone clears it. `fn` cannot
//   tell a refresh from another key, and an explicit key is what a scope per key is already.
// - `IDLE` is a token: `undefined` is a value that a loader may give. An object, compared by
//   identity, and a property that no type has: a unique symbol's type widens where `fn` is passed
//   on.
// - No token that waits with the last value: it showed the last key's value, ready, under the next
//   key, and whoever wants it has a promise that never settles.
// - Pending is written after `fn`, and only over another state: before it, `fn` would read its own
//   pending state; always, a load that supersedes one in flight would notify every subscriber.
// - No reload on the task: it needs a hidden field, a map, or a signal in every task, reloaded or
//   not. `reloadable` costs those who use it.
//
// Development builds check (each check sits behind `process.env.NODE_ENV`, so production builds
// drop them, and this module's import of ../dev.ts with them):
// - a task that runs again inside its own landing, or inside a landing its own led to (A's landing
//   runs B, and B's runs A; up to 11 tasks round): `fn` reads the task with `get`, or a subscriber
//   writes what `fn` reads. Warns once per task, also for an intended reload (pagination, retry, or
//   polling that writes `fn`'s input on each landing);
// - 10 tasks in a row, each made inside the landing of the one before: an effect that makes a task
//   and reads it. Warns once per landing task, also for intended generations (a task per page, each
//   made when the page before lands);
// - a value that lands over a ready, error, or idle record: that local set is lost. Not over a
//   pending record (progress). Warns once per task;
// - a signal that `fn` read and then wrote, before its first `await`: no run loads by the value it
//   has now. Not a signal read through a computed. Warns once per task;
// - 100 runs in a row that each superseded a load in flight: none of them landed. Warns once per
//   task;
// - a stage1 development error (a misuse, such as a `get` of a disposed computed) that becomes a
//   task's error state, as any error does. Logs it.
// The core checks the rest it can see: a `dispose` of the returned signal and a task made inside a
// computed throw; a `defer` call after an `await` in `fn`, and a list's `create` that makes a task
// outside a row scope (a list without `drop`), warn. Not caught: a plain value's landing (an endless loop
// of those throws at the core's cycle bound); writes moved out of a landing (a microtask, a timer).
//
// Dev checks read process.env, and their helpers and state sit after the code that uses them (as in
// ../signal.ts); then(ok, err) is deliberate (below):
// oxlint-disable node/no-process-env no-negated-condition no-use-before-define

import { report, taskRunners } from "../dev.ts";
import { effect, owner, set, type Signal, signal } from "../signal.ts";
import { loadPromise } from "./_internal.ts";

/** A task's state kind (a const enum: a bundler inlines the members it reads). Pending is zero. */
export const enum TaskStatus {
  Pending = 0, // must be zero for conditional checks of a load in flight
  Ready = 1,
  Idle = 2,
  Error = 3,
}

/**
 * A task's state, one immutable record per state. `value` is kept while pending and after an error;
 * while idle, and until a value lands, it is the fallback (`Fallback`: undefined if none).
 */
export type TaskState<T, Fallback = undefined> =
  | { readonly status: TaskStatus.Pending; readonly value: T | Fallback }
  | { readonly status: TaskStatus.Ready; readonly value: T }
  | { readonly status: TaskStatus.Idle; readonly value: T | Fallback }
  | { readonly status: TaskStatus.Error; readonly value: T | Fallback; readonly error: unknown };

/** What `task` returns, a signal holding the task's state. */
export type Task<T, Fallback = undefined> = Signal<TaskState<T, Fallback>>;

// A property no other type has: a value type that happens to match would be taken for Idle
declare const idle: unique symbol;

/** The type of `IDLE`. */
export interface Idle {
  readonly [idle]: true;
}

/**
 * What `fn` returns, plain or promised, when there is nothing to load: the task is idle, with its
 * fallback as the value, until the next run.
 */
// Compared by identity; an object (a symbol's type widens where a function is passed on)
export const IDLE: Idle = {} as Idle;

/** Every task's state until its first write, if it has no fallback (shared: no allocation). */
const START: TaskState<never> = { status: TaskStatus.Pending, value: undefined };

/**
 * Runs `fn` in an effect and holds its outcome in the returned signal: a plain value lands at once
 * (no pending state), a thenable after it settles, and a throw or rejection becomes the error
 * state. Belongs to the current owner.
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
  // Every outcome is told to one of the two: a plain value or a throw now, a promise's in a job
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
      // Already pending (the first run, or a load it supersedes): no write, no subscriber runs. `.v`,
      // not get: a tracked read of its own state would re-run it on every landing. Read after fn:
      // what fn wrote to it stays. Pending is zero; falsy. Cleanup is not registered yet.
      // oxlint-disable-next-line typescript/no-non-null-assertion -- this run is still active
      if (state!.v.status) set(state!, { status: TaskStatus.Pending, value: state!.v.value });
      if (process.env.NODE_ENV !== "production") (checks as Checks).loading = true;
      // A thenable settles once, in a job, after any teardown cleared its run's slots. An ordinary
      // promise passes through without an extra tick or object (./_internal.ts). Reactions use the
      // intrinsic then(ok, err), not .catch: a subscriber's throw stays reported; an overwritten
      // `then` on the promise cannot call back at once, twice, in a teardown, or never.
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
 * Dev builds only: a task's check state. `chain` is 0 for a task made outside a landing, else one
 * more than the task whose landing made it; `by`: the task whose landing its last run ran inside,
 * if any; `loading`: its last run's load has not landed; `superseded`: how many runs in a row
 * superseded such a load. `warned` (that a landing it led to ran it again), `lost`, `selfWrite`,
 * and `starved`: what it warned of.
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
 * Dev builds only: warns once if the task runs inside its own landing, or inside
 * a landing its own led to (A's landing ran B, and B's landing runs A: up to 11 tasks round), and
 * once at the 100th run in a row that supersedes a load in flight.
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
 * Dev builds only: warns once if `fn` (its run is the owner) read a signal and wrote it after that:
 * the write runs nothing. The links of the run are those up to its cursor (what follows is the last
 * run's); one that read the signal again, after the write, has its value.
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
 * Dev builds only: records the task's landing as the one in progress while publishing its outcome;
 * warns once if a load's value lands over a record that is not pending: somebody else's (a run with
 * a load leaves a pending one).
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

/** Dev builds only: logs a stage1 development check's error (`report`): a misuse, not a load's. */
const checkError = (error: unknown): void => {
  const message: unknown = error instanceof Error ? error.message : undefined;
  if (typeof message === "string" && message.startsWith("stage1: ")) {
    report("error", "a development check's error became a task's error state", error);
  }
};
