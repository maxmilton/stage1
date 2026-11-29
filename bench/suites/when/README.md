# The when suite

What a one-shot reactive condition costs in each form stage1 can write it: `when`
(`src/composables/when.ts`), the designs weighed with it, and the lite recipe
(`examples/one-shot-condition/one-shot-condition.ts`). Columns are `variants/*.ts` (variants/README.md has the adapter
contract):

| column      | tier   | form      | what it is                                                                                           |
| ----------- | ------ | --------- | ---------------------------------------------------------------------------------------------------- |
| `when`      | stage1 | predicate | stage1's `when` (the base)                                                                           |
| `self`      | stage1 | predicate | Option A: fn under the disposed observer                                                             |
| `restore`   | stage1 | predicate | Option B: fn under the caller's owner; with none, as `self`                                          |
| `captured`  | stage1 | predicate | a captured handle and a completion flag                                                              |
| `guarded`   | stage1 | predicate | an effect testing the condition: keeps observing                                                     |
| `flagged`   | stage1 | predicate | a completion flag only: the effect stays                                                             |
| `preflight` | stage1 | predicate | an untracked check first, else `self`                                                                |
| `computed`  | stage1 | predicate | a computed predicate and a sub in a scope                                                            |
| `sub`       | stage1 | source    | a self-disposing sub of one signal                                                                   |
| `sub-v`     | stage1 | source    | `sub` with the signal's `.v` checked first                                                           |
| `lite`      | lite   | source    | examples/one-shot-condition/one-shot-condition.ts: `.v` first, else a self-disposing sub (lite base) |
| `lite-flag` | lite   | source    | a lite sub with a completion flag                                                                    |

`bun $T run when` runs `when self restore guarded sub`, the decision's columns (timed modes add
`when~aa`). The multi group's predicate cases are n/a for the source form, and the multi and owned
groups for lite, so lite runs with the once group's cases and its own base first.

## Groups and cases

A condition is a signal's parity: an even value leaves it false, an odd one satisfies it.

| group   | case             | ops (per sample)    | what one op is                                                  |
| ------- | ---------------- | ------------------- | --------------------------------------------------------------- |
| `once`  | `now_1000`       | conditions          | 1000 made on a signal that holds already (made and called)      |
|         | `later_1000`     | conditions          | 1000 made on one signal, then the write that satisfies them all |
|         | `cycle`          | conditions          | one made, satisfied by a write, its handle dropped              |
|         | `wait10`         | conditions          | the same, with 10 writes that leave it false first              |
|         | `cancel`         | conditions          | one made and dropped, never satisfied                           |
|         | `after1_k64`     | writes              | 64 writes to a signal one satisfied condition read              |
| `multi` | `and3`           | conditions          | `a && b && c` on three signals, satisfied one write at a time   |
|         | `chain2`         | conditions          | a condition on a computed of a computed                         |
|         | `scope8`         | conditions          | 8 pending conditions whose scope is disposed                    |
| `owned` | `now_owned_1000` | conditions          | `now_1000` made inside a scope's body                           |
|         | `cycle_owned`    | conditions          | `cycle` made inside a scope's body                              |
| `mem`   | `mem_pending`    | bytes per condition | 100 000 pending on one signal, handles kept, after a collection |
|         | `mem_done`       | bytes per condition | the same after the write that satisfied them all                |

Every case but the owned group's runs where nothing owns, so `when` makes its root scope there and
`restore` does not; the owned group is where the two take the same path. Sizes aim at ~10 ms per
sample on `when`, from a smoke run on a 2-vCPU VM; lite runs the once cases several times faster,
so its samples are short by design (`now_1000` 0.1–0.6 ms). Every bundle first calls `prelude.ts`,
the scheduled suite's (the store suite's core state plus lite's).

## Running

```sh
T=bench/tool/bench.ts
bun $T run when --mode=smoke
bun $T plan when --cases='^(?!mem)' --target=geo:2%
bun $T run when --mode=confirm --cases='^(?!mem)' --rounds=999 --budget=20m
bun $T run when lite lite-flag --mode=confirm --cases='^(now_1000|later_1000|cycle|wait10|cancel|after1_k64)$'
bun $T run when <every column> --mode=screen --cases=^mem --engines=bun,node,chrome --rounds=6
bun $T size when when self restore captured guarded flagged preflight computed sub sub-v
bun $T size when lite lite-flag
```

