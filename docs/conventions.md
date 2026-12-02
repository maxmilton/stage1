# Code conventions

Use [the glossary](GLOSSARY.md) for domain terms. These conventions describe how Stage1 code
expresses them; the public contracts and each implementation's invariants still take precedence.

## Names

- Name the role, not the representation: a source supplies a value, a subscriber observes it, a
  handle identifies a resource, an item is data, and its row is a DOM node. Distinguish a DOM
  parent from a reactive owner.
- Use `source` for reads and subscriptions, `signal` for writes, and `handle` for disposal.
  Use `value` for a value, `result` for the return of an operation, and `fn` for a generic
  callback. Prefer role names for specific callbacks: `load`, `ok`, `err`, `create`,
  `update`, `drop`, `cleanup`, `schedule`.
- Compact locals are appropriate in dense runtime mechanisms: `s` source, `n` node, `r` runner,
  `l` link, `c` computed, `h` handle, `i` and `j` indices. Use an explicit name when the
  role differs or is ambiguous. Name saved state with its role (e.g. `prevOwner`, `prevPath`).
  In tooling, prefer descriptive names to keep the measurement model clear.
- Keep public names and serialized property names stable. Compiler metadata deliberately uses
  `k` (ref keys), `d` (legacy distances), and `p` (encoded ref walk) in the compiler and app
  code. They are established shorthand, not arbitrary single-character locals. Descriptive runtime
  parameters `keys`, `distances` and `paths` refer to those same values; an individual child-index
  path is a `path`.

## Types and structure

- Prefer typed public signatures, with explicit representation casts at their boundaries. Retain
  annotated overloads or erased internal parameters when the alternatives lose inference or add
  emitted bytes. Use precise callable signatures; an explicitly justified `never` assertion
  can express an erased boundary or a unique-symbol type. Writable signal types are invariant
  through their private write brand; covariant readonly views expose only read operations. Give
  opaque generic handles required private, type-only members that preserve their value types even
  under structural assignment. Keep `Computed` covariant and `Context` invariant; do not expose
  nonexistent public phantom fields. Optional `InferRefs` metadata is different: it allows raw
  metadata while preserving inference from compiler results. Erase heterogeneous values at internal
  publication boundaries, not in public write signatures.
  Keep a single value type parameter for source reads and subscriptions: a mixed signal/computed
  union may use an explicit union type argument rather than extra overloads.
- Declare types, representations, constants/state, public operations in logical groups, private
  mechanisms, then development checks where applicable. Keep related declarations together.
  Do not move initialization or imports when their order matters.
- Keep development checks behind the production define, named `check*`, and report through
  `report` where applicable; see [signal design](signal-design.md#implementation-conventions).
- Preserve compact fields, field initialization order, inlining annotations, established runtime
  shapes, and deliberate old-browser compatibility forms. Verify production output rather than
  assuming an identifier or type edit is free. Keep benchmark workloads and historic variant
  identities stable; do not normalize away the mechanism being measured.

## Tests and tools

Use the same domain terminology in examples, test fixtures, benchmark adapters, reports and
documentation. Keep scenario-specific names and independent reference models where appropriate.
A benchmark's result cell, group cell, and pass are different concepts. Preserve record keys,
case identifiers, CLI options, and the workload's operation count.
