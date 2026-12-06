# The table suite

js-framework-benchmark's operations end to end on each of stage1's signal tiers: its app, the same
code on every column, run through the tier's signal core and keyed list on a real DOM. The app
keeps its rows in one `items` signal, subscribes the tier's `list` to it, and clones each row from a
template whose text nodes it fills first. One op is one action on one table, `set(items, next)` with
`next` precomputed; the time is script time only, with no layout or paint.

| variant     | signal core               | keyed list              |
| ----------- | ------------------------- | ----------------------- |
| `full`      | `src/signal.ts`           | `src/reconcile.ts`      |
| `semilite`  | `src/semilite/signal.ts`  | `src/lite/reconcile.ts` |
| `lite`      | `src/lite/signal.ts`      | `src/lite/reconcile.ts` |
| `ultralite` | `src/ultralite/signal.ts` | `src/lite/reconcile.ts` |

Each action is one write and one delivery, so the signal cores barely show: `semilite`, `lite` and
`ultralite` share a list and should read alike, and `full` against them is mostly its list against
the lite one (the `reconcile` suite times the lists alone). The `tiers` suite's `rows` group times
per-row signals, which this app does not have. Selecting a row is left out: stage1 selects by node
(README "Selecting a row"), which runs no tier code.

## Groups and cases

| group | case         | start     | what one op is                                                    |
| ----- | ------------ | --------- | ----------------------------------------------------------------- |
| `ops` | `create1k`   | empty     | 1000 rows made                                                    |
|       | `replace1k`  | 1000 rows | all replaced by 1000 new ones                                     |
|       | `update10th` | 1000 rows | every 10th row's label appended `" !!!"` (8 times in turn)        |
|       | `swap`       | 1000 rows | rows 2 and 999 swapped (16 times in turn: back and forth)         |
|       | `remove`     | 1000 rows | one row removed at a seeded random place (16 in turn)             |
|       | `append1k`   | 1000 rows | 1000 rows added at the end                                        |
|       | `clear1k`    | 1000 rows | all removed                                                       |
| `big` | `create10k`  | empty     | 10 000 rows made                                                  |
| `mem` | `mem_rows1k` | empty     | JS heap bytes per row of 1000-row tables, held after a collection |

A sample sets every table to its start state untimed, then times each table taking the case's
actions in turn (4 tables per sample for the 1000-row actions, 16 for the fast ones). After each
sample, two tables' rows are checked against the last action's items (count, order, id and label);
a mismatch fails the cell. Labels come from js-framework-benchmark's word lists through a seeded
random draw, so every column renders the same rows.

It needs a DOM: `chrome` and `chrome-maglev` by default. Every bundle first calls `prelude.ts`, a
copy of the `tiers` suite's (keep them in step): on every tier, a signal holding a string, an
object and a double under subscriptions of three callback functions, all disposed.

## Running

```sh
T=bench/tool/bench.ts
bun $T run table --mode=smoke
bun $T run table --mode=screen --rounds=6
bun $T size table                                        # app
```

`size`'s entry (size.ts) is the app above imported from the tier's package entry (`stage1`,
`stage1/semilite`, `stage1/lite`, `stage1/ultralite`).
