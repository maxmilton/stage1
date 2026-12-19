# Signal design and verification

[Signal semantics](signal-semantics.md) defines the contract. This guide explains why it
takes that form, which implementation choices can change and how to check a replacement.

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

For an eligible live candidate, one mismatch proves that work is required. To skip it as
current, account for every observation. This asymmetry permits short-circuit validation,
sharing and pruning. It also explains why replacing observation history with a revision
counter loses information.

### Restoring one source

Suppose an effect reads `s = 0` and `t = 0`, then writes both to `1`. The effect does not
immediately rerun. A later `set(s, 0)` reaches the effect. Its observation of `s` matches,
but its observation of `t` still requires a run. A second `set(s, 0)` changes nothing.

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
The [equal-path witness](../test/fixtures/signal-contract.ts) checks both reasons for delivery
and the matching case after repair.

### Multiple reads in one run

Reading different values can leave different pieces of imperative output inconsistent.
The runtime cannot tell which read contributed to output. Retaining only the first read
loses the later observation after restoration. Retaining only the last loses the earlier
one after normalization. A later candidate check can repair the output, but suppression of
self-writes means no such check is guaranteed.

When only the normalized value matters, track that value explicitly.

```ts
effect(() => {
  set(quantity, Math.max(0, quantity.v));
  updateInput(get(quantity));
});
```

Here `quantity.v` samples the intermediate input. Replacing it with `get(quantity)` also
retains the negative value. The next relevant check would then find an unsatisfied history
even after restoring another input.

Two unequal ordinary observations cannot both match the same value. A single marker can
represent that fact for eligibility. Detecting the conflict still costs work. It requires
evidence of a second read, since a write followed by restoration between reads creates no
conflict. Any representation must also preserve source membership, force, dynamic removal,
partial execution, pending checks and the distinction between return and throw. Development
diagnostics in [task](../src/composables/task.ts) inspect the latest read in the active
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

An effect rebuilds a resource scope. An unnecessary invocation can tear down a DOM subtree,
cancel requests and recreate listeners even when the rendered text would stay the same.
A subscription retains resources and follows one source. Its callback can converge by
writing that source. These costs and lifetimes make firing every candidate a poor shortcut.

