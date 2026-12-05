# Signal design and verification

This document is informative. [Signal semantics](signal-semantics.md) defines the public contract;
the source headers describe each implementation's invariants. A description of the current
algorithm, a benchmark result, or a characterization test does not extend the public contract.

## What each kind of statement protects

| Kind                     | Purpose                                                       | Where it belongs                                         | When it changes                                                                     |
| ------------------------ | ------------------------------------------------------------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Contract                 | Observations supported application code may rely on           | Semantic reference, API JSDoc, public-API tests          | Review compatibility and update every applicable tier                               |
| Implementation invariant | Conditions this algorithm needs to satisfy the contract       | Source comments, mechanism tests, development assertions | Replace with the algorithm; preserve its public obligations                         |
| Quality requirement      | Acceptable allocation, retention, complexity, size, and speed | Memory/depth tests, bundle fixtures, benchmarks          | Measure the tradeoff on the relevant workloads and engines                          |
| Characterization         | Current behavior that is deliberately not promised            | Explicitly labelled tests and notes                      | Review the difference; a different allowed result is not automatically a regression |
| Guidance                 | Why the design exists and how to use it effectively           | README, examples, design notes                           | Keep examples correct without freezing incidental execution traces                  |

A **known limitation** records a restriction or defect under review. An expected-failure test
(`test.failing`) can state the intended acceptance condition without claiming the implementation
already meets it. A characterization instead asserts the current result; a replacement
implementation need not reproduce that result. When fixing a limitation, turn its acceptance
test into an ordinary regression test, or replace its characterization with one, and update its
status here. Keep the reproduction narrow so an unrelated failure cannot stand in for the defect.
For expected failures, collect observations in a `beforeEach` hook and put only the acceptance
assertion in `test.failing`: setup errors then fail normally, and test repetitions repeat the
scenario. Validate test-only source transformations before running the failing assertion.

## Separate dependencies, ownership, and delivery

Dependencies determine which observations might have changed. Ownership determines which
resources share a lifetime. Delivery determines when eligible runners execute. The full runtime connects all three systems where necessary, without
making them the same graph:

- A computed can depend on sources outside its owner's tree.
- A child effect's reads do not subscribe its parent.
- An invalidated parent must get the opportunity to replace its owned subtree before an old child
  receives an update.
- A pending scheduled effect keeps its existing resources; its children can continue running.

An effect is useful as a resource scope rebuilt in response to observations. A subscription is a persistent
runner: its later calls retain what earlier calls created. A computed supplies a cached value
and an equality boundary, rather than a lifecycle callback. These distinctions are useful API
choices, not requirements to use a particular node class or flag layout.

Historical observations explain why a source-wide version alone is insufficient. In one batch,
an existing subscriber can have seen `0`, a newly created subscriber can see `1`, and the final
value can be `0`. Only the latter subscriber needs another ordinary delivery. Full also retains
the information from reads at different values within one run. Link allocation, cursor reuse,
and stamps are ways to represent those observations, not the contract itself.

Computed consistency does not imply atomicity across arbitrary imperative runners. Use `computed`
for a derived value. If imperative work must happen in a particular sequence, compose it
explicitly. Neither creation order nor a presently observed queue order is an ordering API.

## Validation demand decisions

The contract distinguishes a cached outcome, an invalidation candidate, validation, and live
execution. These are conceptual states, not proposed fields. Comparing every recorded value
against its source on every read would break caching on `NaN`; keeping only each source's last
observation would lose mixed-observation history. A source-wide force bit without target
history can give a newly created subscriber an obligation that belongs to older subscribers instead.

| Situation                                                   | Contract decision                                                                                               |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Two reads of a clean computed depending on `NaN`            | Reuse the cached object/error outcome; no spontaneous evaluation                                                |
| Candidate with satisfied, unforced observations             | Validate without rerunning its getter/body                                                                      |
| One run read a source as both `0` and `1`                   | The next otherwise-triggered check finds unsatisfied history, even if the last read matches                     |
| A direct subscriber's source is triggered, then restored    | Retain its force until fresh live observations supersede it; an equal computed result still filters downstream  |
| Invalid old dependency of a target about to change branches | May validate it before discovering the changed branch                                                           |
| Same cached failure versus a fresh failed evaluation        | Reuse the former; a different payload in the latter must propagate; repeated identical payloads may deduplicate |

### Restoring one source

One unsatisfied observation establishes that a candidate's history is not current; proving it
current requires all its observations to be satisfied. An effect can retain reads of
`s = 0, t = 0` after self-writing both sources to `1`. A later `set(s, 0)` changes storage and makes
that effect a candidate: its retained `t = 0` still requires delivery against `t = 1`.

