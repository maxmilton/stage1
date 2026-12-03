# Stage1 domain language

Shared vocabulary for Stage1. See [signal semantics](signal-semantics.md) for the reactive contract.

## Values and observations

**Signal**:
A reactive value that can be replaced.

**Readonly signal**:
A read-only view of a **Signal**, permitting reads and subscriptions, but not replacement or forced invalidation.

**Any signal**:
A view of a **Signal** with separate bounds on the values it can hold and the replacement values it accepts.
