# Signal semantics

This is the public contract for the current signal tiers. **Must** describes required behavior
within the stated scope; **unspecified** leaves implementations free to choose. Source comments
describe implementation invariants, not additional public guarantees. Known limitations and
proposed changes are recorded in [Signal design](signal-design.md#known-limitations-and-proposed-changes).

| Capability                              | Full | Semilite | Lite | Ultralite                            |
| --------------------------------------- | ---- | -------- | ---- | ------------------------------------ |
| Signals, immediate initial subscription | Yes  | Yes      | Yes  | Yes                                  |
| Multiple independent subscriptions      | Yes  | Yes      | Yes  | No: one live subscription per signal |
| Batched, non-reentrant write delivery   | Yes  | Yes      | Yes  | No: delivery recurses synchronously  |
| Computeds, tracked effects              | Yes  | Yes      | No   | No                                   |
| Ownership, context                      | Yes  | No       | No   | No                                   |
| `trigger`, scheduled subscriptions      | Yes  | Yes      | Yes  | No                                   |
| Scheduled effects                       | Yes  | Yes      | No   | No                                   |

Compatibility means satisfying the applicable rules, not producing identical callback traces.
Semilite applies the rules for computeds, effects and subscriptions without ownership; its
differences are stated in the clauses. Ultralite is a deliberately different delivery model. A
compiler implementation must establish which rules and observable operations its supported programs
preserve; this document does not assert blanket Stage2 conformance.

## DOMAIN-01

**Supported usage — all tiers.**

Use public operations with their documented kinds and handles from the same tier and module
instance. `defer` and `provide` require a current owner. Write signals through `set`; `.v` is
readonly. `Signal<T>` is invariant in its value type. A covariant `ReadonlySignal<T>` view permits
reads and subscriptions but not writes or forced invalidation. `AnySignal<T, W>` is covariant in
the readable type `T` and contravariant in the writable type `W`, which must extend `T`. Writes
through `set` (including a transaction's `set`) must conform to `W`. When `W` is omitted it
defaults to `never`, so no replacement value is known to be safe; forced invalidation remains
available where supported. `Computed<T>` is covariant in its outcome type; `Context<T>`
is invariant in the value type it identifies. Both are opaque handles. These are type-only
capabilities, not runtime access controls. Callback receivers (`this`), private fields, object
layouts and handle allocation strategies are not contracts.

The callbacks passed to `effect`, `scheduledEffect` and `scope` return nothing or a cleanup
function; an async callback returning a promise is unsupported. Return values from `sub` and
`scheduledSub` callbacks are ignored. Values stored in signals or returned by computeds may
themselves be promises, but the runtime does not await them or track reads made by their
asynchronous continuations.

Full and semilite `computed` getters must not call `set`, `trigger`, `dispose`, `effect`, `sub`,
`computed`, `scope`, `defer`, `owner`, `within`, `provide` or `inject` (those their tier exports),
including the scheduled variants of `effect` and `sub`. `untracked` does not make those operations
valid.
This restriction is not a claim of general JavaScript purity: getters may allocate objects or
sample untracked values.

Tracking, ownership and batching cover synchronous execution only. A returned promise does not
extend those contexts or make later rejection a synchronous reactive error. Cyclic computeds,
non-converging writes and reading disposed computeds are outside the supported domain. General
creation under an already disposed owner is unsupported; LIFE-01 covers limited active-run
continuation. See the design notes for other disposal cases, counter wraparound and native
resource exhaustion. Development diagnostics may reject misuse; production
need not validate it. Diagnostic wording and thresholds are not
public guarantees.

## VAL-01

**Values and equality — all tiers.**

`signal(value)` stores the supplied value. `get(signal)` and `.v` return its current value.
`set(signal, value)` uses strict equality: an equal write changes neither stored value nor
notifications. Thus writing `-0` over `+0` retains `+0`. Function values are stored, not invoked
as updater functions. Objects are compared by identity; their contents are not observed deeply.

A differing write updates storage immediately. `NaN` differs from itself: invalidation must not
be lost, but exact NaN notification counts and deduplication are unspecified.

**Full, semilite, and lite:** `trigger(signal)` leaves the value intact and invalidates existing
direct subscribers despite equality. This force belongs to those subscribers' existing observations,
not to the source value: a newly created subscriber does not inherit an earlier trigger. Replacing
or restoring the value does not erase a still-outstanding force. A live execution replaces its
previous observations with fresh reads, or drops dependencies no longer read. A trigger during that
execution can invalidate reads already made; reading again does not erase those earlier
observations. RUN-02 still suppresses an effect's immediate self-redelivery.

Force is shallow: a computed that directly subscribes to the signal may need evaluation, but an
equal result can stop propagation to its subscribers. It does not force every transitive callback.
A trigger of a temporary value followed by restoration may therefore cause redundant direct delivery.

## OBS-01

**Synchronous dynamic tracking — full and semilite.**

An effect or computed tracks the `get` calls made by its synchronous execution. Nested tracked
executions collect their own dependencies and restore the enclosing tracking context. A new run
replaces dependencies no longer read; repeated reads must not lose a dependency.

`.v` and `untracked(fn)` do not subscribe the surrounding execution. `untracked` preserves the owner
(full), restores tracking even on a throw, and returns `fn`'s result. A nested effect still tracks
its own reads. A subscription tracks its source only; its user callback runs untracked.

## OBS-02

**Historical observations — full, semilite, and lite.**

Eligibility depends on each target's retained observations, not merely whether a source was
written. An observation records a tracked read's outcome in full, including a thrown computed
outcome, or a subscription's source value. A live execution replaces the previous execution's
observations with the reads it actually made, including an executed portion that throws
(ERR-01). A subscription observes its source before invoking its callback.

For values other than `NaN`, without `trigger` or further callback writes, restoring a source to
a subscriber's last delivered value before delivery suppresses that delivery. Subscribers
created between writes have their own histories:

```ts
const s = signal(0);
sub(s, (v) => log("A", v)); // A 0
batch(() => {
  set(s, 1);
  sub(s, (v) => log("B", v)); // B 1
  set(s, 0);
}); // B 0; A does not run again
```

On an otherwise-triggered validation, an observation is satisfied when the dependency's current
outcome matches it under COMP-01 and it has no outstanding force. Computed dependencies are
refreshed as needed before comparison. All retained observations must be satisfied to suppress
execution on that basis.

In particular, a run that reads two unequal ordinary values of one source retains an unsatisfied
history for its next check, even when its last read matches the current value. For example,
reading `s` as `0`, self-writing `1`, then reading `1` does not become current merely by keeping
the last read. A later restored write to another dependency can provoke a check and rerun that
effect. This does not prescribe a physical record per read. An unsatisfied history alone does
not create a new notification; RUN-02 can suppress the original self-invalidation.

## COMP-01

**Computed caching, consistency and outcomes — full and semilite.**

`computed(fn)` does not evaluate the getter on creation. Demand starts with an explicit read or
validation of an actually invalidated live runner, including scheduled checks and RUN-02's run
completion.
It can extend through the still-recorded computed dependencies on that path. Such dependencies
may be validated in any order, including refreshing an invalid computed before discovering
that its subscriber's next run will drop that dependency.
Validation need not use the source code's read order or stop at the first changed dependency.

This permission is bounded. A clean cache must be reused. A candidate whose observations are
all satisfied must also reuse its cache. An evaluated outcome is cached until further
invalidation; one demand does not permit arbitrary repeated evaluation. A source write alone
does not evaluate an unobserved computed without a read or demand from a subscriber's validation.
Losing the last subscriber does not discard a clean cache. RUN-02 may suppress a runner's callback
while still permitting validation of the dependencies its own write invalidated.

**Clean** means that no new invalidation requires checking the cached outcome, not that every
stored value is reflexively equal. Repeated reads of a clean computed reuse its object identity
and untracked samples even when a dependency is `NaN`. NaN does not spontaneously refresh it.
After invalidation, NaN comparisons can prevent deduplication. Restoring satisfied, unforced
observations before validation preserves the cache without reevaluation.

Computed outcomes distinguish returning a value from throwing a payload; no particular outcome
representation is required:

| Recorded and current outcomes                            | Comparison during validation                                        |
| -------------------------------------------------------- | ------------------------------------------------------------------- |
| Returned values `a`, `b`                                 | Satisfied when `a === b`, unless forced                             |
| Return versus throw, even of the same payload            | Different                                                           |
| The same cached failure read again                       | Same failure outcome; do not manufacture another                    |
| Fresh failed evaluation with a different payload (`!==`) | Different                                                           |
| Fresh failed evaluation with the same payload (`===`)    | May count as changed; repeated-failure deduplication is unspecified |

A cached failure rethrows its original payload. Equal computed outcomes suppress downstream
execution based solely on that outcome. Reads through acyclic computed graphs must be
consistent with their tracked dependencies and cached samples; this is not snapshot isolation
across writes or atomicity across imperative runners.

Permitted validation order can change when an invalid computed samples untracked state, even
when total getter counts match. Both sampling times in the
[hide/change/show example](signal-design.md#validation-demand-decisions) are permitted. This
does not permit resampling a clean cache or evaluating without the demand described above.

**Semilite:** a failed evaluation that read no dependency is not cached: nothing could invalidate
it, so each read evaluates the getter again and gets that evaluation's failure.

## RUN-01

**Initial execution and delivery boundaries — full, semilite and lite.**

`effect` and `sub`, including their scheduled variants, execute their user callback immediately
on creation. Explicit creation can therefore nest callbacks. Writes made during a callback do
not start write-driven notification inside that callback; delivery waits for its return and any
enclosing batch. A write at rest drains eligible synchronous work before returning or throwing.
Initial runner execution and full disposal also hold write-driven delivery until their
boundary ends. Semilite disposal does not: a write made by a cleanup that `dispose` runs outside
every batch and callback is delivered before that cleanup returns.

A differing write or trigger makes its existing subscribers and affected downstream targets
candidates for validation; that is not itself permission to invoke every callback. At a delivery
boundary, a live runner candidate with an unsatisfied observation requires delivery, subject to
ownership ordering, RUN-02 suppression and SCHED-01's scheduling boundary. Satisfied candidates
are skipped; disposed candidates are cancelled. Scheduled checks can submit work without a live
user callback. An invalidated computed can remain unevaluated until COMP-01 demand reaches it.
These are semantic obligations, not requirements for flags, links or queue entries.

For callbacks that return and a finite, converging cascade, the outer boundary must finish the
required synchronous validation, ordinary delivery and scheduler submissions, including work
caused by those callbacks, subject to documented limits. Completion does not imply every effect
observed the final state or that scheduled work ran. A stale observation without a new candidate
check is not permission to poll or rerun continuously.

**Ultralite:** initial execution is immediate, and each differing write invokes the current
subscriber synchronously, including recursively inside another callback. It has no delivery
queue or batching guarantee.

## RUN-02

**Self-writes — full and semilite effects; full, semilite, and lite subscriptions.**

A full or semilite effect does not execute again solely for writes reaching it during its own
execution, its preceding teardown or synchronously created children's initial execution.
Suppression must not replace its actual dependency observations with values it never read:
later external invalidation can still require a rerun.

A subscription that changes its source can receive another call after its current callback returns,
until its source stabilises. Delivery records describe values passed to callbacks, including
callbacks that throw; failure is not a negative acknowledgement requesting automatic retry.
Exact interleaving of subsequent writes and competing callbacks is unspecified.

## BATCH-01

**Batching — full, semilite, and lite.**

`batch(fn)` returns `fn`'s result. Writes are immediately readable inside the batch; ordinary
notifications wait until the outermost holding boundary ends. Nested batches do not release an
enclosing callback or batch. Calls to `sub` and `effect`, including their scheduled variants,
still execute their initial callbacks immediately.
Full and semilite computed reads inside a batch still refresh on demand.

A thrown body does not roll back writes. The batch releases its hold and delivers eligible
work on exit, including exceptional exit. If the body and delivery both throw, error selection
is unspecified. An `async` body does not hold a batch across `await`.

## OWN-01

**Ownership and explicit context — full.**

Effects, subscriptions and scopes own the computeds, runners, scopes and deferred cleanups created under
them. Signals are not owned. Effects replace their owned resources before rerunning; subscriptions retain
theirs across calls. Scope bodies execute once, untracked, and retain resources until disposal.
Their reads do not subscribe an enclosing effect; nested effects and computeds still track their
own reads.

`owner()` returns the current owner's handle (from `effect`, `sub`, their scheduled variants,
or `scope`), or `undefined` if there is no owner. `within(handle, fn)` executes untracked under
the owner identified by `handle`, restores owner and tracker on return or throw, and returns
the result.
It does not invoke `fn` for an already disposed owner and returns `undefined` instead. Neither
`within` nor a scope implicitly batches; their writes at rest can deliver immediately. The owner
dying during `within` is subject to the documented limitation.

When an invalidated descendant is eligible for synchronous delivery, invalidated reactive
ancestors are validated first. A rerunning effect can therefore dispose its old descendant
before that descendant executes. A scheduled ancestor's pending request does not freeze its
existing children or constitute a live rerun.

## LIFE-01

**Disposal and teardown — full, semilite, and lite, with full ownership rules.**

Disposing a subscription prevents further delivery to it, including queued delivery. Repeated
disposal is harmless and must not dispose a different subscription. It does not abort a
callback already executing or roll back its writes.

Full teardown visits owned children and deferred cleanups newest first, in their shared
creation order, then invokes the owner's returned cleanup. A cleanup may explicitly dispose
another node and cause nested teardown. Ordering describes when cleanup invocations begin, not
when such nested invocations finish. Each `defer` registration and each run's returned cleanup
is invoked at most once. Registering the same function more than once creates separate cleanup
obligations.

Cleanup reads do not subscribe the disposer. Cleanup runs under the rerunning effect during its
teardown, or the disposing caller's ambient owner during explicit disposal; it does not acquire
the disposed node as owner merely because that node registered it. Cleanup failures do not
prevent remaining teardown; development reports them and production suppresses them.
`dispose` can nevertheless throw an ordinary delivery error when teardown
writes cause other runners to execute at its boundary.

Disposal during an active run prevents later delivery, but that invocation may finish. Deferred
cleanups registered afterward and its returned cleanup are disposed at run completion. Full
also drains resources created by a still-running subscription callback after self-disposal, as required
by reconciliation. This does not generally permit new children under dead owners, including an
owner disposed during `within`. No immediate garbage-collection or zero-retention
guarantee is implied.

**Semilite:** nothing is owned: a runner or computed lives until it is disposed, wherever it was
created, and disposing a runner ends only that runner. Its cleanup is the function its last run
returned, invoked once, untracked, before the next run or on disposal (at run completion when the
run disposed it). A cleanup failure is not caught: it propagates to the write, batch end,
scheduler callback or `dispose` that ran the cleanup, as an ordinary callback error (ERR-01).
Disposal still completes, but a rerun that the cleanup preceded does not execute: the runner keeps
the observations of its last executed run, and a later invalidation that leaves one of them
unsatisfied runs it. `dispose(computed)` drops the computed's dependencies; reading it afterwards
is outside DOMAIN-01.

**Ultralite:** `sub` returns the signal itself as a handle to its current subscription. Disposal
is idempotent only until a new subscription is installed. Do not reuse an old handle to dispose an earlier
subscription after resubscription; independent subscription lifetimes are not provided.

## ERR-01

**Ordinary exceptions — full, semilite, and lite.**

An ordinary callback exception does not stop other eligible synchronous work from being drained;
an encountered error is then rethrown. With only one failure its payload is preserved, including
`undefined` or an explicitly thrown `RangeError`. Native stack exhaustion is a separate limit.

If a call to `effect`, `sub`, their scheduled variants or `scope` throws after creating a node,
it disposes that node and, in full, its owned resources.
Later live execution failures do not automatically dispose the runner, roll back writes or restore
the previous execution's resources. Full retains dependencies and resources from the executed
portion subject to ordinary lifecycle rules; semilite retains the dependencies. Cleanup failures
follow LIFE-01; computed failures follow COMP-01; scheduler submission must not throw (SCHED-01).

**Ultralite:** a callback error propagates directly to its caller. A failing initial callback
removes the subscription. There is no remaining queue to drain.

## SCHED-01

**Scheduler protocol and live execution — full, semilite and lite.**

A scheduler must arrange at most one invocation per accepted request, later and outside every
batch, reactive callback and computed evaluation. Repeated or stale invocation is unsupported.
Submission must perform no reactive operations. Its return value is ignored; the runtime does
not cancel a host timer or frame by its returned identifier. Progress of a live runner depends
on the scheduler eventually invoking its accepted request; the runtime provides no elapsed-time
deadline. The scheduler may abandon an outstanding request after disposal. The default scheduler
is `queueMicrotask`.

After the initial synchronous execution, successful requests coalesce pending changes. At the
callback, eligibility is checked against the last live execution, not intermediate scheduling
checks. Restoring values other than `NaN`, without forced invalidation, suppresses live execution.
Full retains the last live run's children and cleanup while pending; semilite retains its
cleanup. Disposal makes an outstanding callback inert.

During the delivery pass initiated by its callback, a scheduled runner behaves as its ordinary
effect or subscription counterpart. Further writes can therefore produce additional live executions in
that pass; this is not an exactly-once-per-frame guarantee.

Submission must not throw, even before retaining its callback. Development builds diagnose a
synchronous submission exception with its original cause. Production does not recover failed
requests; subsequent delivery is unsupported in either mode. If a custom scheduler can fail,
handle that internally and arrange an asynchronous fallback only when the failed attempt did
not retain the callback. A scheduler's returned promise is ignored, as are other return values.

A later live callback that throws follows ERR-01's partial-execution rules; it does not restore
the resources of a preceding live execution.

Forced invalidation from `trigger` survives scheduled validation, including ordinary value
replacement and restoration. It is consumed by live execution or disposal.

## CTX-01

**Owner inspection and context — full.**

`ownerOf(handle)` returns its immediate owner, including scopes, or `undefined` for a root. The
owner remains inspectable until teardown detaches the node; after detachment it is `undefined`.
Reentrant disposal can finish that detachment before an outer cleanup invocation returns.

Each `context()` key is independent. `provide(key, value)` registers on the current owner;
another `provide` there replaces the value for later lookups. `inject(key)` searches from the
current owner outward and returns the nearest registration, or `undefined` if absent. An
explicit `undefined` registration shadows an ancestor.

Lookup does not subscribe and later registration does not update earlier results. Registrations
are owned cleanup resources: an effect's registrations end before its next run, a scope's or subscription's
on disposal.
Their relative teardown position follows LIFE-01; values needed throughout child cleanup
should be registered with `provide` before creating those children.

## FREEDOM-01

**Allowed variation — all applicable tiers.**

Relative sibling order, interleaving across sources, intermediate values superseded before
delivery, and selection among competing errors are unspecified. A subscription's argument is
current when read for its invocation; it need not remain current during that invocation.
Programs with competing imperative writers can have different valid final states.

These freedoms do not waive ownership ordering, disposal, historical validation or required
delivery. Nor do they permit arbitrary extra ordinary callbacks. Exact internal getter/check
counts and validation order are constrained by COMP-01's demand and cache rules. Graph
representation, physical dependency records, callback receiver and queue layout are not portable
promises.

For rule-linked tests, characterization, implementation invariants and performance evidence,
see [Signal design](signal-design.md).