Full's one-link notification shortcut can therefore deliver immediately when the triggering
observation differs. When it matches, that comparison alone cannot justify skipping delivery.
The current implementation validates the runner's retained history on this matching path.
An equal-storage write remains a complete no-op under VAL-01.

The [contract fixtures](../test/fixtures/signal-contract.ts) cover this obligation with
`OBS-restored-eligibility`, `COMP-restored-validation`, `FORCE-restored-eligibility` and
`RUN-restored-boundaries`: ordinary history, computed outcomes, retained force, scheduling and
error delivery. The observations follow OBS-02/RUN-01; the shortcut is an implementation choice.

### Hide/change/show witness

This example makes validation timing observable without changing the number of getter calls:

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

Both evaluate the getter twice. The second caches the earlier untracked sample, which the later
show reuses. The contract permits both; it does not freeze dependency-check order or require
minimal short-circuit validation. This is different from evaluating an entirely unobserved
computed on each source write, or refreshing a clean cache to take a newer sample: neither has
the required demand. Code that needs a value to invalidate a computation must track that value;
an untracked read samples it at an admitted evaluation time.

## Evidence and test classification

Tests use semantic clause IDs in selected names or comments. The IDs identify obligations, not
the storage representation. The files remain grouped by subject; a file can contain more than
one category. Prefixes such as `Characterization`, `Known limitation`, and `Implementation`, and
the existing memory/depth/dev groups identify assertions that are not portable conformance rules.

| Clause     | Representative coverage                                                                                                                                                                                                                         |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DOMAIN-01  | [Signal type contracts](../test/unit/signal-types.test.ts), [semilite type contracts](../test/unit/semilite-signal-types.test.ts), [lite type contracts](../test/unit/lite-signal-types.test.ts), development checks in the tier suites         |
| VAL-01     | [Shared tier contract](../test/unit/lite-contract.test.ts): stored values, equality, subscription delivery                                                                                                                                      |
| OBS-01     | [Full signal tests](../test/unit/signal.test.ts) and [semilite signal tests](../test/unit/semilite-signal.test.ts): dynamic reads, nested tracking, `untracked`                                                                                 |
| OBS-02     | [Shared tier contract](../test/unit/lite-contract.test.ts) and [full signal tests](../test/unit/signal.test.ts): restoration and subscribers created inside batches                                                                             |
| COMP-01    | [Full signal tests](../test/unit/signal.test.ts), [mechanism tests](../test/unit/signal-mechanisms.test.ts) and [semilite signal tests](../test/unit/semilite-signal.test.ts): caching, diamonds, output equality, returned/thrown outcomes     |
| RUN-01     | [Shared tier contract](../test/unit/lite-contract.test.ts): immediate creation and non-reentrant write delivery on full/lite                                                                                                                    |
| RUN-02     | [Full signal tests](../test/unit/signal.test.ts), [mechanism tests](../test/unit/signal-mechanisms.test.ts), [scheduled tests](../test/unit/signal-scheduled.test.ts): effect suppression and subscription convergence                          |
| BATCH-01   | [Shared tier contract](../test/unit/lite-contract.test.ts) and [full signal tests](../test/unit/signal.test.ts): nesting, reads, restoration, returns and throws                                                                                |
| OWN-01     | [Full signal tests](../test/unit/signal.test.ts): owner scopes, parent-first validation, `within`, synchronous context restoration                                                                                                              |
| LIFE-01    | [Full signal tests](../test/unit/signal.test.ts): LIFO teardown, reentrant disposal, active-run completion; [semilite signal tests](../test/unit/semilite-signal.test.ts): cleanups without owners; shared tests for cancellation               |
| ERR-01     | [Full signal tests](../test/unit/signal.test.ts), [semilite signal tests](../test/unit/semilite-signal.test.ts) and [shared tier contract](../test/unit/lite-contract.test.ts): ordinary errors, failed creation, cleanup and delivery failures |
| SCHED-01   | [Scheduled tests](../test/unit/signal-scheduled.test.ts): manual scheduler, pending resources, submission diagnostics, restored values, live flushes and disposal                                                                               |
| CTX-01     | [Context tests](../test/unit/context.test.ts): immediate owner, shadowing, replacement, lifetime, nonreactivity                                                                                                                                 |
| FREEDOM-01 | Per-target assertions and both write orders in the above suites; external conformance probes ([full](../test/unit/signal-conformance.test.ts), [semilite](../test/unit/semilite-conformance.test.ts)) explicitly characterize current choices   |

