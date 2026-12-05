# Transaction suite variants: the adapter contract

One file per variant, `variants/<name>.ts`; every file not starting with `_` or `.` is a variant
(`_stage1.ts` and `_lite.ts` hold the subscribers the variants of each tier share). Each imports the
library as `stage1/src/…` (the root tree's, or `--root`'s: tool/bundle.ts `rootPlugin`):

| variant                 | tier   | design                                                                                                   |
| ----------------------- | ------ | -------------------------------------------------------------------------------------------------------- |
| `transaction`           | stage1 | stage1's `transaction`: two parallel arrays per handle, published once the callback returns (the base)   |
| `flat`                  | stage1 | one interleaved `[signal, value, …]` array per handle                                                    |
| `map`                   | stage1 | one Map per handle, copied on savepoint entry                                                            |
| `eager`                 | stage1 | writes made at once in a batch, undone newest first on a throw (an undo journal)                         |
| `batch`                 | stage1 | writes made at once in a batch and kept on a throw: no staging, no rollback                              |
| `lite-transaction`      | lite   | stage1/lite's `transaction` (the lite base)                                                              |
| `lite-batch`            | lite   | lite's `set` inside one lite batch, kept on a throw                                                      |
| `transact`              | stage1 | stage1's `transact`: the base's staging plus `errdefer` (meta `errdefer: true`: the errdefer group runs) |
| `prev-transaction`      | stage1 | the previous `transaction` and its shared `_transaction-stage.ts` handle (reference)                     |
| `prev-lite-transaction` | lite   | the previous lite `transaction` (reference)                                                              |

Adapter exports (all required):

| export            | does                                                                                                                                                 |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `meta`            | `{ tier, staged, rollback, errdefer? }`: the core it publishes through; writes wait for the return; a throw undoes them; the handle takes `errdefer` |
| `transaction(fn)` | runs `fn` with a handle (`get`, `set`, `transaction`) and returns what it returns                                                                    |
| `signal(value)`   | the tier's `signal`                                                                                                                                  |
| `watch(s, fn)`    | calls `fn` with each value of `s` (stage1: `effect`; lite: `sub`); returns its disposal                                                              |

Rules:

- `transaction` and the handle's methods are the only transaction sites the cases use, written as
  app code would call them. Signals and subscribers come from the adapter; `pub_shared_8` and
  `pub_diamond` use stage1's effects and computeds directly, so they are n/a on lite columns.
- Every variant's handle throws once its transaction has ended (the cases never rely on it).
- Size (`bench.ts size transaction`): the text above the `// ── adapter ──` line is what would ship,
  so it exports `transaction` and nothing else.
