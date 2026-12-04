// Dev builds only: what the dev checks share. Every caller sits behind
// `process.env.NODE_ENV !== "production"`, so a production bundle keeps none of this module (a
// module of its own for that). The dead dev code left in the callers, the import included, can
// still change the names in Bun's minified output (and in swc's, which keeps some of them): Bun
// picks its names from the characters of all the code it bundles, dead code too.
//
// Sections: `report`, which every check reports through, and `valueName`; checkers each tier calls
// with what is private to it (`checkReturn`, `checkCycle`, `checkNaN`), and the events' (`checkClick`);
// the row seam, the full core's warning about what a list's create or update makes (`watchRows`,
// `checkRow`, `unwatched`); the list guard (`checkItems`, `recheckItems`).
//
// `v` is the full core's field name, generics are named as in ./reconcile.ts, and the row seam keeps
// its warnings as bits:
// oxlint-disable id-length no-bitwise

// ── Report ───────────────────────────────────────────────────────────────────

/**
 * Reports a misuse as `stage1: <message>`: "critical" throws it (with `options`, such as a cause),
 * "error" logs it with `error`, and "warn" warns.
 */
export function report(level: "critical", message: string, options?: ErrorOptions): never;
export function report(level: "error", message: string, error: unknown): void;
export function report(level: "warn", message: string): void;
export function report(
  level: "critical" | "error" | "warn",
  message: string,
  detail?: unknown,
): void {
  const text = `stage1: ${message}`;
  if (level === "critical") throw new Error(text, detail as ErrorOptions | undefined);
  // oxlint-disable-next-line no-console
  if (level === "error") console.error(text, detail);
  // oxlint-disable-next-line no-console
  else console.warn(text);
}

/** How a check's message names `value`, a value an operation was given in place of its own kind. */
export const valueName = (value: unknown): string => {
  if (value === null || value === undefined) return String(value);
  return typeof value === "object" ? "an object" : `a ${typeof value}`;
};

// ── Checkers ─────────────────────────────────────────────────────────────────

/**
 * Full core (`init`, `run`): throws if `effect`, `scheduledEffect` or `scope` received an fn
 * that returned neither a cleanup function nor undefined; clears that value first.
 */
export const checkReturn = (runner: { v: unknown }): void => {
  if (runner.v !== undefined && typeof runner.v !== "function") {
    runner.v = undefined;
    report("critical", "effect or scope fn returned neither a cleanup function nor undefined");
  }
};

/**
 * stage1 and stage1/lite: the bound on an endless write loop. Throws `message` once `count`, the
 * calls the running drain made (a full flush, a lite pass; each tier counts its own), passes a
 * million: far above any loop that settles. stage1/ultralite has no drain (its loops recurse).
 */
export const checkCycle = (count: number, message: string): void => {
  if (count > 1_000_000) report("critical", message);
};

/** Dev builds only: a transaction handle used after it closed. */
export const checkTransactionClosed = (): never =>
  report("critical", "a transaction handle used after its transaction ended");

/** Dev builds only: throws for a callback's thenable result, before anything is published. */
export const checkTransactionResult = (r: unknown): void => {
  if (
    r !== null
    && (typeof r === "object" || typeof r === "function")
    && typeof (r as { then?: unknown }).then === "function"
  ) {
    report(
      "critical",
      "a transaction callback returned a thenable (such as a promise); transactions are synchronous, so its staged writes were discarded",
    );
  }
};

/** Task runners (effects): `abortable` may give these a promise. */
export const taskRunners = /* @__PURE__ */ new WeakSet<object>();

/** Signals `checkNaN` has warned about. */
const warned = /* @__PURE__ */ new WeakSet<object>();

/**
 * Every tier's `set`: warns, once per signal, of a write of NaN to a signal that holds NaN. ===
 * counts it as a change, so it notifies the subscribers again (endlessly from a subscription that
 * makes it).
 */
export const checkNaN = (signal: { readonly v: unknown }, value: unknown): void => {
  if (Number.isNaN(value) && Number.isNaN(signal.v) && !warned.has(signal)) {
    warned.add(signal);
    report(
      "warn",
      "set of NaN on a signal that already holds NaN; === counts it as a change, so it notifies its subscribers again",
    );
  }
};

/** The element whose handler `handleClick` last called for an event, and the target listened on. */
const clicked = /* @__PURE__ */ new WeakMap<Event, { node: Node; at: EventTarget | null }>();

