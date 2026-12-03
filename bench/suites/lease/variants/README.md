# Lease suite variants: the adapter contract

One file per variant, `variants/<name>.ts`; every file not starting with `_` or `.` is a variant.
Each imports the library as `stage1/src/…` (the root tree's, or `--root`'s: tool/bundle.ts
`rootPlugin`):

| variant      | design                                                                                         |
| ------------ | ---------------------------------------------------------------------------------------------- |
| `lease`      | stage1's `lease` and `leaseScope` (the base)                                                   |
| `idempotent` | a lease returning an idempotent release per acquisition (a closure each), `leaseScope` over it |
| `direct`     | stage1's `lease`; `leaseScope` written out as one counter (what the composition costs)         |
| `noshare`    | no shared lifetime: each acquisition starts its own generation (a producer per consumer)       |

Adapter exports (all required):

| export                       | does                                                                                         |
| ---------------------------- | -------------------------------------------------------------------------------------------- |
| `meta`                       | `{ shared: boolean }`: whether acquisitions share one generation                             |
| `lease(start)`               | an `acquire`: each call returns that acquisition's release; `start()` returns a cleanup      |
| `leaseScope(provider, init)` | an `acquire` whose generations are scopes under `provider` running `init` (as `scope(init)`) |

Rules:

- The adapter's functions are the only lease sites the cases use, written as app code would call
  them.
- Size (`bench.ts size lease`): the text above the `// ── adapter ──` line is what would ship, so it
  exports `lease` and `leaseScope` and nothing else.
