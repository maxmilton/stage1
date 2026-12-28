# Signal design and verification

[Signal semantics](signal-semantics.md) defines the contract. This guide explains why it
takes that form, which implementation choices can change and how to check a replacement.
Each code example stands alone with the named operations imported from `stage1` or
`stage1/semilite`.

## Separate dependencies, ownership, and delivery

Start with two questions. **Which targets did the write reach? Which of those targets still
need to run?** Answering only the first reruns effects that are already current. Answering
only the second can deliver unrelated work after a suppressed self-write.

| Concept        | Information needed                                                                |
| -------------- | --------------------------------------------------------------------------------- |
| Storage        | The value a read returns now                                                      |
| Observation    | The outcome a target read and whether a force invalidated it                      |
| Invalidation   | Which existing observations a write can affect, including paths through computeds |
| Validation     | Whether demand requires refresh and whether the target's history still matches    |
| Live execution | The new observations and resources collected up to return or throw                |
| Lifetime       | Which resources a replacement or disposal must retire first                       |
| Scheduling     | Whether a request is pending and when to check the last live observations again   |

These distinctions need no particular set of fields. A source may feed many targets owned
by unrelated scopes. A nested effect owns its observations even when its parent owns its
lifetime. An equal write creates no candidate. A write that changes storage can create
many candidates and cause no callbacks.

One mismatch establishes that a candidate needs work. Skipping it as current requires
accounting for every observation. This asymmetry permits short-circuit validation. A
revision can prove that a source has stayed unchanged, but a revision change alone cannot
distinguish a restored value from a new one.

### Restoring one source

A write can restore the value a runner observed. The runner's other observations still
matter.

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

The effect writes both signals only on its first run. Restoring `s` makes the effect a
candidate. Its observation of `s` matches, but it observed `t` at `0` and `t` now holds
`1`. The second run only reads, so the next `set(s, 0)` changes nothing.

