// `transact` adds compensation to the staging rules in ./transaction.ts. Register undo
// actions explicitly for resources, in-place edits and other work outside staged writes.
// Use `defer` for cleanup on disposal or effect rerun and `tx.errdefer` for compensation
// when a transaction or savepoint fails.
//
//   transact((tx) => {
//     const conn = connect();
//     tx.errdefer(() => conn.close());
//     authenticate(conn);
//     tx.set(active, conn);
//   });
//
// - If the outer callback throws, close the handle and discard the writes. Run remaining
//   compensation callbacks once each, newest first, with the error. Rethrow that error.
//   An error caught inside the callback triggers no compensation by itself.
// - If a `tx.transaction` savepoint throws, restore its staged values first, then unwind
//   registrations since entry. The caller can catch the error and continue. A successful
//   savepoint leaves its registrations pending in case an enclosing level fails.
//   Separate calls to `transaction` or `transact` are independent.
// - On outer return, close the handle and discard registrations before publication.
//   Neither publication failures nor later subscriber errors trigger compensation.
//
// Compensation runs synchronously and untracked under the ambient owner where the failing
// transaction or savepoint unwinds. It adds no batch, so writes can deliver immediately.
// Never reuse this handle during compensation, even through a detached method. Returned
// promises are never awaited.
//
// If a compensation callback throws, development builds log the error and production
// ignores it. The remaining callbacks still run and the failing transaction or savepoint
// rethrows the original error. If that error escapes a batch whose delivery also throws,
// the caller may receive either error.
//
// Keeping a separate implementation avoids the wrapper overhead seen on V8 in
// bench/suites/transaction. Using both APIs bundles both. Only the first `errdefer`
// allocates the compensation array.
//
// Short names and casts keep the bundle small, as in ./transaction.ts.
// oxlint-disable id-length no-multi-assign node/no-process-env no-use-before-define
// oxlint-disable typescript/non-nullable-type-assertion-style unicorn/prefer-spread
// oxlint-disable unicorn/consistent-existence-index-check no-negated-condition unicorn/no-negated-condition

import { checkTransactionClosed, checkTransactionResult, report } from "../dev.ts";
import { batch, type ReadonlySignal, set, type Signal, untracked } from "../signal.ts";
import type { Sync, Transaction } from "./transaction.ts";

/** Synchronous compensation for work outside staged writes. */
type Compensation = (error: unknown) => void;

/** A transaction handle with compensation. Methods may be detached. */
export interface Transactable extends Transaction {
  /**
   * Registers `fn` for compensation if the transaction or any enclosing savepoint fails.
   * Callbacks receive the error, newest first. A successful savepoint keeps registrations
   * pending. A successful transaction discards them before publishing.
   */
  errdefer: (fn: (error: unknown) => void) => void;
  /**
   * Opens a savepoint. On failure, restore the staged writes and run compensation
   * registered since entry before propagating the error.
   */
  transaction: <R>(fn: (tx: Transactable) => Sync<R>) => R;
}

/** Run compensation after `mark` newest first, continuing even if a callback throws. */
const unwind = (c: Compensation[] | undefined, mark: number, error: unknown): void => {
  if (c !== undefined && c.length > mark) {
    untracked(() => {
      while (c.length > mark) {
        // Dropped in production (two copies: a catch binding would cost bytes there)
        if (process.env.NODE_ENV !== "production") {
          try {
            (c.pop() as Compensation)(error);
          } catch (error_) {
            report("error", "an errdefer callback threw", error_);
          }
        } else {
          try {
            (c.pop() as Compensation)(error);
          } catch {
            // dropped
            // TODO: Consider using reportError. Bad browser coverage but can be polyfilled.
            // reportError(error);
          }
        }
      }
    });
  }
};

/**
 * Stages writes like `transaction`. If `fn` throws, discard the writes, run the remaining
 * compensation callbacks newest first and rethrow the original error.
 */
export const transact = <R>(fn: (tx: Transactable) => Sync<R>): R => {
  let k: ReadonlySignal<unknown>[] | undefined = [];
  let v: unknown[] | undefined = [];
  // Allocate on the first registration. Pop newest first and clear on close.
  let c: Compensation[] | undefined;

  const tx: Transactable = {
    get<T>(source: ReadonlySignal<T>): T {
      if (process.env.NODE_ENV !== "production") checkOpen(tx, k);
      const i = (k as ReadonlySignal<unknown>[]).indexOf(source);
      return i < 0 ? source.v : ((v as unknown[])[i] as T);
    },
    set(signal, value) {
      if (process.env.NODE_ENV !== "production") checkOpen(tx, k);
      const keys = k as ReadonlySignal<unknown>[];
      const i = keys.indexOf(signal);
      (v as unknown[])[i < 0 ? keys.push(signal) - 1 : i] = value;
    },
    errdefer(compensation) {
      if (process.env.NODE_ENV !== "production") checkOpen(tx, k);
      // Closed: k is undefined, so c stays undefined and push throws
      (c ??= (k && []) as Compensation[]).push(compensation);
    },
    transaction(nestedFn) {
      if (process.env.NODE_ENV !== "production") checkOpen(tx, k);
      const prev = (v as unknown[]).slice();
      const mark = c === undefined ? 0 : c.length;
      try {
        const r = nestedFn(tx);
        if (process.env.NODE_ENV !== "production") checkTransactionResult(r);
        return r;
      } catch (error) {
        // Keys are only appended; the saved values determine the previous write set.
        (k as ReadonlySignal<unknown>[]).length = prev.length;
        v = prev;
        if (process.env.NODE_ENV !== "production") compensating.add(tx);
        unwind(c, mark, error);
        if (process.env.NODE_ENV !== "production") compensating.delete(tx);
        throw error;
      }
    },
  };

  try {
    const r = fn(tx);
    if (process.env.NODE_ENV !== "production") checkTransactionResult(r);
    const keys = k;
    const stagedValues = v;
    // Close before any subscriber can use the handle.
    k = v = c = undefined;
    batch(() => {
      // Only tx.set adds keys, paired with values of their own type.
      for (let i = 0; i < keys.length; i++) set(keys[i] as Signal<unknown>, stagedValues[i]);
    });
    return r;
  } catch (error) {
    // Publication errors reach this catch with compensation already cleared.
    const fns = c;
    k = v = c = undefined;
    if (process.env.NODE_ENV !== "production") compensating.add(tx);
    unwind(fns, 0, error);
    if (process.env.NODE_ENV !== "production") compensating.delete(tx);
    throw error;
  }
};

// ── Dev Builds ───────────────────────────────────────────────────────────────

/** Dev builds only: the handles whose compensation is running. */
const compensating = /* @__PURE__ */ new WeakSet<Transactable>();

/** Dev builds only: throws for a handle used in compensation, or after its transaction ended. */
const checkOpen = (tx: Transactable, k: unknown): void => {
  if (compensating.has(tx)) {
    report("critical", "a transaction handle used in an errdefer callback");
  }
  if (k === undefined) checkTransactionClosed();
};
