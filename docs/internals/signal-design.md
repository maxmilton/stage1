# Signal design and verification

This specification sets the implementation and verification requirements for the
Stage1 signal cores. [Signal semantics](signal-semantics.md) defines the public
contract. Conformance requires preserving all specified observations, including
those that distinguish executions with identical final signal values.

A replacement may use different algorithms and representations. Descriptions of
current mechanisms, examples, and [known limitations](#known-limitations-and-proposed-changes)
add no public guarantees.

Import the operations in each example from `stage1`. Examples without scopes
also work with `stage1/semilite`.

## Separate dependencies, ownership, and delivery

Full, semilite, and lite must distinguish **which targets a write reaches** from
**which of those targets need work**. A write can reach a runner whose observations
still match. Conversely, an effect can retain a stale observation after a suppressed
self-write. An unrelated write cannot cause that effect to run.

For a pending source, check when each subscription started. A subscription
that observed `NaN` on creation already has an unsatisfied observation, but
it needs a later invalidation before the implementation may deliver again
or request a host callback. Test this with and without an older subscriber
and with the older subscriber disposed between the write and creation.
Then verify that a later write or force reaches the new subscription.

| Concept        | What the implementation must establish                                                       |
| -------------- | -------------------------------------------------------------------------------------------- |
| Storage        | Which value a read returns now                                                               |
| Observation    | Which outcome a target observed and whether a force is outstanding                           |
| Invalidation   | Which targets a change or force reaches through recorded dependencies                        |
| Validation     | Whether a candidate's observations are satisfied, refreshing dependencies on demand          |
| Live execution | Which observations and resources the target collected up to return or throw                  |
| Lifetime       | Which resources must be retired on replacement or disposal, and in what order                |
| Scheduling     | Which runner has a pending request and when its last live observations must be checked again |

This example shows why a write can reach two subscriptions but require only
one callback, and how ownership determines their lifetimes.

The subscriptions belong to independent scopes. The subscription in `history`
observes `balance` directly. The subscription in `monitor` observes only the
computed `overdrawn`. Both receive their initial values synchronously.

```ts
import { computed, dispose, get, scope, set, signal, sub } from "stage1";

const balance = signal(20);
const amounts: number[] = [];
const flags: boolean[] = [];

const history = scope(() => {
  sub(balance, (amount) => amounts.push(amount));
});
const monitor = scope(() => {
  const overdrawn = computed(() => get(balance) < 0);
  sub(overdrawn, (flag) => flags.push(flag));
});

set(balance, 10); // amounts is [20, 10], flags is [false]
dispose(history);
set(balance, -5); // amounts is [20, 10], flags is [false, true]
dispose(monitor);
```

The diagram shows the first write, `set(balance, 10)`. Arrows point from each
source to its subscribers. Each scope encloses the resources it owns.

```mermaid
flowchart LR
    balance["balance<br/>20 → 10"]
    subgraph history["history (scope)"]
        amounts["sub(balance)<br/>Callback receives 10"]
    end
    subgraph monitor["monitor (scope)"]
        overdrawn["overdrawn (computed)<br/>false → false"]
        flags["sub(overdrawn)<br/>Callback skipped"]
    end
    balance --> amounts
    balance --> overdrawn
    overdrawn --> flags
```

Invalidation reaches both subscriptions. The amount changed, so the callback
in `history` must receive `10`. Validation reevaluates `overdrawn`, which still
returns `false`. That matches the only observation of the subscription in
`monitor`, so its callback must not run.

Disposing `history` removes only the direct subscription. The signal and
`monitor` remain live. The write of `-5` changes `overdrawn` to `true`, so only
`flags` grows. Disposing `monitor` then retires its subscription and computed.

**Validation requirement.** Under [OBS-02](signal-semantics.md#obs-02), one
unsatisfied observation establishes that a candidate needs work. Skipping a
candidate as current requires accounting for every observation. For example,
if each differing write assigns a fresh revision to its source, an unchanged
revision rules out such a write. A changed revision alone cannot distinguish
a new value from a restored one.

### Restoring one source

An effect can leave several observations stale by writing to its own dependencies.
[RUN-02](signal-semantics.md#run-02) suppresses immediate redelivery. The next
invalidation that reaches the effect must still take all those observations into
account.

```ts
const s = signal(0);
const t = signal(0);
const seen: number[][] = [];
const handle = effect(() => {
  seen.push([get(s), get(t)]);
  if (seen.length === 1) {
    set(s, 1);
    set(t, 1);
  }
});

set(s, 0); // seen is [[0, 0], [0, 1]]
set(s, 0); // equal write, no further call
dispose(handle);
```

On the first run the effect observes `[0, 0]` and leaves both signals at `1`.
Restoring `s` makes the effect a candidate. Its observation of `s` matches, but
its observation of `t` differs. The effect must run, even if it is the only
subscriber of `s`. The second `set(s, 0)` is an equal write and creates no
candidate.

A single source can also satisfy one subscription and leave another stale.
A subscription created midway through a batch observes the intermediate
value. Restoration can require delivery to that subscription alone, as in the
[two-subscription example](signal-semantics.md#obs-02).

### Equality at a computed boundary

Validation must compare the computed's current outcome with its subscriber's
observation. Comparing the two most recent cached outcomes can lose a required
delivery.

```ts
const input = signal(0);
const parity = computed(() => get(input) % 2);
const seen: number[] = [];
const handle = effect(() => {
  seen.push(get(parity));
  if (seen.length === 1) set(input, 1);
});

get(parity); // cache is 1, effect observed 0
set(input, 3); // cache is still 1, seen is [0, 1]
set(input, 5); // seen stays [0, 1]
dispose(handle);
dispose(parity);
```

The effect observed `0`. The explicit `get(parity)` establishes a cached value
of `1`. The write of `3` leaves parity at `1` but reaches a subscriber that
still observes `0`. The effect must run. The write of `5` then reaches the same
subscriber with a matching observation.

With several dependencies, a matching observation of `parity` can coexist with
a stale observation of another source. An unrelated write cannot initiate either
check. A `trigger` reaches the same paths as a differing write but forces only
direct observations of the signal.

If the runner has just one observation, a match with no outstanding force
establishes that it is current. An optimization that skips further work must
preserve demand, pending requests, and future invalidations on all paths.
The `COMP-equal-path` case in the [public contract tests](../../test/fixtures/signal-contract.ts)
checks both reasons for delivery and the matching case after delivery.

### Multiple reads in one run

One target can read different outcomes from the same source. Either read can
contribute to observable output. Keeping only the first read loses the second
when the first value is restored. Keeping only the last read loses the first
when the final value still matches. A self-write can leave such a discrepancy
in place until another invalidation reaches the target.

For example, an effect that displays only a normalized quantity can sample the
raw input without tracking it.

```ts
const quantity = signal(-5);
const displayed: number[] = [];
const handle = effect(() => {
  set(quantity, Math.max(0, quantity.v));
  displayed.push(get(quantity));
});

batch(() => {
  set(quantity, 1);
  set(quantity, 0);
});
// displayed is [0]
dispose(handle);
```

The effect reads `quantity.v` untracked and observes only `0`. The batch restores
`0`, so the effect remains current. If the first read uses `get(quantity)`, the
effect observes both `-5` and `0` during its first run. The batch then causes a
second run and `displayed` becomes `[0, 0]`.

**Representation.** Two unequal ordinary values cannot both match a single
current value. A marker can encode that conflict for validation. The target must
have read both values. A write restored between two reads of the same ordinary
value creates no conflict.

Any representation must preserve changes to the dependency set, outstanding
force, reads before a throw, pending checks, and the distinction between returns
and failures. In the current full core, the [`task` diagnostic](../../src/composables/task.ts)
checks each source's last direct observation in the active run. Including old
links or losing the latest read can produce a false self-write warning.

## Validation demand decisions

**Cache validity.** Under [COMP-01](signal-semantics.md#comp-01), a clean read
must reuse the cached outcome, including object identity, failures, and untracked
samples. Even a `NaN` dependency cannot cause spontaneous reevaluation. On demand
after invalidation, the getter runs only if validation finds an unsatisfied
observation.

**Current implementation.** Full and semilite store a returned value directly
and allocate a separate box for each fresh failure. Returning `undefined` and
throwing `undefined` therefore produce distinct outcomes. Reads of one cached
failure reuse its box, even for a thrown `NaN`. An alternative implementation
may deduplicate fresh failures whose payloads compare equal under `===`.

### Hide/change/show witness

[COMP-01](signal-semantics.md#comp-01) permits validation to check recorded
dependencies in either order. Here `value` tracks `source` and samples `sample`
untracked. The batch invalidates `value` just as the effect is about to stop
reading it.

```ts
const on = signal(true);
const source = signal(0);
const sample = signal(0);
const value = computed(() => [get(source), untracked(() => get(sample))]);
const seen: number[][] = [];
const handle = effect(() => {
  if (get(on)) seen.push(get(value));
});

batch(() => {
  set(on, false);
  set(source, 1);
});
set(sample, 10);
set(on, true);

dispose(handle);
dispose(value);
```

| At batch release                                          | When `on` becomes true again                                               | Resulting `seen`    |
| --------------------------------------------------------- | -------------------------------------------------------------------------- | ------------------- |
| Check `on` first and drop `value` without refreshing it   | Evaluate `value` with `source` at `1` and `sample` at `10`                 | `[[0, 0], [1, 10]]` |
| Refresh `value` while `sample` is still `0`, then drop it | Reuse the cached pair because changing `sample` did not invalidate `value` | `[[0, 0], [1, 0]]`  |

Both executions evaluate the getter twice. Validation order determines which
sample the second evaluation records. To make a change to `sample` invalidate
`value`, the getter would have to track it.

## Execution and lifetime

**Callback order.** Suppose a signal starts at `1`. Its only subscription writes
`2` and then `3` when it receives `1`. No other code writes to the signal.

- In full, semilite, and lite, the call for `1` finishes before the call for `3`
  begins. Both writes update storage immediately. The callback never receives `2`.
- In ultralite, each write calls the subscriber before returning. Both nested
  calls finish before the call for `1` returns. A nested failure propagates
  directly to the corresponding write.

The same distinction applies to writes to another signal. Explicit creation
can nest an initial call in every tier. Only write-driven delivery is subject
to the holds in [RUN-01](signal-semantics.md#run-01).

**Replacement.** In full, each live effect rerun retires its owned resources.
An extra invocation can remove a DOM subtree, cancel requests, and reinstall
listeners even if the rendered text stays the same. A subscription retains its
resources across calls. Semilite runs an effect's previous cleanup before
replacement, but nested runners remain independent until explicitly disposed.

**Ancestor priority.** Under [OWN-01](signal-semantics.md#own-01), an invalidated
ancestor must have its opportunity to replace a descendant before the descendant
starts write-driven execution. The current full core checks marked runner ancestors
first, skipping intervening scopes. It preserves a displaced descendant's turn
in case the ancestor stays current, retains its children, or throws without
disposing them. An actual replacement cancels work for the old subtree. A pending
scheduled request leaves that subtree live. Sibling delivery order remains
unspecified.

**Cleanup context.** The owner being torn down and the owner current during
cleanup can differ. If scope B calls `dispose` on scope A, A's cleanup can read B's
context and create resources under B. Clearing the current owner during cleanup
would turn that creation into root creation. Code that requires a particular
value can capture it at registration or use `within` to enter a live owner.

During effect replacement, the effect itself is current. If its returned cleanup
disposes it, the next body must not start. A subsequent `defer` on that disposed
effect from the returned cleanup is [unsupported](signal-semantics.md#life-01)
and may never run.

**Cleanup failures.** `reportError` can invoke global error handlers synchronously.
In production, full and semilite [try to queue a microtask](signal-semantics.md#life-01)
for each failure so those handlers cannot reenter teardown.

**Body completion.** A runner created under A can be disposed while reacting
to a write under B. If the write starts a drain under B, cleanup left over
when the body exits runs under B. If delivery starts later at the root, that
cleanup has no owner. An implementation that reuses the current owner slot
across queued runners must preserve the owner at entry to the drain. Check
the context visible during late cleanup and the lifetime of work it creates
on both return and throw.

A callback already running can outlive its handle. List reconciliation must be
able to finish even if a row disposes the subscription that is updating the list.
Full permits that callback to create runners, scopes, and computeds for the
remaining rows under the subscription. It disposes any remaining resources when
the callback exits. This exception in [LIFE-01](signal-semantics.md#life-01)
does not extend to unrelated disposed owners.

### Disposing an owner inside `within`

In full, `within(root, fn)` skips `fn` if `root` is already disposed. Otherwise
`fn` runs with `root` as the current owner. If `root` is disposed during the call,
`fn` can still register cleanups with `defer` and context values with `provide`.
Each invocation must restore its caller and drain what remains on the disposed
owner before returning or throwing.

```ts
const root = scope(() => {});
const key = context<string>();
const seen: (string | undefined)[] = [];

within(root, () => {
  within(root, () => {
    dispose(root);
    provide(key, "late");
    defer(() => {
      seen.push(inject(key));
    });
  });
  seen.push(inject(key));
});
// seen is ["late", undefined]
```

Both lookups start at `root`. Before running the deferred cleanup, the inner
call restores the outer call's owner, also `root`. The `provide` call registered
removal of `"late"` before `defer` registered the read. Teardown starts newest
first, so the read sees `"late"`. Removal completes before the outer body
resumes. Its lookup finds no registration.

Waiting for the outermost call would let both lookups see `"late"`. During
reconciliation it could also keep a child subscription active across writes
from later rows. The outer body can still register cleanup after the inner
call exits.

**Current implementation.** Full checks only the owner passed to `within`.
If that owner was disposed and still has children or deferred cleanups, full
calls `dispose` again. This requires no count of active calls per owner.
Writes take effect immediately while delivery waits for teardown. Reentrant
disposal cannot invoke the same registration twice.

### Repeated writes and renewed demand

An implementation may skip repeated propagation while every affected path
remains invalidated. It must still update storage on each differing write. If a
path becomes current or acquires a new observation, the next write must be able
to reach it.

**Current implementation.** Full and semilite normally stamp a source with
the ID of the run that read it. A held write to an observed signal replaces
that stamp with a marker indicating that existing paths have been invalidated.
Later held writes can skip the same walk until a path reopens.

For `W` differing `set` calls on a signal with `F` direct subscriber links,
work at that signal can take `O(W + F)` over an uninterrupted interval.
This excludes traversal of downstream edges, validation, callbacks, and
`trigger` operations.

The following events can end the interval.

- A tracked read can add a subscriber or record an intermediate value.
- Validation can clear a computed's mark after finding a matching input.
- Self-write handling can clear an effect's mark even though one of its
  observations is stale.
- A semilite subscription records its source through a fixed link. It explicitly
  reopens propagation because it bypasses the normal tracking step.

For example, let `double = computed(() => 2 * get(input))` cache `0` for an
input of `0`. In one batch, set the input to `1`, restore `0`, and read `double`.
Validation can reuse the cached `0` and clear the mark. If the input then changes
to `2` in the same batch, the next read of `double` must return `4`. Reusing the
earlier propagation stamp would leave the computed at `0`.

### What a pending request covers

An accepted request gives **one runner** a future check. It covers further
invalidations of that runner until commit. Its dependencies must remain available
for validation by other readers. A direct read, a new subscriber, or an ordinary
effect may demand a computed's current outcome before the host calls back.

At commit the implementation must revalidate the last live observations, including
any force incurred while the request was pending. Let `input = signal(0)`,
`other = signal(0)`, and `parity = computed(() => get(input) % 2)`. A scheduled
effect tracks only `parity` and `other`. Both writes occur at rest before the
host calls back.

```mermaid
sequenceDiagram
    participant App
    participant S as Stage1
    participant Host
    App->>S: Create scheduled effect
    S->>App: Run now (parity 0, other 0)
    App->>S: set(input, 1)
    S->>Host: Request a callback
    App->>S: set(input, 2)
    opt Force other
        App->>S: trigger(other)
    end
    Host->>S: Invoke callback
    alt No force
        S->>S: Skip the run
    else Forced
        S->>App: Run the effect
    end
```

The second write restores parity without cancelling the request. If `other` was
forced, the effect must run at commit. Otherwise both observations are satisfied
and the effect must skip the run. In either case, changing `input` to `3` after
commit can request a new check. Disposal before commit makes the callback inert.
See [SCHED-01](signal-semantics.md#sched-01) and `SCHED-renew` in the
[public contract tests](../../test/fixtures/signal-contract.ts).

Deferring validation can affect a getter that samples a clock. A write while
the request is pending need not evaluate that getter. A synchronous read before
commit can establish a new sample. Subsequent reads must preserve the sample
while the cache remains clean.

**Current implementations.** The tiers use different mechanisms to keep one
request pending while preserving the observations of the last live execution.

- [Full](../../src/signal.ts) skips a requested runner during marking and direct
  delivery. The request flag is separate from the mark used for ancestor priority.
  A pending parent therefore leaves its children eligible to run.
- [Semilite](../../src/semilite/signal.ts) has no ancestors to check. It can keep
  the requested runner marked without another queue entry. Its delivery mode
  prevents a second request if direct delivery reaches it.
- [Lite](../../src/lite/signal.ts) queues each pending source at most once. The
  scheduled subscription keeps the last value seen by user code separately from
  the value seen by its scheduling wrapper. It records force even while a request
  is pending, so ordinary writes cannot erase that force.

Full and semilite release the request before validation. After a live pass both
restore the scheduling mode even if the pass threw. [Ultralite](../../src/ultralite/signal.ts)
has no scheduled delivery.

## What each kind of statement protects

Classify each claim by what a change must preserve. Only the public contract
determines what an application can rely on across implementations.

| Kind                     | Example                                                                   | Evidence                                               |
| ------------------------ | ------------------------------------------------------------------------- | ------------------------------------------------------ |
| Contract                 | A current candidate skips delivery                                        | Public API cases and type tests                        |
| Implementation invariant | A cursor separates the links collected in this run from the unused suffix | Source comments and mechanism tests                    |
| Quality requirement      | Popping a traversal entry releases its graph references                   | Retention probes, complexity analysis, and size checks |
| Characterization         | A fresh throw of the same payload reruns an effect tracking the computed  | Tests labelled as observations of a permitted choice   |
| Guidance                 | Read the raw quantity untracked when only the normalized result matters   | Examples and recipes                                   |

A known limitation records a defect or an unsupported case. Keep its reproduction
specific to the failure. For an expected failure, perform setup outside the
inverted assertion. Once the defect is fixed, replace the expected failure with
an ordinary regression test.

## Evidence and test classification

Use the rule IDs from [Signal semantics](signal-semantics.md) to identify the
obligation under test. These suites cover complementary parts of the contract.

| Rules                            | Primary evidence                                                                                                                                                                                |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DOMAIN-01, VAL-01                | [Public types](../../test/unit/signal-types.test.ts), [shared subscription contract](../../test/unit/lite-contract.test.ts)                                                                     |
| OBS-01, OBS-02, COMP-01          | [Public observations](../../test/fixtures/signal-contract.ts), [history models](../../test/unit/signal-history.test.ts)                                                                         |
| RUN-01, RUN-02, BATCH-01, ERR-01 | [Full](../../test/unit/signal.test.ts), [semilite](../../test/unit/semilite-signal.test.ts), [lite](../../test/unit/lite-signal.test.ts), [ultralite](../../test/unit/ultralite-signal.test.ts) |
| OWN-01, LIFE-01, CTX-01          | [Ownership](../../test/unit/signal.test.ts), [`within`](../../test/unit/within.test.ts), [context](../../test/unit/context.test.ts), [reconciliation](../../test/unit/reconcile.test.ts)        |
| SCHED-01                         | [Manual and host schedulers](../../test/unit/signal-scheduled.test.ts)                                                                                                                          |
| FREEDOM-01                       | [Adversarial tests and positive controls](../../test/unit/signal-adversarial.test.ts)                                                                                                           |

### Executable adversarial evidence

A witness is a program that distinguishes a required behavior from a specific
fault. The [portable suite](../../test/unit/signal-portable.test.ts) runs the
applicable witnesses against source modules and minified production builds.
The fixtures collect observations before checking them.

A mutation test must first pass on the original core. The modified core must
build, load, and complete the scenario before a failed observation check counts
as a detection. The same witnesses must accept positive controls that vary a
permitted choice, such as validation order or selection among competing errors.

**Subscription models.** The common witnesses check storage, initial execution,
disposal, and errors. Separate witnesses exercise the same callback writes, nested
failures, and handle replacements under the two delivery models.

- Full, semilite, and lite hold write-driven delivery. Their witnesses also cover
  batching, force, and scheduled subscriptions.
- Ultralite delivers recursively and has one slot per signal. The
  [ultralite history model](../../test/unit/ultralite-history.test.ts) includes
  recursive writes, throwing callbacks, and disposal through old handles.

Cross-tier negative controls check that each set of assertions rejects the
other delivery model's results for these cases.

**History.** The [history tests](../../test/unit/signal-history.test.ts) model
direct subscriptions across nested batches and disposal separately from a
scheduled effect behind a computed. Check reachability and eligibility
independently. For example, an ordinary effect left stale by a self-write must
ignore an unrelated write, respond to a relevant invalidation that exposes the
mismatch, then skip delivery when all observations match. The last check
alone would admit an implementation that never delivers.

### Assertions that preserve implementation freedom

Assert per-runner histories and only the ordering relationships the contract
requires. For reentrant teardown, record invocation starts separately from
returns. Vary independent creation and write order, insert unrelated readers,
and check each execution against the rules. Competing writers can produce
different valid final values. Identical final values can conceal extra calls.

[Mechanism tests](../../test/unit/signal-mechanisms.test.ts) inspect internal
representation. Replace obsolete assertions when that representation changes.
External framework suites provide comparisons, including cases outside Stage1's
supported domain.

## Quality requirements

Assess the following properties separately from public conformance.

- **Allocation and disposal.** Measure allocations during stable reruns and
  branch changes. Even if unlinking one edge takes constant time, disposal
  still depends on the number of dependencies, owned resources, and the work
  performed by cleanups.
- **Retention.** Check strong references from retained signals, disposed handles,
  pending host callbacks, and traversal storage separately. An array may retain
  capacity after releasing its graph references. Run controlled collections
  after the current job. There is no portable collection deadline.
- **Stack use.** Check deep established graphs separately from recursive initial
  evaluation, branching validation, and nested ownership teardown. Full traverses
  established dependencies iteratively. Semilite can recurse during validation
  and at branches during marking.
- **Work and size.** Measure a complete batch, including intermediate demand and
  release. Count callbacks and getter evaluations separately from traversal work.
  Check [consumer bundles](../../test/unit/dist.test.ts) and
  [benchmark](../../bench/README.md) each affected engine and export set separately.

## Known limitations and proposed changes

The [initial review](https://github.com/maxmilton/stage1/commit/1c0864aa41ec4acc9616345739a62c8f2c6b92f8)
records the [baseline](https://github.com/maxmilton/stage1/commit/bc9aa2547da3442d7a9274d9dc0849aef9c04736).
The identifiers below cover those findings and subsequent decisions.

**LIMIT-04. Tracking identifier reuse.** Full and semilite reuse run IDs after
2³⁰ tracking frames. A source can retain an old stamp equal to a new run's ID.
A nested execution can also leave a stamp equal to the ID of an active outer
run. A false match can hide a required dependency or a later read of that
dependency. Both cores can therefore violate [OBS-01](signal-semantics.md#obs-01)
and [OBS-02](signal-semantics.md#obs-02).

A reduced identifier mask makes collisions reproducible. Check a new reader of a
long-idle source, a later dependency in an active outer run, and a second read
after a nested runner writes and reads the same source. Observe a failed
computed without reading its input directly. Under [COMP-01](signal-semantics.md#comp-01),
the same cached failure satisfies the observation even for a thrown `NaN`.
A fresh evaluation that throws `NaN` leaves it unsatisfied.

Starting the counter near its limit tests the transition itself. Neither
technique exercises a billion actual runs. Widening a finite counter still
requires an argument for correctness at rollover.

**LIMIT-05. Retention after disposal.** Full and semilite clear a disposed
computed's getter. If no subscribers remain at disposal, they also clear its
cached return or failure. Otherwise an existing reader can still need the
outcome to validate its old observations after a write to another source is
restored. Clearing the cache at disposal would manufacture a mismatch. If the
reader later unlinks, a retained handle to the disposed computed can still hold
that outcome. Reading a disposed computed remains unsupported.

Full clears popped traversal links and detaches disposed nodes from siblings
and ancestor runners. Lite clears retired targets and advances the traversal
cursor if the next target is disposed.

A retained host callback can still keep a disposed runner or subscription handle
reachable. Test it independently of a retained handle. All three scheduled tiers
create the host callback in `commitFor`, outside the scope holding the scheduler
and user body. The callback reaches those functions through the handle until
disposal clears the body. Lite stores the commit method on the subscription
wrapper so disposal also releases its last live value. Check emitted consumers
because inlining can change which scopes the engine retains.

**LIMIT-07. Late subscriptions to a pending NaN in lite.** In one batch,
write `NaN` to a signal that already has a subscriber, then add an ordinary
and a scheduled subscription. Without another write or force, lite can call
the new ordinary subscriber twice and submit one request for the scheduled
subscriber. [RUN-01](signal-semantics.md#run-01) requires one initial call
each and [SCHED-01](signal-semantics.md#sched-01) requires zero requests.
The same defect occurs after forcing an observed `NaN`. Disposing the old
subscriber after the invalidation leaves the source queued.

**Development cycle guard.** [`checkCycle`](../../src/dev.ts) throws when a
single drain exceeds one million attempts. Full counts runner calls, including
scheduling checks. Semilite counts pending runner candidates before validation.
Lite counts subscription callback attempts. Production builds omit the guard.

**Native stack exhaustion.** Recovery is best effort. Exhaustion can interrupt
marking, leave a hold open, strand a forced observation, or cache a failure before
tracking completes. An application-thrown `RangeError` follows
[ERR-01](signal-semantics.md#err-01). The optional Chromium stack probes for
lite run with `bun -b playwright test -c test/v8/quality.config.js`.

### Recorded decisions

| IDs                             | Decision                                                                                                                            |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| LIMIT-01, CHOICE-01             | Scheduler submission must succeed. The same callback may serve successive requests. A stale invocation can consume a newer request. |
| CHOICE-02                       | Cleanup inherits the ambient owner. Making cleanup ownerless would change resource lifetimes.                                       |
| CHOICE-03                       | Fresh failures currently have distinct boxes. Deduplication of fresh failures with equal payloads remains permitted.                |
| CHOICE-04, CHOICE-05, CHOICE-06 | Like full, semilite continues after cleanup failure, holds delivery through disposal, and caches failures with no dependencies.     |
| LIMIT-02                        | If a `within` target is disposed during the call, each invocation drains what remains on it before returning or throwing.           |
| LIMIT-03                        | Lite preserves force on scheduled subscriptions across ordinary replacement and restoration.                                        |
| LIMIT-06                        | Restoring the source that triggered validation still requires accounting for the target's other observations.                       |

## Compiled implementations

A compiler must identify the programs for which it claims equivalence and
preserve the observable behavior required by the applicable tier. If the proof
for a transformation does not cover a case, retain the general operation for
that case. The same requirements apply to fallback paths.

The restrictions on reactive operations in [DOMAIN-01](signal-semantics.md#domain-01)
do not rule out observable effects such as logging. Even a side-effect-free
getter can allocate a fresh object or sample a clock. Referential transparency
requires equivalent observable outcomes for equivalent inputs. None of these
properties alone justifies inlining a computed.

For example, let `zero = computed(() => get(negative) ? -0 : +0)` and
`inverse = computed(() => 1 / get(zero))`. Read `inverse` while `negative` is
false, then set `negative` to true. The cached reciprocal remains `Infinity`
because `+0 === -0`. Direct division by the new `get(zero)` yields `-Infinity`.
Fusing even these arithmetic operations would remove an observable equality
boundary.

| Transformation                | Required proof                                                                                         | Distinguishing case                          |
| ----------------------------- | ------------------------------------------------------------------------------------------------------ | -------------------------------------------- |
| Fix dependencies statically   | The fixed set matches the inputs observed on every branch, including prefixes ending in a throw        | The getter throws before its final read      |
| Specialize for one subscriber | The source has at most one subscriber at a time, even during replacement. All its observations survive | One effect reads both sides of a write       |
| Remove handles or scopes      | No observable identity, owner inspection, cleanup, context, or tracking boundary is lost               | A scope shields its parent from reads        |
| Remove self-write handling    | No write through calls, children, or cleanup can reach the active runner                               | A child's initial call writes a parent input |
| Omit exception handling       | No reachable operation can throw, including implicit conversions                                       | A getter throws `undefined`                  |
| Remove force handling         | No accessible alias can force an observation                                                           | Trigger, replace, and restore before commit  |
| Fuse or propagate directly    | Output equality, demand, identity, and failure timing are preserved                                    | Signed-zero reciprocal or equal parity       |
| Share, fold, or hoist         | Inputs are stable at the new site and samples, exceptions, and allocation identities are equivalent    | Two fresh objects or an untracked sample     |
| Remove dead computations      | No reachable demand, including validation of old dependencies, can expose the outcome or evaluation    | [Hide/change/show](#hidechangeshow-witness)  |
| Remove dynamic context lookup | Each lookup resolves the same provider and value, including during teardown                            | One owner replaces a provided value          |
| Remove scheduling             | Submissions, coalescing, timing, cancellation, and resource lifetimes remain observable as specified   | Restore before a requested commit            |
| Fix delivery order            | The chosen order respects ancestor priority and reentrant writes                                       | An effect replaces an invalidated child      |

One subscriber can have several observations of the same source. Likewise,
knowing which owner provides a context key may eliminate an ancestor walk, but
caching the value requires a separate proof because the owner can replace it
between lookups.

## Changing the core

1. Identify the affected tiers and rules. Before changing an obligation, write
   a witness that distinguishes the proposed behavior from the existing
   behavior. Keep experiments out of the contract until a decision is made.
2. For every implementation change, preserve the applicable public contract
   tests, including type tests, witnesses, and their controls. Update mechanism
   tests to cover any changed invariants.
   Assess [quality requirements](#quality-requirements) separately from conformance.
3. Run `bun run build` before distribution tests, then `bun -b lint`, `bun test`,
   and `bun run test:prod`. Include affected composable, context, scheduling, and
   browser tests.

For documentation-only edits, compare emitted code before attributing a timing
change to the edit.