/**
 * `handleClick`, about to call `node`'s handler: warns when the walk had no element to stop at (its
 * event's dispatch is over), when it left the one listened on (slotted content, whose `parentNode`s
 * never meet the shadow root; not an element an earlier listener removed), and when an event
 * reaches the same element's handler from a listener on another target. Not from one on the same
 * target: that cannot be told from dispatching the event again.
 */
export const checkClick = (event: Event, node: Node): void => {
  const at = event.currentTarget;
  // A plain object called with has none (undefined), an event outside its dispatch null
  if (at === null) {
    report(
      "warn",
      "handleClick called outside its event's dispatch, so its walk has no root to end at",
    );
  } else if (node.isConnected && !((at as Partial<Node> | undefined)?.contains?.(node) ?? true)) {
    report(
      "warn",
      "handleClick called a handler outside the element it listens on: check that it contains event.target",
    );
  }
  const last = clicked.get(event);
  if (last?.node === node && last.at !== at) {
    report(
      "warn",
      "handleClick called the same handler twice for one click: it listens on two of the click's ancestors",
    );
  }
  clicked.set(event, { node, at });
};

// A scheduler must accept its request without throwing. The live callback runs later.
export const checkedSchedule = (schedule: (run: () => void) => unknown, run: () => void): void => {
  try {
    schedule(run);
  } catch (error) {
    report("critical", "a scheduler threw during submission; schedulers must not throw", {
      cause: error,
    });
  }
};

// ── Row seam ─────────────────────────────────────────────────────────────────
// The full core (./signal.ts) warns about what a list's create or update makes outside a scope of
// the row's own: the list's wiring owns it, not the row. The list (./reconcile.ts) wraps its create
// and update with `watchRows`, which sets `watched` around each call, and the core's `create` calls
// `checkRow` for each node it makes; the core's `within` runs its fn `unwatched`. Lite cores never
// call `checkRow`.

/**
 * A list's state for the row seam: `owner` is this object until the core records the owner of the
 * call's first creation (the owner the call runs under: the list's wiring, or none); `update` says
 * which callback runs; `warned` holds the warnings given (1 create, 2 update).
 */
interface RowWatch {
  owner: unknown;
  update: boolean;
  warned: number;
}

/** The list call running now, if any. */
let watched: RowWatch | undefined;

/** Runs `fn`, a create or (`update`) an update of the list `state` belongs to, as `watched`. */
const watch = <R>(state: RowWatch, update: boolean, fn: () => R): R => {
  const prev = watched;
  state.owner = state;
  state.update = update;
  watched = state;
  try {
    return fn();
  } finally {
    watched = prev;
  }
};

/**
 * List (`list`): wraps its `create` and `update` for `checkRow`. A list with a `drop` disposes what
 * its rows own: the create warning is taken as given, so only the update warning (what update makes
 * belongs to the wiring, never to the row) remains.
 */
export const watchRows = <T, N>(
  create: (item: T) => N,
  update: (row: N, item: T) => void,
  drop: ((row: N) => void) | undefined,
): [(item: T) => N, (row: N, item: T) => void] => {
  const state: RowWatch = { owner: undefined, update: false, warned: drop ? 1 : 0 };
  return [
    (item) => watch(state, false, () => create(item)),
    (row, item) => {
      watch(state, true, () => {
        update(row, item);
      });
    },
  ];
};

/**
 * Full core (`within`): runs `fn` outside any list call: what it makes has the owner its caller
 * chose, so the row checks skip it.
 */
export const unwatched = <R>(fn: () => R): R => {
  const prev = watched;
  watched = undefined;
  try {
    return fn();
  } finally {
    watched = prev;
  }
};

/**
 * Full core (`create`): for a node made under `owner` while a list call runs, warns once per list
 * when its `create` calls `effect`, `sub` (or their scheduled variants), `computed` or `defer`
 * straight under a re-running wiring, not in a scope of the row's own (`unscoped`), and once per
 * list when its `update` makes anything straight under whatever runs it (never the row's).
 */
