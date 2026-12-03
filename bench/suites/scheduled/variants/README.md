# Scheduled suite variants: the adapter contract

One file per column, `variants/<name>.ts`; every file not starting with `_` or `.` is a column.
Each imports the library as `stage1/src/…` (the root tree's, or `--root`'s: tool/bundle.ts
`rootPlugin`):

| column           | tier   | runners                                                                                 |
| ---------------- | ------ | --------------------------------------------------------------------------------------- |
| `effect`         | stage1 | `effect()` and `sub()`: fn on every write (the stage1 base)                             |
| `scheduled`      | stage1 | `scheduledEffect()` and `scheduledSub()`                                                |
| `composed`       | stage1 | an effect (or subscription) that schedules fn in a `within` of itself, behind a flag    |
| `lite-sub`       | lite   | lite `sub()`: fn on every write (the lite base)                                         |
| `lite-scheduled` | lite   | lite `scheduledSub()`                                                                   |
| `lite-composed`  | lite   | a lite subscription that keeps the latest value and schedules fn with it, behind a flag |

Adapter exports (all required; `undefined` where the tier has no such thing):

| export                          | does                                                                                                      |
| ------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `meta`                          | `{ tier: "stage1" \| "lite" }`; lite makes the effect cases n/a (groups.ts `EFFECT_CASES`)                |
| `signal`, `get`, `set`, `batch` | the tier's own                                                                                            |
| `computed`, `effect`            | stage1's (comp4_k64's dependencies, nest_k8's children); `undefined` on lite                              |
| `observe(fn, schedule, deps)`   | one effect running `fn`, which reads the supplied dependencies, in the column's form; `undefined` on lite |
| `observeSub(source, fn, sched)` | one subscription to `source` calling `fn(value)` in the column's form                                     |
| `drop(handle)`                  | disposes what `observe` or `observeSub` returned                                                          |

Rules:

- `schedule` is the cases' manual scheduler: it queues a job, and the case's drain runs the jobs.
  A column without scheduling ignores it.
- The dependencies are supplied for compositions that read them in an effect; a column that tracks its own reads
  ignores it. nest_k8's children are plain stage1 effects made inside `fn`, owned by the effect.
- Write the adapter the way app code would be, as for the store suite: its functions are the only
  runner creation sites the cases use.
- Sizes (`bench.ts size scheduled`): suites/scheduled/size.ts writes each column's form as an app
  would (`FORMS`); a new column needs an entry there.