The same source can satisfy one subscriber and leave another stale. A subscription created
halfway through a batch observes the intermediate value. A final restoration can therefore
require delivery only to that new subscriber. See [OBS-02](signal-semantics.md#obs-02).

### Equality at a computed boundary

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

Comparing successive cached outputs would miss the first delivery. Even if the effect's
observation of `parity` matches, it can have a stale observation of another source.
An unrelated write cannot initiate either repair. A trigger reaches the same paths, but
forces only its direct subscribers.

An optimization can omit a runner with a single, satisfied observation after refreshing
its source on valid demand. It must also preserve other paths, outstanding force, pending
requests and future invalidations. A computed with no reader demanding it must stay lazy.
The [equal-path witness](../../test/fixtures/signal-contract.ts) checks both reasons for delivery
and the matching case after repair.

### Multiple reads in one run

Reading different values can leave different pieces of imperative output inconsistent.
The runtime cannot tell which read contributed to output. Retaining only the first read
loses the later observation after restoration. Retaining only the last loses the earlier
one after normalization. A later candidate check can repair the output, but suppression of
self-writes means no such check is guaranteed.

When only the normalized value matters, track that value explicitly.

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

The untracked read of `quantity.v` samples the raw input. The effect observes only `0`,
so restoring `0` in the batch leaves it current. Replace `quantity.v` with `get(quantity)`
and the effect observes both `-5` and `0` on its first run. The same batch now leaves
`displayed` at `[0, 0]`. The first read still matters even though only the second value
reached the display.

Two unequal ordinary observations cannot both match the same value. A single marker can
represent that fact for eligibility. Detecting the conflict still requires a second read.
A write restored between two reads of the same ordinary value adds no conflicting
observation. Any representation must also preserve source membership, force, dynamic removal,
partial execution, pending checks and the distinction between return and throw. Development
diagnostics in [task](../../src/composables/task.ts) inspect the latest read in the active
prefix, so losing that information can produce false self-write warnings.

## Validation demand decisions

A computed can be clean, invalidated but still current, or in need of evaluation. Clean reads
reuse cached identity and untracked samples. This matters even for `NaN`, which fails strict
equality against itself. After actual invalidation, validation may find a mismatch and permit
evaluation. All outcomes, including dependency-free failures, are cached.

Full and semilite currently store a successful value directly and box a fresh failure.
A computed returning `undefined` and one throwing `undefined` therefore compare differently.
Repeated reads of a cached failure reuse its box. Fresh failures with the same payload may
deduplicate under [COMP-01](signal-semantics.md#comp-01). No application can rely on the box.

### Hide/change/show witness

This example makes validation timing observable without changing the number of getter calls.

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

| Validation choice                                                             | Permitted `seen`    |
| ----------------------------------------------------------------------------- | ------------------- |
| Discover `on` changed before demanding `value`; the hidden branch drops it    | `[[0, 0], [1, 10]]` |
| Refresh the invalid, still-recorded `value` first, then discover `on` changed | `[[0, 0], [1, 0]]`  |

Both executions evaluate the getter twice. Which value the second evaluation samples depends
on validation order. A later read must reuse the resulting clean cache. Track an input when
changes to it should cause evaluation.

## Execution and lifetime

In full, rerunning an effect replaces its owned resources. An unnecessary invocation
can tear down a DOM subtree, cancel requests and recreate listeners even when the rendered
text would stay the same. A subscription keeps its resources across calls.

In semilite, nested runners have independent lifetimes. Rerunning an effect calls its
previous cleanup, if any. Nested runners keep running unless explicitly disposed. In both
tiers a subscription follows one source and can converge by writing that source.

Full checks marked ancestors before a descendant can begin write-driven execution.
Replacement can dispose an entire queued subtree. A subscription that runs first retains
that subtree. A scheduled parent's pending request also leaves its children active.
[OWN-01](signal-semantics.md#own-01) constrains delivery without ordering siblings.

During full teardown, distinguish the owner being destroyed from the ambient owner. For example,
if scope B disposes scope A, a cleanup of A can see B's context and create resources under
B. Capture needed values at registration, or enter an explicit live owner with `within`.
Simply clearing the ambient owner would silently turn nested creation into root creation.

Before an effect reruns, the effect itself is the ambient owner during cleanup. If its
returned cleanup disposes the effect, the rerun never starts. A subsequent `defer` on
that effect is unsupported and may never run.

A callback already running can outlive its handle. List reconciliation needs to finish
even if a row disposes its subscription. Full lets the callback create runners, scopes
and computeds for the remaining rows, then disposes them when the callback finishes.
See the subscription exception in [LIFE-01](signal-semantics.md#life-01).

### Disposing an owner inside `within`

In full, `within(root, fn)` runs `fn` with `root` as the current owner unless `root`
is already disposed. If `root` dies during the call, `fn` can still register cleanups
with `defer` and context values with `provide`. Each call cleans up what remains on
the disposed owner before returning or throwing, even when nested calls share it.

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

`within` restores its caller's owner before cleanup. Here both `inject` calls look up
the key on `root`. The reads differ because `provide` defers removal of `"late"` and
cleanups run newest first. The deferred read sees the value just before removal.
By the time the outer body resumes, the value is gone. Capture it inside the inner
call if needed later.

Waiting for the outermost call would give both reads `"late"`. During reconciliation
it could also leave a child subscription active across writes from later rows.
Cleaning up at each exit avoids counting active calls per owner. The outer body
can still register its own cleanup.

Full checks only the owner passed to `within`. If that owner was disposed and still
has children or deferred cleanups at exit, full reuses `dispose`. Writes take effect
immediately while delivery waits for teardown. Each registration runs at most once,
even if a cleanup calls `dispose` again.

### Repeated writes and renewed demand

When delivery is held, full and semilite reuse a signal's tracking stamp to record that its
current paths have already been marked. For W writes and F direct subscriber links, an
uninterrupted interval can take O(W + F) work at that source. Storage changes on every
differing write. The first walk still pays for reachable downstream edges and final
validation is separate.

The interval ends when a path can need another notification.

- A tracked read can add a subscriber or establish an intermediate observation.
- Validation can clear a computed's mark when its input matches. Reusing the signal's
  propagation stamp after that would let a later held write bypass the now-clean computed.
- Self-write repair can clear an effect's mark while leaving one of its observations stale.
- Semilite subscriptions read through a fixed link. They reopen propagation explicitly.

For example, start with a cached `double` of `0`. In one batch set its input to `1`, restore
`0`, then read `double`. Validation can reuse the cached `0`. Setting the input to `2` in the
same batch must invalidate `double` again so its next read returns `4`.

### What a pending request covers

An accepted request gives **one runner** a future check. It covers that runner's later
invalidations until commit. It cannot cover the computeds the runner reads. A synchronous
read, a new subscriber or an ordinary effect may need their current outcomes before the
host calls back. The commit must check the last live observations, including any later force.

For example, let a scheduled effect read a parity computed and a second signal. Change
the input from 0 to 1 and then 2. The first change requests delivery. At commit the parity
matches again, so the effect skips execution. Triggering the second signal while that same
request is pending requires delivery even though parity matches. Either way, the next
change to 3 can request a new check. See the [renewal witness](../../test/fixtures/signal-contract.ts).

This can change what a getter samples. Suppose the getter also reads a clock. An
intermediate write while a request is pending need not evaluate the getter. A synchronous
read before commit can establish a new sample, in which case the clean cache must retain
it. Sampling time is a poor substitute for a tracked input.

Full skips a requested runner during marking and direct delivery. Its request flag is
separate from the mark that gives ancestors priority, so a pending parent leaves its
children live. Semilite has no ancestors to check. It can keep the runner marked without
queuing it again. If direct delivery reaches the runner, its mode prevents another request.
Both tiers release the request before validation. After a live pass they restore the
scheduling mode even if the pass threw.

Lite queues each pending source once and keeps the scheduled subscription's last live
observation separately. Ultralite has no scheduled delivery.

## What each kind of statement protects

| Kind                     | Example                                                     | Evidence                                        |
| ------------------------ | ----------------------------------------------------------- | ----------------------------------------------- |
| Contract                 | Restoration suppresses a satisfied candidate                | Public witnesses and type tests                 |
| Implementation invariant | A cursor separates collected links from an old suffix       | Source comments and mechanism tests             |
| Quality requirement      | A walk releases popped references                           | Heap probes, complexity and size checks         |
| Characterization         | A fresh throw of the same payload currently reruns a reader | Explicitly labelled examples of allowed choices |
| Guidance                 | Use an untracked read for a temporary normalization input   | Recipes and examples                            |

A known limitation records a defect or unsupported case. Keep the reproduction narrow.
If a test uses an expected failure, perform setup outside the inverted assertion. On
resolution, replace the limitation with an ordinary regression test.

## Evidence and test classification

| Obligation                       | Start here                                                                                                                                                                          |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DOMAIN-01, VAL-01                | [Types](../../test/unit/signal-types.test.ts), [lite contract](../../test/unit/lite-contract.test.ts)                                                                                     |
| OBS-01, OBS-02, COMP-01          | [Public observations](../../test/fixtures/signal-contract.ts), [history models](../../test/unit/signal-history.test.ts)                                                                   |
| RUN-01, RUN-02, BATCH-01, ERR-01 | [Full](../../test/unit/signal.test.ts), [semilite](../../test/unit/semilite-signal.test.ts), [lite](../../test/unit/lite-signal.test.ts), [ultralite](../../test/unit/ultralite-signal.test.ts) |
| OWN-01, LIFE-01, CTX-01          | [Ownership](../../test/unit/signal.test.ts), [`within`](../../test/unit/within.test.ts), [context](../../test/unit/context.test.ts), [reconciliation](../../test/unit/reconcile.test.ts)        |
| SCHED-01                         | [Manual and host schedulers](../../test/unit/signal-scheduled.test.ts)                                                                                                                 |
| FREEDOM-01                       | [Adversarial tests and positive controls](../../test/unit/signal-adversarial.test.ts)                                                                                                  |

### Executable adversarial evidence

The [portable suite](../../test/unit/signal-portable.test.ts) runs public witnesses against
source and minified production modules. The fixtures collect results before asserting.
A mutant must transform, import and finish the scenario before its wrong result counts as
a detection. Positive controls vary permitted choices such as validation order.

The subscription witnesses separate the common value/initialisation contract from held
delivery (full, semilite, lite) and recursive delivery (ultralite). The same finite
callback-write, nested-error and handle-replacement programs have different required
observations in those two models. Cross-tier negative controls reject the other model's
observations without treating its otherwise conforming implementation as defective.
Only the held tiers run batch, force and scheduled-subscription witnesses. The
[ultralite history model](../../test/unit/ultralite-history.test.ts) uses a single-slot oracle
with recursive writes, throwing callbacks and stale-handle disposal, rather than the
held-tier model's histories and outer delivery boundaries.

The history tests model direct subscriptions under nested batches and disposal separately
from scheduled effects behind a computed. Check eligibility and reachability independently.
For instance, a stale runner must ignore an unrelated write, react on a relevant path and
suppress the next equivalent candidate once current. Checking the last step alone would
allow a runtime that never notifies.

### Assertions that preserve implementation freedom

Assert per-runner histories and required order relationships. Record cleanup starts and
returns separately under reentrant disposal. Reverse independent creation or write order
and insert unrelated readers. Verify each execution against the contract. Competing writers
can produce distinct valid final states, and equal final states can hide extra invocations.

[Mechanism tests](../../test/unit/signal-mechanisms.test.ts) inspect internal representation.
Update them when the mechanism changes. External framework suites supply comparisons,
including behavior outside Stage1's supported domain.

## Quality requirements

- Measure allocations on static reruns and branch changes. A constant-time edge unlink
  still leaves disposal proportional to dependencies, owned resources and cleanup work.
- Distinguish retained signals, dead handles, pending host callbacks, and transient traversal
  storage. Array capacity can remain after graph references are cleared. Check strong paths
  and use controlled collections after the current job, without imposing a portable deadline.
- Check deep established graphs separately from recursive first evaluation, branching
  validation and nested ownership teardown. Full uses iterative walks for established
  dependencies. Semilite can recurse through validation and branches.
- Measure a complete batch, including release and any intermediate demand. Count callbacks
  and getter evaluations independently of traversal work. Check [consumer bundles](../../test/unit/dist.test.ts)
  and [benchmark](../../bench/README.md) each affected engine and export set separately.

## Known limitations and proposed changes

The [initial review](https://github.com/maxmilton/stage1/commit/1c0864aa41ec4acc9616345739a62c8f2c6b92f8)
documented the [baseline](https://github.com/maxmilton/stage1/commit/bc9aa2547da3442d7a9274d9dc0849aef9c04736).
The IDs below track those findings and later additions.

| ID       | Current limitation                                                                                                                                                           |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| LIMIT-04 | Full and semilite reuse run IDs after 2³⁰ tracking frames. A cold source or a nested execution can leave a matching stamp that hides a needed dependency or subsequent read. |
| LIMIT-05 | A disposed computed can retain an outcome needed by old links. A retained host callback can still hold a dead runner or subscription handle.                                 |

**LIMIT-04.** A reduced identifier mask makes collisions testable. Include a new reader, a
later dependency in an active outer frame and a second read after a nested mutation.
Starting a counter near its boundary exercises the transition. Neither test is a billion-run
soak. A wider finite counter still needs a rollover argument.

**LIMIT-05.** Full and semilite clear a disposed computed's getter. If it has no subscribers,
they also clear its cached return or failure. A remaining reader may still compare that
outcome while checking a restored write to another source. Clearing it would manufacture a
mismatch. If that reader later unlinks, a retained dead handle can still hold the outcome.
Reading a disposed computed remains unsupported.

Full clears popped walk links and detaches dead siblings and ancestor runners. Lite clears
retired targets and repairs its active continuation. A retained scheduled callback is a
separate root from a retained runner handle. All three scheduled tiers create the callback in
`commitFor`, outside the scope holding the scheduler and user body. The callback reaches
them through the handle until disposal clears its body. Lite keeps the commit method on
the subscription wrapper so that the same step releases its last live value. Check emitted
consumers too. Inlining can change the scope a JavaScript engine retains.

Recovery after native stack exhaustion is best effort. Exhaustion can interrupt a mark,
leave a hold open, strand a forced value or cache a failure before tracking completes.
Application-thrown `RangeError` follows [ERR-01](signal-semantics.md#err-01).
Run the optional Chromium stack probes for lite with `bun -b playwright test -c test/v8/quality.config.js`.

### Recorded decisions

| IDs                             | Decision                                                                                                                                    |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| LIMIT-01, CHOICE-01             | Submission must succeed. A scheduler may receive the same callback for successive requests. A stale invocation can consume a newer request. |
| CHOICE-02                       | Cleanup inherits the ambient owner. Making cleanup ownerless requires a separate lifetime decision.                                         |
| CHOICE-03                       | Fresh failures currently get distinct boxes. Equal-payload deduplication remains permitted.                                                 |
| CHOICE-04, CHOICE-05, CHOICE-06 | Semilite continues after cleanup failure, holds delivery through disposal and caches dependency-free failures, as full does.                |
| LIMIT-02                        | If the owner dies during `within`, each call cleans up what remains on that owner before returning or throwing.                             |
| LIMIT-03                        | Lite preserves scheduled force across ordinary replacement and restoration.                                                                 |
| LIMIT-06                        | A restored triggering source still requires checking the target's other observations.                                                       |

## Compiled implementations

Reactive purity prohibits particular reactive operations. Side-effect freedom additionally
excludes observable effects such as logging. Referential transparency requires equivalent
observable outcomes for equivalent inputs. A getter can be side-effect free yet allocate a
new object or sample a clock. None of these labels alone proves a computed can be inlined.

For example, let `zero = computed(() => get(negative) ? -0 : +0)`. Demand both `zero` and
`computed(() => 1 / get(zero))` with `negative` false, then set it true. A cached reciprocal
can remain `Infinity`, while direct division now gives `-Infinity`. Even arithmetic fusion
needs a proof that downstream operations cannot distinguish equal inputs.

| Transformation             | Required proof and preserved observation                                                           | Distinguishing test                          |
| -------------------------- | -------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| Static dependencies        | Every reachable branch and throwing prefix observes the same inputs                                | Throw before the final read                  |
| Single subscriber          | At most one target at a time, including during replacement. Preserve all its observations.         | One effect reads both sides of a write       |
| Remove handles or scopes   | No identity, owner inspection, cleanup, context or tracking boundary escapes                       | A scope shields a parent from its reads      |
| Remove self-write handling | No writes through calls, children or cleanup can reach the active runner                           | A child's initial call writes a parent input |
| Omit exception handling    | No reachable operation can throw, including implicit conversions                                   | A getter throws `undefined`                  |
| Erase force machinery      | No accessible alias can trigger an observation                                                     | Trigger, replace and restore before commit   |
| Fuse or propagate directly | Preserve output equality, demand, identity and failure timing                                      | Signed-zero reciprocal or equal parity       |
| Share, fold or hoist       | Inputs are stable at the new site. Samples, exceptions and allocation identities are equivalent    | Two fresh objects or an untracked sample     |
| Remove dead computations   | No reachable demand, including validation of old dependencies, can expose the result or evaluation | Hide/change/show above                       |
| Remove dynamic context     | Preserve the provider and its value at each lookup, including during teardown                      | The same owner replaces its registration     |
| Remove scheduling          | Preserve observable submissions, coalescing, timing, cancellation and resource lifetimes           | Restore before a requested commit            |
| Fix delivery order         | The order satisfies every eligible ancestor and reentrant write                                    | Parent replaces an invalidated child         |

One subscriber can have several observations of the same source. Reducing the subscriber
list to one target still leaves the mixed-read case above. Likewise, knowing which owner
provides a context key can eliminate an ancestor walk, but the owner can replace the value
between lookups. Caching that value requires a separate proof.

When any proof is missing, retain the corresponding general operation. A compiler claims
equivalence only for its admitted subset and fallback paths.

## Changing the core

Identify which kind of claim changes. Write a distinguishing witness before changing an
obligation. Preserve the public tests for implementation changes and replace obsolete
mechanism checks with evidence for the new invariants. Keep experiments out of the contract
until a decision is made.

Run `bun run build` before distribution tests, then `bun -b lint`, `bun test` and
`bun run test:prod`. Include affected composables, context, scheduling and browser tests.
For documentation-only edits, compare emitted code before attributing any timing change.