Full checks marked ancestors before a descendant can begin write-driven execution.
Replacement can dispose an entire queued subtree. A subscription that runs first retains
that subtree. A scheduled parent's pending request also leaves its children active.
[OWN-01](signal-semantics.md#own-01) constrains this relationship without ordering siblings.

During teardown, distinguish the owner being destroyed from the ambient owner. For example,
if scope B disposes scope A, a cleanup of A can see B's context and create resources under
B. Capture needed values at registration, or enter an explicit live owner with `within`.
Simply clearing the ambient owner would silently turn nested creation into root creation.

A callback already running can outlive its handle. Reconciliation needs to finish even if
a row disposes its subscription. Full drains the subscription's late resources at completion.
The same guarantee does not extend to arbitrary `within` bodies. A proposed execution lease
would need to identify the completion boundary for nested calls, drain late work on a throw
and keep dead runners disconnected throughout. See LIMIT-02.

### Repeated writes and renewed demand

When delivery is held, full and semilite reuse a signal's tracking stamp to record that its
current paths have already been marked. For W writes and F direct subscribers, an uninterrupted
interval can take O(W + F) work at that source. Storage changes on every differing write.
The first walk still pays for reachable downstream edges and final validation is separate.

The interval ends when a path can need another notification.

- A tracked read can add a subscriber or establish an intermediate observation.
- A matching comparison may have left a computed clean. A later write must invalidate it again.
- Self-write repair can clear an effect's mark while leaving one of its observations stale.
- Semilite subscriptions read through a fixed link. They reopen propagation explicitly.

### What a pending request covers

An accepted request gives **one runner** a future check. When a signal changes again, its
computeds must still become invalid. A synchronous read, a new subscriber or an ordinary
effect may demand their current values before the host calls back. The scheduled runner
can wait. Its commit must check the original live observations, including any later force.

For example, let a scheduled effect read a parity computed and a second signal. Change
the input from 0 to 1 and then 2. The first change requests delivery. At commit the parity
matches again, so the effect skips execution. Triggering the second signal while that same
request is pending requires delivery even though parity matches. Either way, the next
change to 3 can request a new check. See the [renewal witness](../test/fixtures/signal-contract.ts).

This can change what a getter samples. Suppose the getter also reads a clock. An
intermediate write while a request is pending need not evaluate the getter. A synchronous
read before commit can establish a new sample, in which case the clean cache must retain
it. Sampling time is a poor substitute for a tracked input.

Full excludes a requested runner from both the direct delivery shortcut and the queue.
The request is separate from the mark used to give ancestors priority. A pending parent
still owns live children. Semilite has no ancestors to check, so it can hold a runner's
mark while the host owes it a turn. Its direct path also checks the runner's mode. In
both implementations the commit releases the request before validation, then restores
the scheduling mode even if the live pass throws.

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
| DOMAIN-01, VAL-01                | [Types](../test/unit/signal-types.test.ts), [lite contract](../test/unit/lite-contract.test.ts)                                                                                     |
| OBS-01, OBS-02, COMP-01          | [Public observations](../test/fixtures/signal-contract.ts), [history models](../test/unit/signal-history.test.ts)                                                                   |
| RUN-01, RUN-02, BATCH-01, ERR-01 | [Full](../test/unit/signal.test.ts), [semilite](../test/unit/semilite-signal.test.ts), [lite](../test/unit/lite-signal.test.ts), [ultralite](../test/unit/ultralite-signal.test.ts) |
| OWN-01, LIFE-01, CTX-01          | [Ownership](../test/unit/signal.test.ts), [context](../test/unit/context.test.ts), [reconciliation](../test/unit/reconcile.test.ts)                                                 |
| SCHED-01                         | [Manual and host schedulers](../test/unit/signal-scheduled.test.ts)                                                                                                                 |
| FREEDOM-01                       | [Adversarial tests and positive controls](../test/unit/signal-adversarial.test.ts)                                                                                                  |

### Executable adversarial evidence

The [portable suite](../test/unit/signal-portable.test.ts) runs public witnesses against
source and minified production modules. The fixtures collect results before asserting.
A mutant must transform, import and finish the scenario before its wrong result counts as
a detection. Positive controls vary permitted choices such as validation order.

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

[Mechanism tests](../test/unit/signal-mechanisms.test.ts) inspect internal representation.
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
  and getter evaluations independently of traversal work. Check [consumer bundles](../test/unit/dist.test.ts)
  and [benchmark](../bench/README.md) each affected engine and export set separately.

## Known limitations and proposed changes

These IDs preserve the history of the [initial review](https://github.com/maxmilton/stage1/commit/bc9aa2547da3442d7a9274d9dc0849aef9c04736).

| ID       | Open issue                                                                                                                                                                   |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| LIMIT-02 | If an owner dies during `within`, later creation under it can survive in production until a second disposal. Development diagnoses unsupported creation.                     |
| LIMIT-04 | Full and semilite reuse run IDs after 2³⁰ tracking frames. A cold source or a nested execution can leave a matching stamp that hides a needed dependency or subsequent read. |
| LIMIT-05 | A disposed computed can retain an outcome needed by old links. A retained host callback can still hold a dead runner or subscription handle.                                 |

A reduced identifier mask makes collisions testable. Include a new reader, a later
dependency in an active outer frame and a second read after a nested mutation. Starting a
counter near its boundary exercises the transition. Neither test is a billion-run soak.
A wider finite counter still needs a rollover argument.

Full and semilite clear a disposed computed's getter. If it has no subscribers at disposal,
they also clear its cached return or failure. A remaining reader may still compare that
outcome while checking a restored write to another source. Clearing it would manufacture a
mismatch. If that reader later unlinks, a retained dead handle can still hold the outcome.
Reading a disposed computed remains unsupported.

Full clears popped walk links and detaches dead siblings and ancestor runners. Lite clears
retired targets and repairs its active continuation. A retained scheduled callback is a
separate root from a retained runner handle. All three scheduled tiers create the callback in
`commitFor`, outside the scope holding the scheduler and user body. The callback reaches
them through the handle until disposal clears its body. Lite keeps the commit method on
the subscription wrapper so that the same step releases its last live value too. Check emitted
consumers too. Inlining can change the scope a JavaScript engine retains.

Recovery after native stack exhaustion is best effort. Exhaustion can interrupt a mark,
leave a hold open, strand a forced value or cache a failure before tracking completes.
Application-thrown `RangeError` follows [ERR-01](signal-semantics.md#err-01).
Run the optional Chromium probes with `bun -b playwright test -c test/v8/quality.config.js`.

### Recorded decisions

| IDs                             | Decision                                                                                                                                    |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| LIMIT-01, CHOICE-01             | Submission must succeed. A scheduler may receive the same callback for successive requests. A stale invocation can consume a newer request. |
| CHOICE-02                       | Cleanup inherits the ambient owner. Making cleanup ownerless requires a separate lifetime decision.                                         |
| CHOICE-03                       | Fresh failures currently get distinct boxes. Equal-payload deduplication remains permitted.                                                 |
| CHOICE-04, CHOICE-05, CHOICE-06 | Semilite continues after cleanup failure, holds delivery through disposal and caches dependency-free failures, as full does.                |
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
| Single subscriber          | At most one independent lifetime, including during replacement                                     | Create a second reader in a batch            |
| Remove handles or scopes   | No identity, owner inspection, cleanup, context or tracking boundary escapes                       | A scope shields a parent from its reads      |
| Remove self-write handling | No writes through calls, children or cleanup can reach the active runner                           | A child's initial call writes a parent input |
| Omit exception handling    | No reachable operation can throw, including implicit conversions                                   | A getter throws `undefined`                  |
| Erase force machinery      | No accessible alias can trigger an observation                                                     | Trigger, replace and restore before commit   |
| Fuse or propagate directly | Preserve output equality, demand, identity and failure timing                                      | Signed-zero reciprocal or equal parity       |
| Share, fold or hoist       | Inputs are stable at the new site. Samples, exceptions and allocation identities are equivalent    | Two fresh objects or an untracked sample     |
| Remove dead computations   | No reachable demand, including validation of old dependencies, can expose the result or evaluation | Hide/change/show above                       |
| Remove dynamic context     | The same provider wins for the entire lifetime, including teardown                                 | An explicit `undefined` shadows an ancestor  |
| Remove scheduling          | Neither submission nor delayed lifetime or cancellation is observable                              | Restore before a requested commit            |
| Fix delivery order         | The order satisfies every eligible ancestor and reentrant write                                    | Parent replaces an invalidated child         |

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
