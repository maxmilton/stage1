# Stage1 domain language

The shared vocabulary for Stage1, its examples, and benchmarks. See [signal semantics](signal-semantics.md) for the reactive contract and [code conventions](conventions.md) for implementation names.

## Values and observations

**Signal**:
A reactive value that can be replaced; full and lite also support forcing invalidation.

**Readonly signal**:
A read-only view of a **Signal**, permitting reads and subscriptions, but not replacement or forced invalidation.

**Computed**:
A lazily evaluated, cached reactive outcome derived from dependencies (full only).

**Source**:
A **Signal** or **Computed** whose value or outcome a consumer observes.
_Avoid_: Head.

**Dependency**:
A **Source** considered in relation to a **Consumer** that observes it.

**Consumer**:
A **Computed** or **Runner** whose behavior depends on one or more sources.

**Subscriber**:
A **Consumer** considered in relation to a particular **Source** it observes.
_Avoid_: Sub when referring to consumers in general.

**Reader**:
Code that reads a **Source**. A tracked reader records an observation; an untracked read does not subscribe its caller.

**Observation**:
A consumer's recorded read outcome or delivered source value.

## Execution and lifetime

**Runner**:
An effect or sub eligible for repeated execution, including their scheduled forms.
_Avoid_: Effect when referring to both effects and subs.

**Effect**:
A **Runner** that tracks its reads and rebuilds its owned resources on rerun (full only).

**Sub**:
A **Runner** subscribed to one explicitly chosen **Source**, whose callback receives that source's value. Its callback does not track reads.

**Invalidation**:
A change or force that makes an existing observation a candidate for validation or delivery.

**Validation**:
Determining whether a consumer's retained observations are still satisfied.

**Delivery**:
Execution of an eligible runner in response to invalidation, distinct from its initial call.

**Owner**:
The effect, sub, or scope responsible for the lifetime of resources created under it (full only).

**Handle**:
The opaque public reference used to identify a reactive resource for lifecycle operations.

**Scope**:
An **Owner** whose body runs once and whose resources live until it is disposed.

**Context key**:
The identity under which an **Owner** can provide a value to itself and its descendants.

**Cleanup**:
A callback executed when an owned lifetime or lease generation ends.

**Teardown**:
Disposal of an owner's resources and execution of its cleanups.

## Asynchronous work and transactions

**Load**:
A single invocation of a loader producing an immediate or asynchronous outcome.

**Outcome**:
The value or error produced by a load or evaluation; a task can also have an idle outcome.

**Landing**:
Acceptance of a load's outcome by its still-current task or handler.

**Task**:
A reactive operation that follows its loader's dependencies and exposes its current state in a **Signal**.

**Lease**:
A shared lifetime that starts on the first acquisition and ends on the last release.

**Generation**:
One started lifetime of a **Lease**, including the resource and its cleanup.

**Transaction**:
A synchronous operation whose staged signal writes are published together on successful completion.

**Savepoint**:
A nested staging boundary whose successful writes join its containing **Transaction** or savepoint.

## DOM and templates

**Item**:
The data represented by a row in a list.

**Row**:
The DOM node representing one **Item**.
_Avoid_: Item when referring to the DOM node itself.

**Reconciliation**:
Updating a list's rows to reflect its next items, retaining compatible rows where possible.

**Template**:
HTML input that may contain named ref markers.

**Ref**:
A DOM node identified by a ref marker in a template.

**Ref key**:
The name identifying a **Ref** within its template.

**Ref index**:
The position of a **Ref** in template order, distinct from its **Ref key**.

**Ref path**:
The sequence of child indices from a template's root to a **Ref**.

**Ref walk**:
The ordered traversal of a **View** that visits its refs in template order.

**View**:
A DOM tree instantiated from a template.

## Benchmarks

**Suite**:
A named collection of benchmark cases, groups, and variants.

**Case**:
A named workload with a defined unit of work.

**Group**:
An ordered set of cases run together in one host execution.

**Variant**:
An implementation being measured.
_Avoid_: Column when referring to the implementation independently of its run configuration.

**Column**:
A labeled selection of a **Variant** and source tree within a benchmark run.

**Engine**:
A JavaScript runtime and the configuration in which it executes a workload.
_Avoid_: Arm for current engine configurations; historical treatment arms retain that meaning.

**Round**:
One traversal of the selected engines, groups, and columns of a run.

**Result cell**:
The measurements for one engine, case, and column, across rounds.

**Group cell**:
The scheduled work for one engine and group, across all selected columns.

**Pass**:
One attempt to execute a **Group cell** within a round; a redo is another pass of that cell. A diagnostic pass runs one diagnostic configuration instead of a group cell.
