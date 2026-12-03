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
A lazily evaluated, cached reactive outcome derived from dependencies (full only).

**Context key**:
The identity under which an owner can provide a value to itself and its descendants (full only).

## Transactions

**Transaction**:
A synchronous operation whose staged signal writes are published together on successful completion.

**Savepoint**:
A nested staging boundary whose successful writes join its containing **Transaction** or savepoint.
