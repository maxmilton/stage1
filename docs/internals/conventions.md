# Code conventions

Use [the glossary](GLOSSARY.md) for domain terminology.

## Names

### Reactive graphs and handles

- In public signatures use `source` for reads and subscriptions, `signal` for writes and forced
  invalidation, and `handle` for `dispose`, `ownerOf` and `within`. The same names apply across
  tiers. An internal implementation behind an annotated export may use compact local names.
- Name graph endpoints `source` and `target`, and use dependency and subscriber when describing
  their relationship. A subscriber receives invalidations. A reader may be untracked. Spell out
  dependency and dependencies in prose. Prefer domain names for internal types such as `Source`
  and `Target` in lite. Use representation names such as `Node` and `Link` for shared layouts.
- Use subscription for a runner created by `sub()` or `scheduledSub()`, and subscriber for a
  target in relation to its source. Use runner for effects and subscriptions collectively. The
  public `Effect` type is the handle of either.
- Name API operations by their actual identifiers (e.g. `sub`, `defer`), including when
  identifying handles by the APIs that return them. Use domain nouns (subscription, cleanup)
  when describing the resources involved. In general diagnostics, `effect` and `sub` also cover
  their scheduled variants.
- Prefer descriptive locals, including in graph mechanisms. Keep supporting locals compact when
  their roles are clear (e.g. `l` for a link, `i` and `j` for indices, `pt` and `po` for the
  previous tracker and owner). Preserve compact runtime fields, field order and measured
  implementation shapes.

### Callbacks and loads

- Use `fn` for generic callbacks and role names for specific ones, such as `cleanup` and
  `schedule`.
- Use `fn` for the callback passed to `task`, `abortable` and `reloadable`. A load's result is
  the callback's immediate return, possibly a thenable. Its outcome is the eventual value or
  error, including synchronous completion. Use `ok` and `err` for the outcome handlers.

### DOM lists and templates

- In lists use item for data and row for its DOM node, `items` for the rendered array and `next`
  for the incoming array. Distinguish their index ranges with `prev` and `next` prefixes.
- Use ref key for a marker's key and ref index for its position in the collected array.
  For an `@count` marker, `meta.ref.count` is a number at runtime. The internal TypeScript
  type `RefIndex<"count">` lets `refs[meta.ref.count]` retain the node type for that key.
- Use ref path for the route from the root to one ref and ref walk for traversal across refs.
  Preserve the compiler's compact metadata. `k` holds ref keys, `d` holds legacy walk
  distances and `p` encodes the ref walk.

### Benchmarks

- Use suite for a comparison definition and group for an ordered set of cases. Benchmark group
  exports use `<group>Group` and share `CaseFilter`. Use `caseName` for case identifiers.
- A column selects a variant and source tree. Use engine for a runtime configuration.
- A cell covers one engine and group within a round. A pass is one attempt to run a cell.
  A result cell covers one engine, case and column across rounds.
- Preserve suite, group, case and variant identifiers, record keys and measured workloads.

## Types

- Use explicit variance for generic interfaces with a known read/write contract. Keep
  `Signal<T>` and `Context<T>` invariant. Readonly views and returned outcomes are covariant.
  `AnySignal` separates the covariant read bound from the contravariant write bound.
- Required private type-only members preserve the value type of opaque handles under structural
  assignment. Keep `InferRefs` and `InferRoot` metadata optional so callers can supply raw
  compiler metadata.
- Preserve precise public signatures and erase heterogeneous values only where their relationship
  has already been checked. Use precise callable types for erased callbacks, not `Function`. Cast
  between public handles and their internal representations at that boundary. An annotated export
  may use an erased implementation and a deliberate `as never` assertion when local representation
  aliases add emitted bytes. Avoid using `never` for other, independently checkable arguments.
- Reuse identical contracts with type-only re-exports when they have a suitable shared home.
  Keep signal and handle brands independent by tier. Verify generated declaration exports and
  emitted JavaScript. Type changes must not accidentally change runtime shapes or code size.