export const checkRow = (owner: unknown, unscoped: boolean): void => {
  const state = watched;
  if (state === undefined) return;
  if (state.owner === state) state.owner = owner;
  // Made inside something the call made: that was checked when it was made
  if (owner !== state.owner) return;
  if (state.update) {
    if (!(state.warned & 2)) {
      state.warned |= 2;
      report(
        "warn",
        "a list's update called effect, sub, computed, scope, or defer: the list's wiring owns the resource, not the row; make it in create instead, in a scope the list's drop disposes",
      );
    }
  } else if (!(state.warned & 1) && unscoped) {
    state.warned |= 1;
    report(
      "warn",
      "a list's create called effect, sub, computed, or defer outside a scope: the list's wiring owns the resource, not the row; make it in a scope of the row's own that the list's drop disposes",
    );
  }
};

// ── List guard ───────────────────────────────────────────────────────────────
// Called from the rows function's dev block in ./reconcile.ts. A list keeps the items array it is
// given and diffs the next call's against it, so an array it has rendered must not change in place.
// Per list, the guard keeps a copy of the array the list holds and throws before a reconcile if that
// array no longer matches it (its length or the item at an index). It then copies the array to
// render and hands back the old copy, which the caller keeps until the reconcile ends. When the
// reconcile throws, the list still holds the old array, so its copy is put back, and both arrays are
// checked: one changed during the reconcile (by a create, update, or drop) gets the guard's error
// rather than the list's.
// - Sticky: every call throws while the array the list holds differs from its copy (a clear
//   included), and the rows stay as last rendered.
// - Not checked: items changed in place (an item keeps its identity, so its row is kept as
//   rendered: `update` runs only for a new object); a change to the old array during a reconcile
//   that returns (one to the new array is reported at the list's next call).
// - Compares are by identity, so a Proxy whose index reads return a new object each time fails the
//   check with its array unchanged. A non-iterable items value (an array-like included) throws the
//   copy's TypeError, not the list's error.

/** Per list (its rows function): a copy of the array it holds (during its reconcile, of `next`). */
const copies = /* @__PURE__ */ new WeakMap<object, readonly unknown[]>();

/** Throws the guard's error if `array` no longer matches `copy`. */
const checkCopy = (
  array: readonly unknown[],
  copy: readonly unknown[],
  options?: ErrorOptions,
): void => {
  if (array.length !== copy.length || copy.some((item, index) => item !== array[index])) {
    report(
      "critical",
      "a list's items array was changed in place after it was passed to the list; pass a new array instead ([...items, item], items.toSorted(), or items.with(i, item))",
      options,
    );
  }
};

/**
 * Before a reconcile: throws if `items`, the array the list holds, changed; then copies `next`.
 * Returns the copy of `items`, for `recheckItems`.
 */
export const checkItems = (
  list: object,
  items: readonly unknown[],
  next: readonly unknown[],
): readonly unknown[] => {
  // None on a list's first call (it holds its own empty array)
  const prevCopy = copies.get(list) ?? [];
  checkCopy(items, prevCopy);
  copies.set(list, [...next]);
  return prevCopy;
};

/**
 * After the reconcile threw `cause`: puts back `prevCopy`, the copy of `items` (which the list
 * still holds), then throws the guard's error if either array changed during the reconcile.
 */
export const recheckItems = (
  list: object,
  items: readonly unknown[],
  next: readonly unknown[],
  prevCopy: readonly unknown[],
  cause: unknown,
): void => {
  // oxlint-disable-next-line typescript/no-non-null-assertion -- checkItems sets it before each reconcile
  const copy = copies.get(list)!;
  copies.set(list, prevCopy);
  checkCopy(next, copy, { cause });
  checkCopy(items, prevCopy, { cause });
};

/** Development checks common to the full and lite keyed lists. */
export const guardList = <T>(run: (next: readonly T[]) => void): typeof run => {
  let items: readonly T[] = [];
  let busy = false;
  // oxlint-disable-next-line oxclippy/let-and-return -- the array guard keys its state by apply
  const apply = (next: readonly T[]): void => {
    if (busy) {
      report(
        "critical",
        "a list's rows were called again during their reconcile: a write to its items from a list callback was delivered at once (stage1/ultralite, or rows called outside every callback and batch)",
      );
    }
    // After the busy check: a call made during a reconcile must not check or replace the guard's
    // copy, which is of `next` until the reconcile ends
    const prevCopy = checkItems(apply, items, next);
    busy = true;
    try {
      run(next);
    } catch (error) {
      // The guard's error instead if an items array changed during the reconcile
      recheckItems(apply, items, next, prevCopy, error);
      report(
        "critical",
        "a list's create, update, or drop threw; its rows no longer match its items",
        { cause: error },
      );
    } finally {
      busy = false;
    }
    items = next;
  };
  return apply;
};
