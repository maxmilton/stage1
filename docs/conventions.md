# Code conventions

Use [the glossary](GLOSSARY.md) for domain terminology.

## Names

- Use `source` for read and subscription parameters (including the lite tiers), `signal` for
  writes and forced invalidation, and `handle` for `dispose`, `ownerOf` and `within`.
- Name graph endpoints `source` and `target`, and use dependency and subscriber when describing
  their relationship. Prefer domain names for internal types (e.g. `Source` rather than `Head`);
  use representation names such as `Node` and `Link` where they describe the role more accurately.
- Use runner for effects and subs collectively. The public `Effect` type is the handle of either.
- Prefer descriptive locals, including in graph mechanisms. Keep supporting locals compact when
  their roles are clear (e.g. `l` for a link, `i` and `j` for indices). Preserve compact runtime
  fields, field order and measured implementation shapes.
- Use `fn` for generic callbacks and role names for specific ones, such as `cleanup` and
  `schedule`.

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
