# When suite variants: the adapter contract

One file per column, `variants/<name>.ts`; every file not starting with `_` or `.` is a column.
Each imports the library as `stage1/src/…` (the root tree's, or `--root`'s: tool/bundle.ts
`rootPlugin`):

| column      | tier   | form      | design                                                                                                                |
| ----------- | ------ | --------- | --------------------------------------------------------------------------------------------------------------------- |
| `when`      | stage1 | predicate | stage1's `when` (src/composables/when.ts): self-disposal, fn under the caller's owner (base)                          |
| `self`      | stage1 | predicate | Option A: self-disposal through `owner()`, fn untracked under the disposed observer                                   |
| `restore`   | stage1 | predicate | Option B: fn in a `within` of the caller's owner; with none, as `self` (no root scope)                                |
| `captured`  | stage1 | predicate | a handle captured from `effect()` plus a completion flag                                                              |
| `guarded`   | stage1 | predicate | an effect testing the condition: keeps observing, calls fn on every run while it holds                                |
| `flagged`   | stage1 | predicate | a completion flag only: the effect stays until its owner disposes it                                                  |
| `preflight` | stage1 | predicate | an untracked check first (no observer when it holds already), else `self`                                             |
| `computed`  | stage1 | predicate | the predicate as a computed, followed by a sub, in a scope disposed on success                                        |
| `sub`       | stage1 | source    | one signal's value through `sub()`, self-disposing                                                                    |
| `sub-v`     | stage1 | source    | `sub`, with the signal's `.v` checked first (no sub when it holds already)                                            |
| `lite`      | lite   | source    | examples/one-shot-condition/one-shot-condition.ts: `.v` checked first, else a self-disposing lite sub (the lite base) |
| `lite-flag` | lite   | source    | a lite sub with a completion flag, disposed after `sub()` returns when it held at once                                |

Adapter exports (all required; `undefined` where the column has no such thing):

| export                         | does                                                                                   |
| ------------------------------ | -------------------------------------------------------------------------------------- |
| `meta`                         | `{ tier: "stage1" \| "lite", form: "predicate" \| "source" }` (groups.ts `unrunnable`) |
| `signal`, `get`, `set`         | the tier's own                                                                         |
| `computed`, `scope`            | stage1's (chain2, scope8, the owned group); `undefined` on lite                        |
| `when(predicate, fn)`          | the column's one-shot condition on any reads; `undefined` in the source form           |
| `whenSource(source, test, fn)` | one signal's condition: the source form's own, or `when(() => test(get(source)), fn)`  |
| `drop(handle)`                 | the tier's `dispose`; cases skip it for an undefined handle                            |

Rules:

- Write the adapter the way app code would be, as for the store suite: its functions are the only
  condition sites the cases use. A predicate form's `whenSource` makes a predicate closure per call,
  as app code does.
- Size (`bench.ts size when`): the text above the `// ── adapter ──` line is what would ship, so it
  exports `when` (predicate form) or `whenSource` (source form) and nothing else; size.ts reads the
  form from `meta`.
- The source form tracks nothing but its source: the multi group's predicate cases (and3, chain2)
  are n/a for it, and the multi and owned groups for lite.
