# Stage1 domain language

Shared vocabulary for Stage1. See [signal semantics](signal-semantics.md) for the reactive contract.

## Values and observations

**Signal**:
A reactive value that can be replaced.

**Readonly signal**:
A read-only view of a **Signal**, permitting reads and subscriptions, but not replacement or forced invalidation.

**Any signal**:
A view of a **Signal** with separate bounds on the values it can hold and the replacement values it accepts.

**Computed**:
A lazily evaluated, cached reactive **Outcome** derived from **Dependencies** (full and semilite).

**Source**:
A **Signal** or **Computed** that supplies an observable **Outcome**.

**Target**:
A **Computed** or **Runner** that can reactively observe a **Source**.

**Dependency**:
A **Source** in relation to a **Target** that observes it.

**Subscriber**:
A **Target** in relation to a **Source** it observes.

**Reader**:
Code that reads a **Source**, whether tracked or untracked.

**Outcome**:
A stored or returned value, or the thrown payload of a failed evaluation. For a **Load** returning a thenable, this is its fulfilled value or rejection reason.

**Observation**:
An **Outcome** retained by a **Target** from a tracked read or from observing a **Subscription**'s source.

**Satisfied observation**:
An **Observation** whose **Source** still supplies a matching **Outcome** and which has no outstanding force.

## Execution and lifetime

**Runner**:
An **Effect** or **Subscription**, including their scheduled forms.
_Avoid_: Effect when referring to both effects and subscriptions.

**Effect**:
A **Runner** that tracks its reads and calls its **Cleanup** before each live rerun. In full it also replaces its owned resources.

**Subscription**:
A **Runner** created by `sub()` or `scheduledSub()` that follows one explicitly chosen **Source**. Its callback receives the source's value and does not track reads.
_Avoid_: Sub as a noun.

**Invalidation**:
A change or force that makes affected **Targets** candidates for **Validation**.

**Candidate**:
A **Target** reached by **Invalidation**. Its retained **Observations** determine whether it needs to run.

**Live execution**:
An execution that collects fresh **Observations**. A scheduler request leaves the previous live execution's **Observations** intact.

**Validation**:
Determining whether a **Target**'s retained **Observations** are still satisfied.

**Delivery**:
Execution of a **Runner** in response to **Invalidation**, distinct from its initial call.

**Owner**:
An **Effect**, **Subscription**, or **Scope** responsible for the lifetimes of **Computeds**, **Runners**, **Scopes**, and deferred **Cleanups** created under it (full only).

**Scope**:
An **Owner** whose body runs once and that retains its resources until disposal.

**Handle**:
A public reference identifying a reactive resource or active operation for use with Stage1 APIs.

**Context key**:
The identity under which an **Owner** can provide a value to itself and its descendants (full only).

**Cleanup**:
A callback invoked when a resource lifetime ends, including before an **Effect** reruns.

**Teardown**:
Disposal of an **Owner**'s resources and execution of its **Cleanups**.

## Async data and shared resources

**Load**:
An operation that produces an **Outcome** synchronously or asynchronously.

**Landing**:
Acceptance of a **Load**'s **Outcome** by a task or its outcome handlers.

**Lease**:
A reference-counted lifetime for a shared resource, acquired and released by its consumers.

**Generation**:
One lifetime of a resource managed by a **Lease**.

## DOM lists and templates

**Item**:
A data value rendered as a **Row**.

**Item key**:
A value used to match an **Item** to its row across reconciliations.

**Row**:
The DOM node representing an **Item** in a list, not necessarily a table row.

**List**:
Ordered **Rows** under a dedicated DOM parent, kept in step with their items.

**Reconciliation**:
Updating a **List**'s rows to match its incoming items, preserving rows for surviving item keys.

**Ref marker**:
Template notation `@key` marking a DOM node for collection.

**Ref**:
A DOM node designated by a **Ref marker**.

**Ref key**:
The key specified by a **Ref marker**, identifying a **Ref**.

**Ref index**:
The zero-based position of a **Ref** in the flat array collected by the modern precompiled runtime.

**Ref path**:
The sequence of child indices from the template root to one **Ref**.

**Ref walk**:
The ordered DOM traversal steps that collect refs in template order.

## Transactions

**Transaction**:
A synchronous operation whose staged signal writes are published together on successful completion.

**Savepoint**:
A nested staging boundary created by `tx.transaction(fn)` on the same **Transaction** handle. On a throw, it restores the write set from before the call.

**Transactable**:
A **Transaction**, started by `transact()`, whose handle also accepts **Compensation** (full only).
_Avoid_: Resource transaction

**Compensation**:
A callback, registered with `tx.errdefer()`, that undoes work done outside a **Transactable**'s staged writes if the **Transactable**, or a **Savepoint** enclosing the registration, fails.
_Avoid_: Rollback, Cleanup, errdefer as a noun

## Benchmarks

**Suite**:
A comparison definition containing named **Cases**, **Groups**, and **Variants**.

**Case**:
A named workload with a defined operation.

**Group**:
An ordered set of **Cases** executed together in one fresh process or page per **Column** per **Pass**.

**Variant**:
An implementation measured by a **Suite**.

**Column**:
A labelled selection of a **Variant** and its Stage1 source tree in a comparison.

**Engine**:
A runtime with a particular execution configuration in a benchmark.
_Avoid_: Arm

**Round**:
One traversal of the selected **Engines** and **Groups**, across all **Columns**.

**Cell**:
One **Group** on one **Engine** within a **Round**, across all **Columns**.

**Pass**:
One attempt to execute a **Cell**, either its original attempt or a redo.

**Result cell**:
The operation count and samples across rounds for one **Engine**, **Case**, and **Column**.