`size` (size.ts) takes each variant's form from its meta (list one tier at a time): `base` an app
whose one binding an effect shows (lite: a sub), `one` a binding with only a condition, `app1` base
plus the condition, `app8` eight such bindings. mem counts bytes, which do not depend on the
machine (chrome-maglev's heap layout is chrome's): on a cloud machine time `^(?!mem)` and read mem
from any run.

## First runs (2026-11-29)

A 2-vCPU cloud VM (Xeon at 2.1 GHz, docker, tree accounting): bun 1.4.5, node 26.13.1, Chrome for
Testing 159.0.8154.6 (Playwright 1.65.1's pin). Records `when/when-confirm1` (35 rounds in 20 min,
1 of 420 cells unclean), `when/when-lite1` (72 rounds in 10 min) and `when/when-mem1` (6 rounds).
The A/A twin's geomean σ was 7.6–11% (stage1) and 15–18% (lite), so `*` caught geomeans from about
5–8% and the median case from 8–15% at 80%. Ratios to `when` (stage1) and `lite`:

| case                      | bun   | node  | chrome | chrome-maglev |
| ------------------------- | ----- | ----- | ------ | ------------- |
| `when` cycle (per op)     | 129ns | 166ns | 155ns  | 182ns         |
| `self` now_1000           | 0.68* | 0.58* | 0.50*  | 0.62*         |
| `self` cancel             | 0.75* | 0.68* | 0.60*  | 0.71*         |
| `self` cycle_owned        | 0.88* | 1.03  | 1.09   | 0.97          |
| `restore` cycle           | 0.82* | 0.69* | 0.68*  | 0.74*         |
| `restore` cycle_owned     | 0.98  | 1.12  | 1.01   | 1.01          |
| `guarded` after1_k64      | 7.32* | 6.20* | 5.68*  | 5.19*         |
| `sub` cycle               | 0.89  | 0.67* | 0.63*  | 0.67*         |
| `self` geomean (11 cases) | 0.86* | 0.82* | 0.80*  | 0.83*         |
| `restore` geomean         | 0.89* | 0.86* | 0.79*  | 0.84*         |
| `guarded` geomean         | 0.98  | 0.91* | 0.88*  | 0.90*         |
| `sub` geomean             | 0.83* | 0.81* | 0.75*  | 0.79*         |
| `lite-flag` now_1000      | 11.5* | 2.00* | 4.63*  | 4.55*         |
| `lite-flag` cycle         | 0.81* | 0.84* | 0.95   | 1.04          |
| `lite-flag` geomean (6)   | 1.52* | 1.08* | 1.28*  | 1.30*         |

So where nothing owns, `when`'s root scope makes it the slowest form to make (×1.2–1.9 against
`restore`), and called in a scope it runs as `self` and `restore` do; after it fires, no form but
`guarded` pays anything per write.

| mem, B per condition (pending / done) | bun       | node      | chrome    |
| ------------------------------------- | --------- | --------- | --------- |
| `when`                                | 432 / 80  | 464 / 88  | 228 / 40  |
| `self`, `sub`, `preflight`            | 304 / 80  | 368 / 88  | 180 / 40  |
| `restore`                             | 348 / 80  | 376 / 88  | 184 / 40  |
| `guarded` / `flagged` (never freed)   | 304 / 352 | 368 / 376 | 180 / 184 |
| `computed`                            | 656 / 80  | 760 / 88  | 376 / 40  |
| `lite`, `lite-flag`                   | 176 / 48  | 168 / 56  | 80 / 24   |

`size` (brotli, Bun then terser / swc, Δ vs `when`): `app1` 1259 / 1261 B, 98 / 104 B over the
effect app; `self` −56 / −61 B, `restore` −15 / −24 B, `guarded` −50 / −71 B, `sub` −40 / −72 B.
On lite, `lite-flag` is `lite`'s size within 7 B.