The external reactive-framework suite is useful comparative coverage, not Stage1's specification.
Its behavior probes characterize choices such as sibling order. Cases outside DOMAIN-01 do not
become supported merely because an external suite happens to accept their current result.

Type tests protect public input/output relationships, including `NoInfer` and context-key type
invariance. They do not make the runtime shape of branded handles public. A white-box test that
finds a `WeakMap` or a particular link object protects the present mechanism instead.

### Executable adversarial evidence

The additional contract harness separates the public adapter, allowed observations, and
deliberately faulty implementations:

- [Contract fixtures](../test/fixtures/signal-contract.ts) define the public API surface and
  distinguishing witnesses without exposing node fields or queue internals.
- [Portable tests](../test/unit/signal-portable.test.ts) check those observations through the
  public adapter, including the admitted validation-order choices.
- [Adversarial tests](../test/unit/signal-adversarial.test.ts) check that named witnesses reject
  plausible semantic mutants, while limited positive controls remain admitted. A syntax/import
  failure is not evidence that a witness detects the intended semantic fault.
- [History tests](../test/unit/signal-history.test.ts) compare bounded action sequences against
  an independent observation model. Their admitted operations and bounds live beside the model;
  the model does not stand in for arbitrary JavaScript callbacks or every ownership/scheduling
  interaction.

These tests supply bounded evidence, not a general proof or a claim of Stage2 equivalence. A
mutant failing one witness does not make the witness complete, and a positive control passing
these cases does not certify that implementation for all programs. Each witness should decide
its expected observations from the contract rather than copy the current runtime's trace.
Known-limit acceptance tests remain separate from this supported-behavior evidence.

### Assertions that preserve implementation freedom

Use exact sequences where the contract orders events, such as ordinary LIFO teardown. For
unrelated runners, assert each runner's observations and the required relationships between
events. For example:

- A callback exits before a write it made causes later delivery. Explicit construction of a new
  runner is a separate synchronous event and may nest an initial call.
- An old child's teardown precedes its parent's next body invocation.
- A disposed handle has no subsequent delivery start; an already active invocation may finish.
- Deferred ordinary delivery completes before the enclosing outer boundary returns or throws.
- If two subscriptions dispose each other on delivery, exactly one executes, without requiring which one.

Record invocation and completion separately when testing reentrant teardown. A cleanup may
explicitly dispose another owner and nest its cleanup. Sorting a trace loses these relationships.

Compare exact full/lite traces only on a matching supported subset whose callbacks do not make
the result depend on unspecified scheduling. For arbitrary imperative cascades, check each trace
against the contract. Competing writers can produce different permitted final states; equal final
state alone can also hide extra callbacks, stale reads, or delivery after disposal.

Start ordering variations with fixtures: reverse independent creation or write order and insert
unrelated targets. Revalidate each run rather than assuming order-sensitive programs have the
same answer. A future alternate executor must choose only eligible work. Arbitrarily shuffling
the production queue can violate the algorithm's bookkeeping before it tests any public rule.

Generate valid operations for property tests. Invalid lifetime use and unsupported scheduler
calls belong in diagnostics or robustness tests. Keep a failing seed and a reduced operation
sequence. A general reference interpreter is optional; small boundary assertions are sufficient
until a concrete implementation experiment needs more.

## Quality requirements

Quality checks can block a release without becoming promises about the internal representation.
Record the workload, engine/toolchain, and measured baseline with a budget:

| Goal                                                        | Suitable evidence                                                                                    |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| No growing retention of retired application graphs          | Repeated lifecycle cycles with explicitly retained signals, handles, owners, and scheduler callbacks |
| Temporary walk storage releases retired graphs              | Inspect strong reachability, then use runtime-specific GC tests after the current job ends           |
| Static reruns avoid avoidable allocation                    | Allocation measurements or current link-reuse tests                                                  |
| Established deep dependency graphs use bounded native stack | The existing incrementally evaluated 100k-chain fixtures                                             |
| Long finite write cascades are iterative                    | Bounded self-writing and multi-source cascade tests                                                  |
| Tracking survives identifier reuse                          | A test-only reduced identifier mask and cold sources read by new runs                                |
| Repeated writes have acceptable fan-out cost                | Write-count by subscriber-count benchmarks, including batches                                        |
| Optional exports remain removable                           | [Distribution fixtures](../test/unit/dist.test.ts) with production defines                           |
| Size and speed remain acceptable                            | Existing [benchmark tooling](../bench/README.md), with export set and engine pinned                  |

