# Signal semantics

This specification defines the public contract for all four signal tiers.
Within the [supported domain](#domain-01), statements of behavior and **must**
clauses are requirements. **May** permits a choice. **Unspecified** leaves a
choice to the implementation. Examples illustrate the rules.
[Signal design and verification](signal-design.md) covers implementation
requirements and [known limitations](signal-design.md#known-limitations-and-proposed-changes).

Stage1 stores a changed signal value immediately. An equal write has no effect.
Whether a write causes a callback depends on which targets it reaches, what
they observed, and when delivery is permitted.

## Tiers and terminology

All tiers provide `signal`, `get`, `set`, `sub`, and `dispose`. Each subscription
starts synchronously. The tiers differ in how they deliver writes made during
a runner callback.

| Capability                                           | Full | Semilite | Lite | Ultralite |
| ---------------------------------------------------- | ---- | -------- | ---- | --------- |
| Live subscriptions per signal                        | Many | Many     | Many | One       |
| Write delivery during a runner callback              | Held | Held     | Held | Recursive |
| `batch`, `trigger`, `scheduledSub`                   | Yes  | Yes      | Yes  | No        |
| `computed`, `effect`, `untracked`, `scheduledEffect` | Yes  | Yes      | No   | No        |
| Ownership, scopes, and context                       | Yes  | No       | No   | No        |

A **source** is a signal or computed. Its **outcome** is a value or a failure.
A **runner** is an effect or subscription, including either scheduled form.
A **target** is a computed or runner. When a target observes a source, the
source is its dependency and the target is a subscriber of that source.

Each **live execution** establishes the target's **observations**, the outcomes
it read and any outstanding [force](#val-01). An **invalidation** reaches targets
through their dependencies. Each target it reaches is a **candidate** for
**validation**, which checks whether those observations are still satisfied.

**Delivery** is a live execution of a runner in response to invalidation. A
**hold** defers delivery while writes continue to update storage. See the
[glossary](GLOSSARY.md) for related terms.

## Rules (contents)

Each rule applies to the tiers that provide the operation. Ultralite has separate
rules for delivery, disposal, and exceptions.

- [DOMAIN-01](#domain-01) Supported programs
- [VAL-01](#val-01) Storage, equality, and force
- [OBS-01](#obs-01) Tracking
- [OBS-02](#obs-02) Retained observations
- [COMP-01](#comp-01) Computed demand and caching
- [RUN-01](#run-01) Initial execution and delivery
- [RUN-02](#run-02) Self-writes
- [BATCH-01](#batch-01) Nested batches
- [OWN-01](#own-01) Ownership
- [LIFE-01](#life-01) Disposal and teardown
- [CTX-01](#ctx-01) Owner inspection and context
- [ERR-01](#err-01) Exceptions
- [SCHED-01](#sched-01) Scheduled runners
- [FREEDOM-01](#freedom-01) Allowed variation

## DOMAIN-01

**Supported programs.** Callers must use each handle with the public operations
of the tier and module instance that created it. The signal property `.v` is
read-only. Use `set` to replace the value. Both `defer` and `provide` require a
current [owner](#own-01).

TypeScript enforces the following capabilities.

| Type                | Permitted operations                                                  | Variance                               |
| ------------------- | --------------------------------------------------------------------- | -------------------------------------- |
| `Signal<T>`         | Read, subscribe, write `T`, and trigger where supported               | Invariant in `T`                       |
| `ReadonlySignal<T>` | Read and subscribe only                                               | Covariant in `T`                       |
| `AnySignal<T, W>`   | Read `T`, subscribe, write `W extends T`, and trigger where supported | Covariant in `T`, contravariant in `W` |
| `Computed<T>`       | Read, subscribe, or dispose. Full also supports `ownerOf`             | Covariant in `T`                       |
| `Context<T>`        | Provide and look up values with an opaque key                         | Invariant in `T`                       |

For `AnySignal`, `T` defaults to `unknown` and `W` to `never`. With `W = never`,
no replacement value is known to be safe. A transaction's `set` has the same write
bound as the tier's `set`.

**Synchronous extent.** An effect or scope body must return nothing or a cleanup
function. Returning a promise is unsupported. Stage1 ignores a subscription
callback's result. Signals and computeds may hold promises.

Tracking, ownership, and batching apply only to synchronous execution. Stage1
restores the enclosing state when the call returns or throws, even if it returns
a promise. A later rejection is outside [synchronous error delivery](#err-01).

**Computed getters.** A getter may read sources, allocate values, and sample untracked
state. Even inside `untracked`, the getter must not perform any of these operations.

- Write or force a signal with `set` or `trigger`.
- Create a runner, computed, or scope, register a cleanup, or dispose a resource.
- Enter an owner or access the current owner or context through `within`, `owner`,
  `provide`, or `inject`.

These restrictions apply to reactive operations. Other effects such as logging can
reveal the evaluation time permitted by [COMP-01](#comp-01).

**Limits.** Computed cycles, non-converging writes, and reads of a disposed computed
are unsupported. Creating resources or calling `defer` or `provide` under a
disposed owner is unsupported except as specified in [LIFE-01](#life-01).
Development builds may diagnose misuse. Diagnostic wording and thresholds are
unspecified. The [implementation limits](signal-design.md#known-limitations-and-proposed-changes)
include native stack exhaustion and reuse of tracking identifiers.

## VAL-01

**Storage and equality.** `signal(value)` stores the supplied value. `get(signal)`
and `signal.v` return the current value. Stage1 stores functions without invoking
them and compares objects by identity.

`set(signal, value)` compares the stored and supplied values with `===`.

- If equal, it preserves the stored value and leaves delivery unchanged. Writing
  `-0` over `+0` therefore preserves `+0`.
- Otherwise it replaces the value immediately and invalidates subscribers. A write
  of `NaN` over `NaN` must invalidate existing subscribers. The number of duplicate
  notifications for eligible `NaN` observations is unspecified. A mismatch
  with `NaN` alone cannot establish [eligibility](#run-01).

**Force.** In full, semilite, and lite, `trigger(signal)` invalidates existing direct
observations without changing storage. Each forced observation remains unsatisfied
even if the value is replaced and restored. Neither validation nor submission of
a scheduler request consumes the force. A new subscriber starts unforced.

A live execution replaces the target's previous observations. During that
execution, `trigger(s)` forces the target's earlier direct observations of `s`.
Reading `s` again in the same execution cannot cancel the force.
[Self-write suppression](#run-02) still applies.

Force is shallow. A forced input can require a computed to reevaluate. Observations
of its output still compare under [COMP-01](#comp-01).

## OBS-01

**Tracking.** In full and semilite, `get(source)` in an effect or computed getter
records the source's outcome for the current target, even when the read throws.
A nested tracked execution collects its own dependencies. On return or throw,
tracking resumes for the enclosing target. Repeated reads must preserve the
dependency.

Reading `signal.v` never establishes a dependency. `untracked(fn)` suspends
tracking for the enclosing target, returns the result of `fn`, and restores tracking
on return or throw. It preserves the current owner in full. An effect created
inside `untracked` still tracks its own reads.

A subscription observes only the source passed to `sub` or `scheduledSub`.
Its user callback runs untracked.

## OBS-02

**Retained observations.** In full, semilite, and lite, validation compares each
candidate with its own observations. An effect or computed retains the outcomes
of its tracked reads. A subscription records its source's outcome before calling
the callback or propagating a computed failure.

Each live execution replaces the previous observations with those made up to
return or throw. A dependency omitted from that execution ceases to affect the
target. Validation alone leaves the target's observations intact.

An observation is **satisfied** if it has no outstanding force and its source's
current outcome matches the observed outcome under [VAL-01](#val-01) or
[COMP-01](#comp-01). A candidate is current if and only if **all** its observations
are satisfied. One unsatisfied observation establishes that a candidate needs
work. A mismatch alone cannot initiate delivery.

For example, two subscriptions to the same signal can observe different values.
The following program uses the exports of full, semilite, or lite.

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

Restoring `0` satisfies A. B observed `1` on creation and must receive `0` at
batch exit.

The same rule applies to multiple reads in one execution. If an effect reads
`0`, writes `1`, and reads `1`, no single value satisfies both observations.
A later invalidation can require delivery even when the last read still matches.
Writing `1` and restoring `0` between two reads of `0` creates no observation of `1`.

## COMP-01

**Demand and caching.** In full and semilite, `computed(fn)` creates an opaque handle
without evaluating `fn`. Demand arises from a read or from checking an invalidated
live runner. Checks include scheduling checks, scheduled commits, and completion of
a run after a self-write. Demand may follow the dependencies still recorded on
that path. A write alone cannot evaluate an unobserved computed.

On demand, the cache state determines whether the getter runs.

| Cache state    | Required behavior                                                                                                                    |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| No outcome yet | Evaluate the getter and cache its return or failure.                                                                                 |
| Clean          | Reuse the cached outcome.                                                                                                            |
| Invalidated    | Refresh dependencies as needed. Reuse the outcome if all observations are satisfied. Otherwise reevaluate and cache the new outcome. |

Cache reuse preserves object identity, thrown payloads, and untracked samples.
Neither a `NaN` dependency nor removal of the last subscriber invalidates a clean
cache. Reevaluation requires a new invalidation. A getter with no tracked
dependencies retains its first outcome, including a failure.

**Outcome comparison.** A failed read throws the original payload. Validation
compares the current outcome with the subscriber's own observation.

| Observed and current outcomes                             | Match                                   |
| --------------------------------------------------------- | --------------------------------------- |
| Two returns                                               | If the values compare equal under `===` |
| A return and a failure                                    | Never, even with the same payload       |
| The same cached failure                                   | Always, including a thrown `NaN`        |
| Two evaluations throw payloads `a` and `b` with `a !== b` | Never                                   |
| Two evaluations throw payloads `a` and `b` with `a === b` | Unspecified                             |

A matching output satisfies that observation. Other observations of the same
computed or of other sources still count under [OBS-02](#obs-02).

**Consistency.** Reads across an acyclic computed graph must respect tracked
inputs, outcome comparisons, and cached samples. For example, a computed can
switch from returning `+0` to returning `-0` while a downstream reciprocal retains
its cached `Infinity`. The two zeros compare equal. Reads provide no snapshot
across writes and no atomicity across imperative runners.

Within the permitted demand, validation may visit dependencies in any order
and continue after finding a mismatch. It may refresh a recorded computed
before discovering that the next run will drop it. This choice can affect
[when a getter samples untracked state](signal-design.md#validation-demand-decisions).

## RUN-01

**Initial execution.** Creating a runner starts its first live execution synchronously,
including inside a batch or another callback. Explicit creation can therefore nest.
A subscription reads its source and passes the value to the callback. If a computed
source throws, the subscription propagates the failure without invoking the callback.

**Ultralite delivery.** A signal supports one live subscription. Each differing
write stores the value and immediately calls the subscriber, if present. A write
inside a callback can reenter it before `set` returns. Ultralite has no batch or
delivery queue.

**Full, semilite, and lite delivery.** A differing write or force makes existing
direct subscribers candidates for validation. In full and semilite, invalidation
also reaches targets downstream through recorded computed dependencies. An
intermediate computed can return the same result as before while a downstream
target still has an unsatisfied observation.

An invalidation reaches only dependencies established by the time it occurs.
A subscription created after a write or force gets its synchronous initial
call. That earlier invalidation cannot cause another call or a scheduler
submission, even if the source holds `NaN` and delivery is still pending.

A runner callback holds write-driven delivery until it returns or throws. A
[batch](#batch-01) also holds delivery. In full and semilite, explicit disposal
holds delivery through cleanup. Calling `scope`, `within`, or `untracked` does
not itself introduce a hold. At rest, with no hold in effect, a write drains
synchronous work before returning or throwing. Inside a hold, that work waits
for the outermost hold to end.

**Delivery boundary.** In full, semilite, and lite, the outermost boundary must
drain pending work, including work caused by callbacks. The following rules
apply to each candidate runner.

1. Exclude disposed runners. In full, give invalidated ancestors their opportunity
   to replace descendants under [OWN-01](#own-01).
2. Apply [self-write suppression](#run-02). Skip candidates whose observations
   are all satisfied under [OBS-02](#obs-02).
3. Run eligible ordinary runners. For scheduled runners, apply [SCHED-01](#sched-01).

For a finite, converging cascade, the drain must complete all required validation,
ordinary delivery, and scheduler submissions. In development builds, the
[cycle guard](signal-design.md#known-limitations-and-proposed-changes) may
interrupt even a finite cascade.

The implementation may omit work it proves unnecessary. Stale observations alone
cannot justify polling. An effect can finish the cascade with observations that
differ from the final state.

## RUN-02

**Effect self-writes.** In full and semilite, an invalidation that reaches an
effect during its own execution cannot by itself cause immediate redelivery.
This includes writes during the preceding teardown and the initial calls of
runners created synchronously by the effect. The effect retains what it actually
read. A later invalidation that reaches the effect can expose a stale observation,
even if the source that caused the invalidation has returned to its observed
value. [OBS-02](#obs-02) applies to the entire execution.

**Subscription self-writes.** In full, semilite, and lite, a subscription that
writes its own source can receive another call after the callback exits. Delivery
continues as required by [RUN-01](#run-01) until the writes settle. The subscription
has observed its argument even if the callback throws. A throw alone never requests
a retry. Ultralite applies its recursive delivery rule to self-writes.

## BATCH-01

**Nested batches.** In full, semilite, and lite, `batch(fn)` calls `fn` synchronously
and returns its result on success. Storage changes immediately, computeds refresh
on demand, and initial runner calls remain synchronous. A nested batch releases
only its own hold. Delivery waits for the outermost hold, including an enclosing
runner callback.

If `fn` throws, the batch releases its hold without rolling back writes. The
outermost boundary still drains eligible work. If both the body and delivery
throw, [ERR-01](#err-01) applies. A batch ends before an async continuation resumes.

## OWN-01

**Ownership.** In full, an effect, subscription, or scope becomes the current
owner while its body runs. It owns the computeds, runners, scopes, and deferred
cleanups created under it. Signals have independent lifetimes. `owner()` returns
the current owner or `undefined`. `defer(fn)` registers a cleanup on that owner.

| Owner        | Body                              | Lifetime of owned resources   |
| ------------ | --------------------------------- | ----------------------------- |
| Effect       | Tracks reads on each live run     | Until replacement or disposal |
| Subscription | Calls the user callback untracked | Across calls until disposal   |
| Scope        | Runs once, untracked              | Until disposal                |

An effect tears down its previous resources before each live rerun. A pending
scheduled request leaves them in place. If teardown disposes the effect, the
next body does not start.

**Entering an owner.** `within(handle, fn)` accepts an effect, subscription, or scope
handle. If the owner is already disposed, `within` returns `undefined` without
calling `fn`. Otherwise it calls `fn` synchronously and untracked under that owner,
returns its result, and restores the caller's owner and tracking state on return
or throw. A function returned by `fn` is an ordinary result. [LIFE-01](#life-01)
governs disposal during the call.

Neither `scope(fn)` nor `within(handle, fn)` implicitly batches writes. Nested
tracked executions still collect their own dependencies.

**Ancestor priority.** Before a descendant begins write-driven execution, each
invalidated runner above it in the ownership tree must have its opportunity to
replace it. If an effect reruns, its old children cannot run just before that
replacement. A subscription retains its children. A scheduled ancestor with a
pending request leaves its children live until actual replacement or disposal.

## LIFE-01

**Disposal.** `dispose(handle)` cancels future delivery to the disposed runner,
including queued work. An invocation already in progress may finish. Disposal
preserves writes and imposes no deadline for garbage collection.

Full, semilite, and lite provide independent handles. Disposing an old handle
cannot cancel an independently owned replacement subscription. In full,
repeated disposal can finish pending teardown or drain newly registered
resources, including a replacement owned by a disposed subscription. Once
teardown is complete, further disposal has no effect unless new work was
registered.

In ultralite, `sub` returns the signal itself as the handle. Callers must dispose
the current subscription before installing another. Disposing an old handle
after replacement stops the new subscription.

**Full teardown.** When an owner is disposed or an effect replaces its resources,
it disposes children and invokes deferred cleanups in a single sequence, newest
first. The owner's returned cleanup runs last. Each registration and each returned
cleanup runs at most once, even across repeated calls to `dispose`. Registering
the same function twice creates two obligations.

The ordering constraint applies to the start of each invocation. A cleanup can
call `dispose` recursively and finish other teardown before it returns. Cleanup
runs untracked. The owner current during cleanup depends on what initiated it.

| Cause                                                   | Current owner during cleanup        |
| ------------------------------------------------------- | ----------------------------------- |
| Effect replacement                                      | The rerunning effect                |
| Explicit disposal                                       | The caller's current owner, if any  |
| Completion of a disposed body on its initial call       | The restored caller's owner, if any |
| Completion of a disposed body during delivery           | The owner at drain entry, if any    |
| Completion of a `within` call whose target was disposed | The restored caller's owner, if any |

**Disposal during an active body in full.** If an effect, subscription, or scope
is disposed while its body runs, the body may still call `defer` and `provide`.
On return or throw, Stage1 restores the enclosing owner before draining the
remaining registrations and any returned cleanup. This teardown holds delivery
even when a scope body ran at rest.

For write-driven delivery, the enclosing owner is the one current when the
synchronous drain began, including a drain started by a scheduled commit.
An earlier runner in the same drain cannot supply that owner. Work created
during this teardown follows the restored owner's lifetime.

An active subscription may finish creating runners, scopes, and computeds under
itself after disposal, for example while reconciling list rows. It disposes the
remaining resources when its callback exits. Outside this exception, creating
runners, scopes, or computeds under a disposed owner is unsupported.

An effect's returned cleanup is outside its body. If the cleanup disposes the
effect during replacement, a subsequent `defer` or `provide` on that disposed
effect from the cleanup is unsupported.

**Disposal during `within`.** If the target was live on entry and is disposed
during the call, the body may still use `defer` and `provide`. Calling `dispose`
again on the same target drains any new registrations immediately. If that call
releases the outermost hold, delivery caused by cleanup writes can throw before
the body finishes.

Each such `within` invocation must complete the following steps on return or throw.

1. Restore the caller's owner and tracking state.
2. Under a delivery hold, drain the target's remaining children and deferred
   cleanups.
3. Release the hold. If it was the outermost hold, drain synchronous work before
   returning or propagating an error.

For nested calls on the same target, the inner call completes these steps
before control returns to the outer body. If the inner call throws, the outer
body may catch the error and continue. Otherwise the error propagates through
the outer call's own exit steps. The outer body may still register cleanup.

Work created by a cleanup in step 2 belongs to the restored caller's owner,
if any, and follows that owner's lifetime rules. If the body and delivery on
release both throw, the caller receives one of the errors under [ERR-01](#err-01).

**Semilite.** Disposing a runner ends only that runner. Nested runners have
independent lifetimes. An effect's returned cleanup runs once, untracked, before
replacement or on disposal. If the effect is disposed during its body, a cleanup
returned by that body runs at completion.

**Computed disposal.** In full and semilite, disposing a computed disconnects it
from its dependencies. Reading it after disposal is unsupported.

**Cleanup failures.** In full and semilite, a cleanup failure does not interrupt
teardown or prevent replacement. Development builds log the failure. Production
builds attempt to queue one microtask per failure to pass the thrown value to
`reportError`. If the host lacks the required APIs or queuing fails, the failure
goes unreported. Delivery caused by cleanup writes can still throw when the
outermost hold ends.

## CTX-01

**Owner inspection.** In full, `ownerOf(handle)` returns the immediate owner of
a runner, scope, or computed, including an intervening scope. It returns `undefined`
for a root or detached node. Ownership remains visible during teardown until
detachment. Reentrant disposal can detach the node before an outer cleanup returns.

**Context.** Each `context()` call creates an independent key. `provide(key, value)`
registers or replaces the value for that key on the current owner.

`inject(key)` searches from the current owner outward and returns the nearest
registered value. It returns `undefined` if no registration exists. An explicit
`undefined` shadows registrations on ancestors. Lookup establishes no dependency.
A new or replacement value affects subsequent lookups only.

Removal follows the owner's cleanup order. Replacing a value preserves the
registration's position in that order. A child's cleanup can see the registration
only if it still exists and is reachable from the [owner current during cleanup](#life-01).
Providing the value before creating the child ensures the child's teardown
starts before removal.

## ERR-01

**Synchronous failures.** In full, semilite, and lite, if a runner throws during
delivery, Stage1 drains the remaining eligible synchronous work before propagating
an encountered error to the caller at the delivery boundary. A single failure
propagates its original payload, including `undefined` or an application-thrown
`RangeError`. If multiple errors compete, which one propagates is unspecified.
[Native stack exhaustion](signal-design.md#known-limitations-and-proposed-changes)
is a separate limit.

**Creation in full, semilite, and lite.** If creating a runner or scope throws,
the implementation must dispose the new node and its owned resources. This
includes failure during a synchronous drain before creation returns the handle.

If a subscription's initial callback writes its source and then throws, Stage1
disposes the subscription before the write can call it again. The write still
reaches other eligible runners at the outermost delivery boundary.

**Later execution.** A failure alone leaves the runner live. Observations and
resources collected before the throw remain subject to their ordinary lifetime
rules. Failure neither rolls back writes nor reinstates resources retired before
the run. [LIFE-01](#life-01) governs cleanup failures.

**Ultralite.** A callback failure propagates directly to the caller, including
the caller of a nested `set`. If the initial call throws, `sub` clears the signal's
subscription slot, including any replacement installed by that call. A later
failure alone does not remove the subscription.

## SCHED-01

**Scheduled runners.** Full and semilite provide `scheduledEffect(fn, schedule?)`
and `scheduledSub(source, fn, schedule?)`. Lite provides `scheduledSub`. The
default scheduler is `queueMicrotask`.

A **scheduling check** determines whether a runner needs a host callback.
Only a [candidate](#run-01) with an unsatisfied observation may request one.
Stage1 submits a request by calling `schedule(run)`. A **commit** begins when
the host invokes `run`. Each request covers one runner.

| Phase              | Required behavior                                                                                                                   |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| Creation           | Start synchronously. Apply ordinary delivery rules through any drain before the creation call returns.                              |
| Later invalidation | Check eligibility against the last live execution. Submit one request if needed and none is pending.                                |
| Pending            | Coalesce further invalidations. Retain the live observations, cleanup, and owned resources. Disposal makes the host callback inert. |
| Commit             | Consume the request and revalidate. Skip live execution if disposed or current. Otherwise start a live pass.                        |
| Live pass          | Apply ordinary delivery rules throughout the drain, including self-writes, teardown, and partial execution on failure.              |

While a request is pending, the implementation may defer further validation for
that runner. Other readers can still demand current computed outcomes. Intermediate
evaluations can affect untracked samples and object identity under [COMP-01](#comp-01).
An outstanding force survives replacement and restoration of the signal value.
After commit, a later change can request another check even if restoration caused
the previous commit to skip delivery.

For example, a scheduled subscription that writes its source during its initial
call can receive a follow-up call before `scheduledSub` returns at rest. Inside a
batch, `scheduledSub` returns before the enclosing drain. A still-required
follow-up then requests a host callback. A single live pass can deliver several
times. There is no once-per-frame guarantee.

**Scheduler obligations.** Submission must not throw or perform reactive work.
The scheduler must invoke `run` at most once per request, later, outside every
batch, reactive callback, and computed evaluation. Callback identity may be reused.
Synchronous, repeated, and stale invocations are unsupported. Progress for a live
runner depends on eventual invocation. There is no elapsed-time guarantee.
The scheduler may abandon a disposed runner's request.

Stage1 ignores arguments passed to `run` and the scheduler's return value, including
promises and timer IDs. It does not use the result to cancel host work. Development
builds diagnose a submission exception with its cause. Continued delivery after
submission failure is unsupported in both modes. A scheduler may use an asynchronous
fallback only if the failed attempt did not retain the callback.

**Computed failures.** A scheduling check or commit can refresh a computed
whose getter throws. Validation compares the cached failure as an outcome under
[COMP-01](#comp-01). The check itself does not propagate the getter's error.
If a live subscription then reads that failure, the read throws before its
callback starts. The subscription can observe a later recovery.

**Delivery errors.** A failure in a later live pass propagates to the caller of
`run` after synchronous work drains under [ERR-01](#err-01). The write that
requested delivery has already returned or thrown.

## FREEDOM-01

**Allowed variation.** Subject to the preceding rules, sibling delivery order,
interleaving across sources, which superseded intermediate values are delivered,
callback receivers, and the choice among competing errors are unspecified.
Sibling teardown still follows [LIFE-01](#life-01).

A subscription observes its argument before the call. Its source can change
during the call. Competing writers can produce different valid final states.

An implementation must preserve required delivery, observation history, ownership,
and cancellation. The permitted choices cannot justify extra ordinary callbacks.
Getter timing and counts remain subject to [COMP-01](#comp-01). Node layout,
dependency records, handle allocation, and queue structure are private. A compiler
must preserve the required observations of every program it accepts. See the
[proof obligations for compiled implementations](signal-design.md#compiled-implementations).
