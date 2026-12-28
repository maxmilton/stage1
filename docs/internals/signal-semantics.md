# Signal semantics

A differing write updates storage immediately. An equal write does nothing. Delivery
depends on which invalidations reached a runner, what it observed and when it can run.

This document defines the public contract. **Must** identifies an obligation within the
supported domain. **Unspecified** leaves a choice to the implementation. See
[Signal design](signal-design.md) for the reasoning, tests and
[known limitations](signal-design.md#known-limitations-and-proposed-changes).

| Capability                                  | Full | Semilite | Lite | Ultralite |
| ------------------------------------------- | ---- | -------- | ---- | --------- |
| Signals and immediate initial subscriptions | Yes  | Yes      | Yes  | Yes       |
| Independent subscriptions per signal        | Many | Many     | Many | One       |
| Write delivery during a runner callback     | Held | Held     | Held | Recursive |
| Batches, `trigger`, scheduled subscriptions | Yes  | Yes      | Yes  | No        |
| Computeds, effects and scheduled effects    | Yes  | Yes      | No   | No        |
| Ownership, scopes and context               | Yes  | No       | No   | No        |

The [glossary](GLOSSARY.md) defines the shared terms. A **source** is a signal or computed.
A **target** is a computed or runner. A **runner** is an effect or subscription, including
its scheduled form. The rules below apply wherever the tier provides the operation, with
ultralite's separate delivery and lifetime rules stated explicitly.

## DOMAIN-01

**Supported programs.** Use public operations with the corresponding handles from the same
tier and module instance. Write signals through `set`. The `.v` property is read-only.
`provide` and `defer` require a current owner.

| Type                | Capability                                                                                      |
| ------------------- | ----------------------------------------------------------------------------------------------- |
| `Signal<T>`         | Read and write `T`. Invariant in `T`.                                                           |
| `ReadonlySignal<T>` | Read and subscribe. Covariant in `T`. No writes or forced invalidation.                         |
| `AnySignal<T, W>`   | Read `T`, write `W extends T`, trigger where supported. Covariant in `T`, contravariant in `W`. |
| `Computed<T>`       | Opaque handle, covariant in the result type.                                                    |
| `Context<T>`        | Opaque key, invariant in its value type.                                                        |

The default `W` is `never`. No replacement value is then known to be safe. The same write
bound applies to a transaction's `set`. These capabilities are checked by TypeScript.

An effect or scope body returns nothing or a cleanup function. An async body returning a
promise is unsupported. Subscription callback results are ignored. Signals and computeds
may supply promises as values. Tracking, ownership and batching cover synchronous execution
only. They end on return or throw, even when the return value is a promise. A later
rejection is outside synchronous error delivery.

Computed getters may read sources, allocate and sample untracked state. The following
restrictions apply even inside `untracked`.

- Do not write or force a signal (`set`, `trigger`).
- Do not create runners, computeds or scopes, register cleanups or dispose resources
  (`effect`, `sub`, their scheduled forms, `computed`, `scope`, `defer`, `dispose`).
- Do not enter an owner or access ambient ownership or context
  (`within`, `owner`, `provide`, `inject`).

These restrictions concern reactive operations. A getter can still have observable side
effects, such as logging. Its evaluation time can vary under [COMP-01](#comp-01).

Cyclic computeds, non-converging writes, reading a disposed computed and creation under a
dead owner outside [LIFE-01](#life-01) are unsupported. Development diagnostics may reject
misuse. Their wording and thresholds are unspecified. See the design notes for native
resource limits and tracking identifier reuse.

## VAL-01

**Storage and equality.** On every tier, `signal(value)` stores the supplied value.
`get(signal)` and `.v` return its current value. Function values are stored as supplied.
Object contents are never compared deeply.

`set(signal, value)` compares with `===`. An equal write leaves both storage and delivery
unchanged. Writing `-0` over `+0` therefore retains `+0`. A differing write replaces storage
immediately and invalidates observers. `NaN` differs from itself. Its invalidation must
survive, but exact duplicate notification counts are unspecified.

**Force.** In full, semilite and lite, `trigger(signal)` leaves storage unchanged and
invalidates existing direct observations even when the value compares equal. Force belongs
to those observations. A later subscriber starts with a fresh observation. Replacing or
restoring the value, checking eligibility or submitting a scheduler request cannot erase
outstanding force.

A live run replaces the previous run's observations. A trigger during that run can invalidate
observations already collected. Reading again in the same run leaves those earlier obligations
intact. [RUN-02](#run-02) still applies. Force is shallow. A computed may reevaluate without
forcing any observation of its own output.

## OBS-01

**Dependency locality.** In full and semilite, effects and computed getters track synchronous
`get` calls. A nested tracked execution collects its own dependencies. Returning or throwing
restores the enclosing tracking context. Repeated reads must preserve the dependency.

Reading `.v` or calling `untracked(fn)` does not subscribe the surrounding target.
`untracked` returns the result, preserves the current owner in full and restores tracking on
exit. A nested effect still tracks. A subscription observes only its chosen source. Its user
callback runs untracked.

## OBS-02

**Retained observations.** Full, semilite and lite compare each candidate with its own history.
An effect or computed retains the outcomes of its tracked reads, including computed failures.
A subscription observes its source before invoking the callback. Each live execution replaces
the previous observations with those it actually made, even if it throws partway through.
Dependencies omitted from the new execution cease to affect it.

An observation is satisfied when it has no outstanding force and its source's current outcome
matches under [VAL-01](#val-01) or [COMP-01](#comp-01). One unsatisfied observation establishes
that a candidate needs work. Skipping a candidate as current requires **all** its observations
to be satisfied. A mismatch alone cannot initiate a notification.

```ts
const s = signal(0);
const seen: string[] = [];
sub(s, (v) => seen.push(`A ${v}`));
batch(() => {
  set(s, 1);
  sub(s, (v) => seen.push(`B ${v}`));
  set(s, 0);
});
// seen is ["A 0", "B 1", "B 0"]
```

Restoring `0` satisfies A alone. The same rule applies within one execution. If an effect
reads `0`, writes `1` and reads `1`, no current value satisfies both observations. A later
invalidation can require another run even if the latest read still matches. Writing `1`
and restoring `0` **between** two reads of `0` records no observation of `1`.

## COMP-01

**Demand and caching.** In full and semilite, creating a computed never evaluates its getter.
Demand arises from a read or from checking an invalidated live runner, including scheduled
checks and run completion after a self-write. Demand can follow dependencies still recorded
on that path. A write alone cannot evaluate an unobserved computed.

On demand, distinguish three cases.

1. **No cached outcome.** Evaluate the getter and cache its return or failure.
2. **Clean cache.** Reuse the outcome, including object identity, thrown payloads and
   untracked samples. A `NaN` dependency cannot spontaneously invalidate a clean cache.
3. **Invalidated cache.** Refresh dependencies as needed to validate the computed's
   observations. If all are satisfied, reuse the outcome. Otherwise evaluate the getter
   and cache its new outcome.

Removing the last subscriber does not invalidate the cache. A getter that tracks no
dependencies keeps its first outcome, including a failure. One demand cannot justify
arbitrary repeated evaluation.

| Observed and current outcomes                      | Comparison                     |
| -------------------------------------------------- | ------------------------------ |
| Returned values                                    | Match under `===`              |
| Return and throw, even with the same payload       | Different                      |
| Same cached failure                                | Match, even for a thrown `NaN` |
| Fresh failure with a different payload under `!==` | Different                      |
| Fresh failure with the same payload under `===`    | Deduplication is unspecified   |

A failed read throws the original payload. Equal output satisfies a matching downstream
observation. It says nothing about an earlier, different observation of that computed or
about the target's other dependencies.

Reads across an acyclic computed graph must be consistent with tracked inputs, equality
boundaries and cached samples. This provides no snapshot across writes or atomicity across
imperative runners. For example, a getter can switch from returning `+0` to returning `-0`
while a downstream reciprocal retains its cached `Infinity`. The two zeros compare equal.

Validation may visit dependencies in any order, including evaluating an invalid computed
before discovering that the next run will drop it. It may continue beyond a known difference
within the admitted demand. This can change [when untracked inputs are sampled](signal-design.md#validation-demand-decisions).

## RUN-01

**Initial execution and delivery.** In full, semilite and lite, creating a runner starts its
first live execution synchronously, even inside another callback or batch. Explicit creation
can nest. A subscription whose computed source throws fails before its callback starts.

**Candidates.** A differing write or force reaches existing direct subscribers and targets
downstream through recorded computed dependencies. Each is a candidate for validation.
Even when an intermediate computed returns the same result as before, a runner can have
an unsatisfied observation of that computed or another source. An implementation may
skip any work it proves unnecessary.

**Timing.** A hold defers write-driven delivery. Writes during a runner callback update
storage immediately. Delivery waits until the callback returns or throws and any enclosing
hold ends. Batches also hold delivery. In full and semilite, explicit disposal holds
delivery through cleanup. At rest, when no hold is active, a write drains synchronous
work before returning or throwing.

**Delivery.** At the outermost delivery boundary, apply these rules together.

1. Cancel disposed runners. Give invalidated ancestors their opportunity to replace descendants
   under [OWN-01](#own-01).
2. Respect self-write suppression under [RUN-02](#run-02). Skip candidates whose observations
   are all satisfied.
3. Run eligible ordinary runners. For scheduled runners apply [SCHED-01](#sched-01).
   Submitting a request leaves live observations intact.

For a finite, converging cascade, the boundary must finish required validation, ordinary
delivery and scheduler submissions, including work caused by callbacks. Stale observations
alone do not justify polling. Completion need not leave every effect observing the final state.

**Ultralite** supports one live subscription per signal. It calls the subscriber immediately
at creation and on each differing write, including recursively inside callbacks. It has
no batch or delivery queue.

## RUN-02

**Self-writes.** A full or semilite effect suppresses immediate redelivery for writes that
reach it during its own execution, including preceding teardown and the initial calls of
runners it creates synchronously. Its history still describes what it read. A later
relevant invalidation can expose any stale observation.

A subscription in full, semilite or lite can change its source and receive another call after
returning, until the source stabilises. A callback that throws still observed its argument.
An exception alone never requests a retry.

## BATCH-01

**Nested batches.** In full, semilite and lite, `batch(fn)` returns the result of `fn`. Storage
updates immediately. Computeds refresh on demand. Initial callbacks remain synchronous.
Ordinary delivery waits for the outermost hold, including an enclosing runner or batch.

A throw releases the batch's hold without rolling back writes. The outermost boundary still
drains eligible work. If the body and delivery both throw, error selection is unspecified.
A batch ends before an async continuation resumes.

## OWN-01

**Ownership locality.** Full effects, subscriptions and scopes own the computeds, runners,
scopes and deferred cleanups created under them. Signals have independent lifetimes.
Effects replace their resources before each rerun. Subscriptions retain theirs across calls.
A scope runs once, untracked, and retains resources until disposal.

`owner()` returns the current owner or `undefined`. `within(handle, fn)` calls `fn` synchronously
under the owner identified by `handle`, untracked. It returns the result and restores the
previous owner and tracker on return or throw. If the target owner is already disposed,
`within` skips the call and returns `undefined`. Neither a scope body nor `within` implicitly
batches writes. Nested tracked executions still track.

A descendant may begin write-driven execution only once invalidated reactive ancestors have
had their required opportunity to replace it. An effect's old children cannot execute just
before that effect replaces them. A pending scheduled ancestor leaves its children live
until actual replacement. A subscription retains its children.

## LIFE-01

**Disposal.** Disposing a runner cancels future delivery, including queued work. Repeated
disposal is harmless for independent handles. An invocation already running may finish.
Disposal does not undo writes.

**Full teardown** begins cleanup of owned resources newest first, interleaving children and
deferred cleanups in reverse creation order. The owner's returned cleanup runs last. Each
registration and each returned cleanup is invoked at most once. Registering the same function
twice creates two obligations. Nested disposal can finish other teardown before the current
cleanup returns. The ordering rule concerns invocation starts.

Cleanup runs untracked under the rerunning effect during replacement or the disposing
caller's ambient owner during explicit disposal. Registering a cleanup does not make its
owner current at teardown. An active run that is disposed drains late `defer` registrations
and its returned cleanup at completion. This teardown holds delivery even when a scope
body ran at rest. An active subscription also drains late resources
created during its callback, including during reconciliation.

If a live `within` target dies during the call, each invocation restores its caller, then
drains the target's remaining children and deferred cleanups under a delivery hold, even
on a throw. An inner call finishes this work before the outer body resumes. The outer
body can still register its own cleanup. A returned function is an ordinary result.

Late `defer` and `provide` in that body are supported. New runners, scopes and computeds
under a dead owner remain unsupported outside the subscription exception. Cleanup runs
under the restored caller. Work it creates belongs to that caller and follows the caller's
lifetime rules. If both the body and delivery on release throw, the caller receives one
of the errors after synchronous work drains ([ERR-01](#err-01)). Which error propagates
is unspecified ([FREEDOM-01](#freedom-01)).

**Semilite** has independent handles. Disposing a computed drops its dependencies. Disposing
a runner ends only that runner. An effect's returned cleanup runs once, untracked, before
replacement or on disposal, including at completion after self-disposal.

In both graph tiers, cleanup failures leave remaining teardown and replacement in force.
Development logs cleanup failures. Production queues one microtask per failure to pass
the thrown value to `reportError` if available. This keeps synchronous global error
handlers out of teardown. Delivery caused by cleanup writes can still throw at the disposal
boundary. Disposal promises no collection deadline.

**Ultralite** returns the signal itself as its subscription handle. To replace a subscription,
dispose it before calling `sub` again. Disposal is idempotent only until the replacement is
installed. Disposing the old handle then stops the new subscription.

## ERR-01

**Exceptions.** In full, semilite and lite, an ordinary callback failure leaves other eligible
synchronous work to drain. The caller then receives an encountered error. A single failure
preserves its payload, including `undefined` and an application-thrown `RangeError`.
Native stack exhaustion is a separate limit.

If creation of a runner or scope throws, including from the drain before its handle returns,
dispose the new node and its owned resources. Later live failures keep the runner and the
observations and resources collected before failure, subject to ordinary lifetime rules.
They neither roll back writes nor reinstate resources from a previous run.

In ultralite, a callback failure propagates directly to its caller. A failed initial call
removes the subscription.

## SCHED-01

**Scheduled runners.** Full and semilite provide scheduled effects and subscriptions.
Lite provides scheduled subscriptions. The default scheduler is `queueMicrotask`.
A scheduling check can submit a request. The host later invokes the supplied callback
to **commit** that request, rechecking whether a live execution is still needed.

| Phase                  | Required behavior                                                                                                 |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Creation               | Run synchronously. Stay live through any drain completed before creation returns.                                 |
| Later invalidation     | Check eligibility against the last live execution. Submit one request when needed and coalesce while pending.     |
| Pending                | Keep the previous observations, cleanup and owned resources. Disposal makes the host callback inert.              |
| Host callback (commit) | Revalidate. Skip live execution only if disposed or current. Force survives ordinary replacement and restoration. |
| Live delivery          | Apply ordinary rules throughout the pass, including self-writes, teardown and partial execution on failure.       |

A pending request covers subsequent invalidations of that runner until the host calls back.
The runtime may defer further validation for it. Other readers still see current computed
outcomes. As in [COMP-01](#comp-01), an intermediate evaluation can affect an untracked
sample or object identity. Once the callback checks the runner, a later change can request
delivery again, even if restoration made the callback skip live execution.

For example, a scheduled subscription that writes its own source during creation can converge
before `scheduledSub` returns at rest. Inside a batch, creation returns before the enclosing
drain. A still-required follow-up then requests a callback. A live pass can deliver several
times. There is no once-per-frame guarantee.

**Scheduler obligations.** Invoke the callback at most once per request, later, outside
every batch, reactive callback and computed evaluation. Synchronous, repeated or stale
invocation is unsupported. Callback identity may be reused. Progress depends on eventual
invocation for a live runner. There is no elapsed-time guarantee. A disposed runner's
request may be abandoned.

**Submission and errors.** Submission must perform no reactive work and must not throw.
The runtime ignores submission results, including promises and timer IDs. It does not
cancel host work through those results. Development diagnoses a submission exception
with its cause. Continued delivery after submission failure is unsupported in either mode.
Use an asynchronous fallback only if the failed attempt did not retain the callback.

If a later live run fails, [ERR-01](#err-01) applies to the host callback. After draining
synchronous work it propagates an encountered error to its caller. The write that
requested delivery has already returned or thrown.

## CTX-01

**Owner inspection and context.** In full, `ownerOf(handle)` returns the immediate owner,
including scopes, or `undefined` for a root or detached node. Ownership remains inspectable
until teardown detaches the node. Reentrant disposal may finish detachment before an outer
cleanup returns.

Each `context()` key is independent. `provide(key, value)` registers or replaces a value on
the current owner. `inject(key)` searches outward for the nearest registration, returning
`undefined` if absent. An explicit `undefined` shadows ancestor registrations.

Lookup does not subscribe. Later registration affects subsequent lookups only. Registrations
follow the owner's cleanup order. Provide values needed throughout child teardown before
creating those children, and ensure cleanup runs with access to the intended owner.

## FREEDOM-01

**Allowed variation.** Delivery order among siblings, interleaving across sources, superseded
intermediate values, callback receivers and selection among competing errors are unspecified.
Sibling teardown still follows [LIFE-01](#life-01). A subscription observes its argument before
the call. The source can change during that call. Programs with competing writers can have
different valid final states.

These choices preserve required delivery, historical validation, ownership and cancellation.
They cannot justify extra ordinary callbacks. Getter timing and counts remain subject to
[COMP-01](#comp-01). Node layout, physical dependency records, handle allocation and queue
structure are private. A compiler must preserve the observations of its admitted programs.
See [Signal design](signal-design.md#compiled-implementations) for proof obligations.