Distinguish retained backing-array capacity from retained objects and payloads. A retained dead
handle is a different root configuration from dropping the handle itself. GC tests cannot demand
a portable collection deadline; use controlled jobs/collections and inspect which strong
references the implementation actually keeps.

O(1) unlinking applies to a dependency edge or an owner-list entry. Disposing a node with `d`
dependencies and an owned subtree costs work proportional to what it must remove, plus user
cleanup. A deep established dependency chain does not test arbitrary recursive first evaluation
or deeply nested ownership teardown.

Preserve measured V8/JSC observations beside the unusual code they explain. They are evidence
for a design choice on particular engines, not eternal constraints on every implementation.

## Known limitations and proposed changes

The initial review used `ng` at
[`bc9aa2547da3442d7a9274d9dc0849aef9c04736`](https://github.com/maxmilton/stage1/commit/bc9aa2547da3442d7a9274d9dc0849aef9c04736).
The table records current status and later findings. Unresolved limitations and implementation
choices are not additional guarantees. Keep this table current when an implementation changes.

<!-- FIXME: CHOICE-04, CHOICE-05, and CHOICE-06 should probably be removed; an agent injected them without asking! -->

| ID        | Status or implementation choice                                                                                                                                                                                                                                                                                                                                                                                         | Decision and acceptance evidence                                                                                                                                                                                  |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| LIMIT-01  | **Retired by contract change.** Scheduler submission must not throw.                                                                                                                                                                                                                                                                                                                                                    | The former recovery guarantee is deliberately removed; development diagnoses a rejected submission.                                                                                                               |
| LIMIT-02  | In production, an owner disposed during `within` can acquire children that live until another disposal. Existing dev checks reject this case. Active-run self-disposal has separate completion cleanup and does not fix arbitrary `within` callbacks.                                                                                                                                                                   | Decide whether to retain the lifetime precondition or guarantee disposal of late work at an explicit boundary. Exercise reconciliation and reentrant teardown before changing it.                                 |
| LIMIT-03  | **Resolved.** Lite preserves forced invalidation through replacement and restoration for supported schedulers.                                                                                                                                                                                                                                                                                                          | [SCHED-01](signal-semantics.md#sched-01) retains force semantics; rejection recovery is no longer promised.                                                                                                       |
| LIMIT-04  | Full and semilite run identifiers wrap after `2^30` runs. A surviving source stamp can collide with a later run and suppress a needed dependency. A reduced-mask copy reproduces the mechanism; it is not a native billion-run endurance test.                                                                                                                                                                          | Establish a valid stamp lifetime or rollover strategy. A reduced-width regression should distinguish a new target from an old stamp. Measure hot-path and size costs before adopting a representation.            |
| LIMIT-05  | Full's shared walk stack retains popped links, and disposed handles retain some structural fields. Disposed computeds deliberately retain getters and cached outcomes. Semilite: a disposed node keeps its value and its subscribers' links, not its getter or dependencies; retained scheduler callbacks may retain graphs. Lite: dead-handle/walk retention resolved; retained scheduler callbacks may retain graphs. | Define concrete retained-root budgets and remove obsolete strong paths where worthwhile. Test retained dead handles and externally retained scheduled callbacks; audit reentrant teardown before clearing fields. |
| LIMIT-06  | **Resolved.** Full's one-link notification shortcut could suppress a runner after restoring its triggering source, despite an unsatisfied retained observation of another dependency.                                                                                                                                                                                                                                   | OBS-02/RUN-01 already require delivery. See [restoring one source](#restoring-one-source) for the shortcut's proof obligation and regression witnesses.                                                           |
| CHOICE-01 | Scheduler callbacks are reused. A stale invocation can consume a later request; an immediate duplicate doing nothing does not establish general stale-call immunity.                                                                                                                                                                                                                                                    | SCHED-01 requires at most one invocation per request. Generation-specific callbacks are an optional adapter or future feature, not a required core allocation.                                                    |
| CHOICE-02 | Cleanup inherits the disposing execution's ambient owner, which can differ from the owner being disposed.                                                                                                                                                                                                                                                                                                               | Keep the current rule; recommend capturing dependencies/context before teardown. Rejecting implicit creation during cleanup would be a separate compatibility decision.                                           |
| CHOICE-03 | Repeated identical computed failures currently create new failure outcomes and can rerun subscribers.                                                                                                                                                                                                                                                                                                                   | Keep the characterization test. Return-versus-throw distinction remains mandatory; deduplicating repeated failures needs its own decision.                                                                        |
| CHOICE-04 | Semilite does not catch cleanup failures: one propagates as an ordinary callback error, and the rerun it preceded does not execute ([LIFE-01](signal-semantics.md#life-01)).                                                                                                                                                                                                                                            | Keep: semilite has no owner teardown for a failure to interrupt. Accepted-tradeoff tests pin it.                                                                                                                  |
| CHOICE-05 | Semilite disposal does not hold delivery: writes made by a cleanup that `dispose` runs at rest are delivered before the cleanup returns ([RUN-01](signal-semantics.md#run-01)).                                                                                                                                                                                                                                         | Keep; batching the disposal holds them. Holding in `dispose` measured +8 B (Bun minify, brotli; +2 B after terser), speed not measured. An accepted-tradeoff test pins it.                                        |
| CHOICE-06 | A semilite computed whose failed evaluation read no dependency is evaluated again at each read ([COMP-01](signal-semantics.md#comp-01)).                                                                                                                                                                                                                                                                                | Keep: nothing could invalidate a cached failure there, and it costs no state. A characterization test pins it.                                                                                                    |

The scheduled tests retain successful submission, forced invalidation, and live exception
coverage. Rejection recovery witnesses are superseded by development diagnostics. This avoids
full's dependency repair and lite's rejection epochs while deliberately not guaranteeing
continued delivery after a scheduler violates the submission protocol.

LIMIT-02 remains an unsupported-lifetime characterization with development diagnostics.
A disposed scheduled effect's externally retained callback no longer retains its last live
observation through a saved dependency cursor; a memory-quality test covers this path.
Lite's [memory tests](../test/unit/lite-signal.test.ts) cover its resolved LIMIT-05 paths;
remaining paths still need retention budgets and corresponding tests.

Native stack-exhaustion recovery remains a best-effort quality goal, not a semantic requirement.
Lite does not guarantee recovery. Its optional recovery probes can be run separately with Bun,
`bun test --path-ignore-patterns="**/*.bak/**" ./test/v8/lite-stack-bun.spec.ts`,
or Chromium, `bun -b playwright test -c test/v8/quality.config.js`.
An ordinary application-thrown `RangeError` remains covered by ERR-01.

Cleanup-error reporting, alternative dependency records, source-level marking, and a different
ownership representation remain design experiments. Record a concrete motivating workload and
required observations before adding core state. Transactions, explicit cold-resource lifetimes,
and application schedulers can remain compositions unless evidence justifies changing that split.

## Compiled implementations

Stage2 can eliminate runtime machinery when it preserves the supported program's observations.
Document each transformation's proof conditions, preserved observations, fallback, and a test
that would fail if the proof condition were removed.

- Inlining a computed into an effect must preserve its output equality boundary, or prove the
  resulting extra work unobservable.
- Re-evaluation may resample untracked state, allocate a distinct object, or move an exception.
  A getter having no reactive writes does not prove it referentially transparent.
- Removing a scope must preserve its untracked boundary: even a scope that owns no resources can
  shield reads from an enclosing effect. Also account for cleanup, context, `ownerOf`, and escaped
  handles.
- Opaque node storage can disappear; observable identity relationships must still be preserved.

A compiler claims conformance for its admitted subset and correct fallback paths, not for every
Stage1 program by implication. Full, semilite, lite, and ultralite are applicability profiles
rather than a requirement to share runtime code. Ultralite's recursive delivery is an intentional
difference.

## Changing the core

1. State whether the change affects a contract clause, an implementation invariant, a
   characterization, or a quality budget.
2. For a new guarantee, decide its supported inputs and completion boundary, add a distinguishing
   test, and implement it before publishing it as supported. Keep unresolved proposals here.
3. For a new algorithm, replace its local invariants and mechanism tests. Preserve applicable
   public tests without importing the old representation.
4. Run the relevant tests in development and production. Include ownership/context and the
   composables affected by a boundary change, not just isolated signal operations.
5. Measure changed hot paths, allocation, retention, or bundle output when the change can affect
   them. Do not broaden benchmarks for a comment-only edit whose production code is unchanged.

From the repository root, the ordinary checks are:

```sh
bun install --frozen-lockfile
bun run build
bun run lint
bun test --only-failures
NODE_ENV=production bun test --only-failures
```

For focused work, pass the relevant test files to `bun test`; retain the same production run.
Some tests inspect `dist/`, so build before running the complete suite. Example tests preserve
the example's useful behavior without making one incidental sibling ordering normative.
