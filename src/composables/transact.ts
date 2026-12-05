// transact: a transaction (./transaction.ts) whose handle also takes compensation.
// `tx.errdefer(fn)` registers `fn` to undo work done outside the staged writes (a resource
// acquired, a map changed in place) if the transaction fails. A transaction that returns drops it.
//
//   transact((tx) => {
//     const conn = connect();
//     tx.errdefer(() => conn.close()); // runs if anything below throws
//     authenticate(conn);
//     tx.set(active, conn);
//   });
//
// Staging, savepoints and publishing are transaction's (its header applies). Compensation adds:
// - `defer` and `errdefer`: an owner's `defer` fn runs when the owner is disposed, however it
//   ended. An `errdefer` fn runs only if its transaction, or the savepoint it was registered in,
//   throws, and never once that has returned.
// - Failure: when the callback throws, its staged writes are discarded and the handle closes, then
//   every registered fn runs, newest first, with the error, and the error propagates as thrown. A
//   throw the callback catches runs nothing: only one that leaves the callback or a savepoint does.
// - Savepoints: `tx.transaction(fn)` is a savepoint for the fns too. If it throws, it restores its
//   staged writes, then runs the fns registered since it began, newest first, with its error; its
//   parent may catch that and go on. If it returns, its fns stay registered and run if an
//   enclosing level throws later: a savepoint is not a commit (Zig's errdefer is lexical).
// - Commit: the callback's return. The handle closes and the fns are dropped before the writes are
//   published, so a throw while publishing or delivering them (a subscriber's) runs none: the
//   writes are committed. A failure during publishing itself (a development check's, a stack
//   overflow) can leave some writes made, and runs no fn either.
// - How fns run: untracked, under the owner of the code that called `transact`, as cleanups
//   do. Not batched: each write delivers as one in a catch block would. Call `transact` inside
//   a `batch` to deliver them together; then a subscriber that throws at the batch's end may take
//   the error's place, as for any batch. A fn that throws, including through a subscriber its
//   write runs, stops neither the others nor the error: development builds log it, production
//   drops it. Each fn runs at most once.
// - A fn must not use the handle: development builds throw for any use (detached methods too). In
//   production, after the callback's throw the handle is closed (every method throws); after a
//   savepoint's it is the enclosing level's (a write stages there, and a fn registered runs at
//   once). Once the transaction ends, every method throws, `errdefer` too.
// - Synchronous: the callbacks, as `transaction`'s (`Sync`). A fn runs synchronously, as a `defer`
//   fn does: a promise it returns is not awaited, and its rejection is unhandled.
//
// What it does not cover:
// - What was not registered: compensation is code you write, run in reverse. It reverts no write
//   made any other way and no ownership: effects, scopes and subscriptions made in the callback
//   live on unless a fn disposes them (`tx.errdefer(() => dispose(s))` after `const s = scope(…)`;
//   a scope whose body throws has disposed itself before that line).
// - Independent transactions: a `transaction` or `transact` called in the callback, or in a fn,
//   has its own writes and fns.
//
// Prefer plain code when it is enough: one resource and no savepoints need only
// `try { … } catch (error) { resource.close(); throw error; }`. `transact` earns its place when
// several resources, or savepoints a parent may catch, need their undo kept in order.
//
// Cost: an app that does not import it bundles none of it, and `transaction` is unchanged. It is a
// transaction of its own, transaction's staging with compensation in its savepoint and abort paths,
// not a layer over `transaction`: a layer (a wrapping handle, or the base handle with `errdefer`
// added) runs slower, on V8 most of all, where its abort paths stay interpreted
// (bench/suites/transaction). So an app that uses both bundles both. Per call, transaction's
// handle with a fourth closure, and an array on the first `errdefer`.

// Short names and casts are deliberate (bytes), as in the core and ./transaction.ts; dev checks
// read process.env, and their helpers and state sit after the code that uses them.
// oxlint-disable id-length no-multi-assign node/no-process-env no-use-before-define
// oxlint-disable typescript/non-nullable-type-assertion-style unicorn/prefer-spread
// oxlint-disable unicorn/consistent-existence-index-check no-negated-condition unicorn/no-negated-condition

import { checkTransactionClosed, checkTransactionResult, report } from "../dev.ts";
import { batch, type ReadonlySignal, set, type Signal, untracked } from "../signal.ts";
import type { Sync, Transaction } from "./transaction.ts";

/** What `tx.errdefer` registers, called with the error that failed its transaction. */
type Compensation = (error: unknown) => void;

/** A `transact` handle: a transaction's, which also takes compensation. Methods may be detached. */
export interface Transactable extends Transaction {
  /**
   * Registers `fn` to run if this transaction, or the savepoint it is called in, throws: newest
   * first, with the error. Kept when a savepoint returns; dropped when the transaction returns.
   */
  errdefer: (fn: (error: unknown) => void) => void;
  /**
   * Runs a savepoint on the same handle: on a throw, restores its staged writes, then runs the
   * fns registered since it began.
   */
  transaction: <R>(fn: (tx: Transactable) => Sync<R>) => R;
}

/** Runs the fns of `c` past `mark`, newest first, untracked; a throw is dropped (dev: logged). */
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
 * A transaction whose handle takes compensation: if `fn` throws, its staged writes are discarded,
 * then every fn `tx.errdefer` registered runs, newest first, with the error.
 */
export const transact = <R>(fn: (tx: Transactable) => Sync<R>): R => {
  let k: ReadonlySignal<unknown>[] | undefined = [];
  let v: unknown[] | undefined = [];
  // Registered fns, oldest first, made by the first errdefer; undefined once closed, as k and v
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
    // Close before publishing, including while subscribers run; the fns are dropped
    k = v = c = undefined;
    batch(() => {
      // Only tx.set adds keys, paired with values of their own type.
      for (let i = 0; i < keys.length; i++) set(keys[i] as Signal<unknown>, stagedValues[i]);
    });
    return r;
  } catch (error) {
    // After closing for publishing c is undefined: a throw from publishing runs none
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
