# Stage1 domain language

Shared vocabulary for Stage1. See [signal semantics](signal-semantics.md) for the reactive contract.

## Values and observations

**Signal**:
A reactive value that can be replaced.

**Readonly signal**:
A view of a **Signal** that permits only reads and **Subscriptions**.

**Any signal**:
A view of a **Signal** with separate bounds on the values it can hold and the replacement values it accepts.

**Computed**:
A **Source** that evaluates a getter on demand and caches its **Outcome**.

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
A value or failure produced by a **Source** or **Load**, distinguished by its kind and payload.

**Observation**:
What a **Target** retains about a **Source** it observed, including the **Outcome** and any outstanding **Force**.

**Satisfied observation**:
An **Observation** whose **Source** currently supplies a matching **Outcome** and which has no outstanding **Force**.

**Force**:
An explicit **Invalidation** that leaves existing direct **Observations** unsatisfied even if the value is restored.

## Execution and lifetime

**Runner**:
An **Effect** or **Subscription**, including their scheduled forms.
_Avoid_: Effect when referring to both effects and subscriptions.

**Effect**:
A **Runner** that tracks synchronous reads and replaces any resources it owns on each rerun.

**Subscription**:
A **Runner** that observes one explicitly chosen **Source** and passes its value to an untracked callback.
_Avoid_: Sub as a noun.

**Invalidation**:
A change or **Force** that makes a **Target** a **Candidate** for **Validation**.

**Candidate**:
A **Target** reached by **Invalidation**.

**Live execution**:
A run that replaces previous **Observations** with those made during the run.

**Validation**:
Determining whether a **Target**'s retained **Observations** are still satisfied.

**Delivery**:
**Live execution** of a **Runner** in response to **Invalidation**.

**Hold**:
A period in which writes update **Signals** immediately while **Delivery** waits.

**At rest**:
Outside any **Hold**.

**Delivery boundary**:
The point at which pending synchronous work must drain.

**Scheduling check**:
**Validation** that determines whether a scheduled **Runner** needs a host callback.

**Scheduled commit**:
The host callback's **Validation** of a scheduled **Runner** and any resulting **Delivery**.

**Owner**:
An **Effect**, **Subscription**, or **Scope** responsible for the **Computeds**, **Runners**, **Scopes**, and deferred **Cleanups** created under it.

**Scope**:
An **Owner** whose body runs once and that retains its resources until disposal.

**Handle**:
A public reference to a reactive resource or active operation.

**Context key**:
The identity under which an **Owner** can provide a value to itself and its descendants.

**Cleanup**:
A callback invoked when a resource's lifetime ends.

**Teardown**:
Disposal of an **Owner**'s resources and execution of its **Cleanups**.

## Async data and shared resources

**Load**:
An operation that produces an **Outcome** synchronously or asynchronously.

**Landing**:
Acceptance of a **Load**'s **Outcome** by a task or its handlers.

**Lease**:
A function that counts outstanding acquisitions of a shared resource. Release each exactly once, even after provider disposal.

**Generation**:
A shared resource's lifetime from startup on first **Lease** acquisition to last release. With `leaseScope`, disposing the provider **Scope** ends any active generation and prevents new ones.

## DOM lists and templates

**Item**:
A data value rendered as a **Row**.

**Item key**:
A value that identifies an **Item** across successive updates to a **List**.

**Row**:
The DOM node representing an **Item** in a **List**.

**List**:
An ordered collection of **Rows** under a dedicated DOM parent, kept in step with their **Items**.

**Reconciliation**:
Updating a **List** to match incoming **Items** while preserving **Rows** for surviving **Item keys**.

**Ref marker**:
Template notation `@key` marking a DOM node for collection.

**Ref**:
A DOM node designated by a **Ref marker**.

**Ref key**:
The key specified by a **Ref marker**, identifying a **Ref**.

**Ref index**:
The zero-based position of a **Ref** in collection order.

**Ref path**:
The sequence of child indices from the template root to one **Ref**.

**Ref walk**:
The DOM traversal that collects **Refs** in template order.

## Transactions

**Transaction**:
A synchronous operation that stages **Signal** writes for publication together on success.

**Savepoint**:
A nested boundary within a **Transaction** to which staged writes can be restored.

**Transactable**:
A **Handle** that supports both staging writes and registering **Compensation** within a **Transaction**.
_Avoid_: Resource transaction

**Compensation**:
An action registered to undo external work if its **Transaction** or an enclosing **Savepoint** fails.
_Avoid_: Rollback, cleanup, errdefer as a noun

## Benchmarks

**Suite**:
A comparison definition containing named **Cases**, **Groups**, and **Variants**.

**Case**:
A named workload with a defined operation.

**Group**:
An ordered set of **Cases** run together for each **Column**.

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
One attempt to execute a **Cell**.

**Result cell**:
The operation count and samples across **Rounds** for one **Engine**, **Case**, and **Column**.

## Examples

**Example**:
A small, independently runnable application that teaches one **Lesson**.
_Avoid_: demo, sample, snippet

**Lesson**:
One line describing what an **Example** does and which Stage1 features it uses.
_Avoid_: description, tagline

**Twin**:
An **Example** that shares its behaviour with another and differs in one respect, such as the signal tier.
_Avoid_: version, port

**Recipe**:
A tested pattern or standalone module intended for reuse in an application.
_Avoid_: example, utility

**Component**:
A part of an **Example** with its own mount and disposal. It reads state owned elsewhere.
_Avoid_: widget, view

**Fake**:
Deterministic data or a simulated service supplied with an **Example**.
_Avoid_: mock, seed data, fixture

**Catalogue**:
The ordered list of every **Example** with its title and **Lesson**.
_Avoid_: manifest, registry, index

**Gallery**:
The static site built from the **Catalogue**, with an index and a linked page for each runnable **Example**.
_Avoid_: showcase, docs, playground

**Size**:
The JavaScript byte count for an **Example**, split between the initial page and code loaded on demand.
_Avoid_: bundle size, package size

**Stamp**:
The library version and Git description a **Gallery** was built from.
_Avoid_: build number
