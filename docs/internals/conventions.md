# Code conventions

Use the [glossary](GLOSSARY.md) for domain terminology. [Signal semantics](signal-semantics.md)
defines the public signal contract. [Signal design](signal-design.md) sets implementation and
verification requirements.

## Names

### Reactive graphs and handles

- In public signatures across tiers, use `source` for reads and subscriptions, `signal` for
  writes and `trigger`, and `handle` for `dispose`, `ownerOf`, and `within`. An annotated export
  may use compact local names internally.
- Name graph endpoints `source` (dependency) and `target` (subscriber). A subscriber receives
  invalidations. A reader may be untracked. Spell out dependency and dependencies in prose.
- Call the runner created by `sub` or `scheduledSub` a _subscription_. Use _runner_ for effects
  and subscriptions collectively and `Effect` for their public handle type.
- Refer to operations and handles by API name (e.g. a `sub` handle) and resources by domain
  name (subscription, cleanup). In general diagnostics, `effect` and `sub` also cover their
  scheduled variants.
- In comments and tests, distinguish invalidation, validation, and delivery. For
  [scheduled runners](signal-semantics.md#sched-01), `schedule(run)` submits a request.
  The host starts the commit by calling `run`.
- Name internal types by role (`Source` and `Target` in lite) and shared layouts by
  representation (`Node` and `Link`).
- Prefer descriptive locals. Use short names for clear supporting roles, such as `l` for a
  link, `i` and `j` for indices, and `pt` and `po` for the previous tracker and owner.

### Callbacks, loads, and transactions

- Use `fn` for generic callbacks and the loaders passed to `task`, `abortable`, and `reloadable`.
  Prefer role names such as `cleanup` and `schedule` where they clarify purpose.
- A load's _result_ is the callback's immediate return, possibly a thenable. Its _outcome_ is
  a value or failure, synchronous or asynchronous. Name the outcome handlers `ok` and `err`.
  Reserve _landing_ for acceptance of an outcome by a task or handler. A superseded load
  can finish without landing.
- Use `tx` for a transaction handle and _compensation_ for the action registered with `tx.errdefer`.

### DOM lists and templates

- Use `item` for data and `row` for its DOM node. The public signature of the function returned
  by `list` names its parameter `items`. In reconciliation, use `next` for incoming data and
  `items` for the previous array if retained. Prefix index bounds with `prev` and `next`.
- Distinguish ref keys from ref indices. For `@count`, `meta.ref.count` is a number at runtime.
  Its internal type `RefIndex<"count">` preserves the node type in `refs[meta.ref.count]`.
- Use ref path for one ref and ref walk for traversal across refs. Keep compiler metadata
  compact. `k` holds ref keys, `d` holds legacy walk distances, and `p` encodes the ref walk.

### Benchmarks

- Export [benchmark groups](../../bench/SUITES.md#build-and-time-the-workload) as `<group>Group`.
  Use the shared `CaseFilter` type for case predicates and `caseName` for case identifiers.
- Preserve suite, group, case, and variant identifiers, record keys, and measured workloads.

## Types

- Declare variance on generic interfaces with a known read/write contract. Mark type
  parameters `out` for output only, `in` for input only, and `in out` for both. See
  [DOMAIN-01](signal-semantics.md#domain-01) for signal capabilities and variance.
- Use `NoInfer<T>` where a value must match a type inferred elsewhere, as in `set`, `tx.set`,
  `provide`, and the `ok` handler of `abortable`.
- Keep signal and handle brands distinct across tiers. Use required private type-only members
  to preserve the value type of opaque handles under structural assignment. Keep `InferRefs`
  and `InferRoot` metadata optional so callers can supply raw compiler metadata.
- Keep public signatures precise. Place casts where code switches between public handles and
  their internal representations. Give erased callbacks precise call signatures. Do not type
  erased callbacks as `Function`.
- Check the relationship between heterogeneous values before erasing their types. In erased
  implementations, restrict `as never` to that boundary. Keep independently checkable arguments
  typed. An annotated export may use `as never` on its implementation when local representation
  aliases add bytes.
- Share identical contracts through type-only re-exports where practical.
- During renames and type changes, preserve compact runtime fields, field order, and measured
  implementation shapes. Verify generated declaration exports and emitted JavaScript.
  Type changes must not accidentally change runtime shapes or code size.
