# Code conventions

Use [the glossary](GLOSSARY.md) for domain terminology.

## Names

- Use `source` for read and subscription parameters (including the lite tiers), `signal` for
  writes and forced invalidation, and `handle` for `dispose`, `ownerOf` and `within`.
- Name graph endpoints `source` and `target`, and use dependency and subscriber when describing
  their relationship. Use subscriber for notification; a reader may be untracked. Spell out
  dependency and dependencies in prose. Prefer domain names for internal types (e.g. `Source`
  and `Target` in lite); use representation names such as `Node` and `Link` where they describe
  the role more accurately.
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
- Use `fn` for generic callbacks and role names for specific ones, such as `cleanup` and
  `schedule`.
- Use `fn` for the callback passed to `task`, `abortable` and `reloadable`. A load's result is
  the callback's immediate return (possibly a thenable); its outcome is the eventual value or
  error, including synchronous completion. Use `ok` and `err` for the outcome handlers.
- In lists use item for data and row for its DOM node, `items` for the rendered array and `next`
  for the incoming array. Distinguish their index ranges with `prev` and `next` prefixes.
- Use ref key for the marker's key, ref index for its numeric position, ref path for a route from
  the root, and ref walk for traversal across refs. Preserve the compiler's compact metadata:
  `k` (ref keys), `d` (legacy walk distances), and `p` (encoded ref walk).
- Use suite for the comparison definition and group for an ordered set of cases. Benchmark group
  exports use `<group>Group` and share `CaseFilter`. Distinguish a variant from a column that runs
  it. Use engine, not arm, for a runtime configuration. Distinguish a cell (one engine and group
  within a round) from a result cell (one engine, case and column across rounds); a pass is one
  attempt to run a cell. Use `caseName` for case identifiers. Preserve suite, group, case and variant
  identifiers, record keys and measured workloads.

## Types

- Use explicit variance for generic interfaces with a known read/write contract. Keep writable
  signals and context keys invariant; readonly views and returned outcomes are covariant.
  `AnySignal` separates the covariant read bound from the contravariant write bound. Required
  private type-only members preserve the value type of opaque handles under structural assignment.
  Optional `InferRefs` metadata is different: raw compiler metadata must remain accepted.
- Preserve precise public signatures and erase heterogeneous values only where their relationship
  has already been checked. Use precise callable types for erased callbacks, not `Function`. Cast
  between public handles and their internal representations at that boundary. An annotated export
  may use an erased implementation and a deliberate `as never` assertion when local representation
  aliases add emitted bytes. Avoid using `never` for other, independently checkable arguments.
- Reuse identical contracts with type-only re-exports when they have a suitable shared home.
  Keep signal and handle brands independent by tier. Verify generated declaration exports and
  emitted JavaScript; type changes must not accidentally change runtime shapes or code size.
