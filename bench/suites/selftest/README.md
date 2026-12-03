# The selftest suite

Known answers for the tool itself: columns that differ from the base by known amounts of work, so a
run shows on a machine (this desktop, a cloud VM) how often `*` catches a known change, how often it
marks one that is not there, and whether the ± intervals hold the true ratio, as far as the work
stays linear there ("Why the work is linear": a neighbour sharing the cache can break it). It
imports nothing from stage1's `src/`, so it has no prelude and `--root` changes nothing.

## Columns

A variant is defined in `variants/<name>.ts`, which holds only `export const meta = { percent: P }`: each case of
the variant does P% of the base's work per sample at the base's op count, so its true ratio to the
base is P / 100 in every case and in the geomean.

| variant   | percent | true ratio                             |
| --------- | ------- | -------------------------------------- |
| `base`    | 100     | the base                               |
| `up2`     | 102     | 1.02                                   |
| `up5`     | 105     | 1.05                                   |
| `up10`    | 110     | 1.10                                   |
| `down5`   | 95      | 0.95                                   |
| `base~aa` | 100     | 1.00: the A/A twin that timed runs add |

`bun $T run selftest` runs the five in that order (timed modes add `base~aa`).

A case builds its footprint once (the same in every column), then each sample runs `percent` units
of the case's fixed work, and every row reports 100 units' ops: 102, 105, 110, and 95 units against
100, an exact ratio. The count is the variant's meta, which the entry passes on to every sample as
an argument: it bounds only the outer loop, whose body (the unit's own loop) is the same code with
the same constants in every column, and the columns' bundles differ in that one number.

## Groups and cases

| group   | case            | op      | a unit (k ops)                                                                        | footprint                          | bound by                             |
| ------- | --------------- | ------- | ------------------------------------------------------------------------------------- | ---------------------------------- | ------------------------------------ |
| `alu`   | `alu_imul`      | step    | `x = (x * 997 + 12345) & 0xfffff`                                                     | none                               | integer multiply-add latency         |
|         | `alu_branch`    | step    | the same chain, its top bit choosing one of two updates (period 2^20)                 | none                               | a choice no predictor learns         |
|         | `alu_float`     | step    | `f = f * 0.5 + (i & 7)`                                                               | none                               | float multiply-add latency           |
| `scan`  | `scan_dense`    | element | a sum in order (four chains), its position going on round the array                   | 2^21 ints (8 MB)                   | bandwidth past L2                    |
|         | `scan_gather`   | element | independent loads at hashed positions (Fibonacci hashing of a counter)                | 2^21 ints (8 MB)                   | memory-level parallelism, TLB        |
| `chase` | `chase_array`   | step    | `p = next[p]` round one random cycle                                                  | 2^20 ints (4 MB)                   | cache and memory latency             |
|         | `chase_objects` | step    | `node = node.next` round one random cycle of `{ next, value }` objects, values summed | 2^17 objects (bun 4 MB, node 5 MB) | pointer chasing, as a signal graph's |
|         | `chase_small`   | step    | the same                                                                              | 2^12 objects (≤ 160 KB)            | L2 latency                           |

Picks: `alu_imul`, `scan_dense`, `chase_objects`. k is per engine `[bun, node, chromium]` (cases.ts),
set so a base sample takes about 4 ms on the desktop of the first run (below); smoke runs take a 20th
of k and keep the footprints.

## Why the work is linear

A sample's time should be its units times one unit's, with no part fixed per sample:

- Units are the same code on the same footprint, and their state goes on (a chain's value, a
  position round an array or a cycle), so no unit repeats another's values; results reach the sink.
- Nothing allocates in a unit, so no collection runs inside a sample.
- A case's samples run back to back after one collection (cases.ts `samples`), not after one each
  as measure()'s do: what a collection leaves behind (V8's sweeping, caches it evicted) costs the
  next sample a fixed time. With a collection before each sample, node read `scan_gather` at 1.073
  for 1.10 (−2.4%) and `chase_objects` at 1.092 (−0.8%). The case's one collection comes before its
  three warm-up samples.

Samples still drift inside a process: a case's first measured sample runs 0.4–2.9% above the
process's median and its last 0.3–1.0% below. A column with more work per sample has its median
sample later in that drift, so its ratio is squeezed toward 1 in proportion to its dose: in the
first runs (below) by at most 0.31% at `up10` (chrome-maglev `chase_small`; bun `alu_imul` 0.20%),
inside the ±0.5% the known answers are checked to.

**Shared caches.** The known ratios also assume that a unit costs the same all through a run. The
`alu` cases have no footprint, but the `scan` and `chase` cases' (4–8 MB) sit near what a process
gets of a shared last-level cache, so a neighbour that shares it can change their cost per unit
within a process. In one probe on this desktop, with two readers of a 256 MB array at random
positions on other cores sharing its 16 MB L3, node's `chase_objects` (5 MB) switched between its
quiet speed and over twice as slow within processes (79 of 500 had such a sample, mostly switching
from fast to slow), its per-round noise rose from 2.4% to 43%, and the chase group geomean's from
1.3% to 14%; bun's `chase_objects` (4 MB), `chase_array`, and `chase_small` did not move. Under such
a load the `scan` and `chase` cases cannot be checked to ±0.5% and read noisier than the `alu`
cases, which stay the reference.

Left out: an allocation group (short-lived objects and arrays kept in a ring of 256, young
collections included). A sample's count of young collections steps with its work instead of
scaling: with a collection before each sample, bun read 1.054 for 1.10 (−4.2%) and 0.972 for 0.95
(+2.3%); without one the mean scales, but a process's median, which the tool reads, still steps.

**Checked in one process** per engine (bun and node, in their hosts): each case's sample function at
100 units (twice: an A/A), 102, 105, 110, and 95, interleaved in a seeded random order, 350
repetitions, sampled as the suite does (2026-11-29). Every ratio to the base was within 0.5% of
its true ratio: over blocks of 7 repetitions (a process's median, as a run's per-round value)
within 0.36%, with 95% intervals of ±0.1–0.4%; per repetition within 0.25% (`scan_gather` 0.52%,
its intervals ±0.7–1.1% from its samples' tail). The largest bias an interval excluded was +0.36%
(bun `chase_objects` at 1.05, blocks: [+0.08, +0.63]). `CASES` (cases.ts) is how such a script
reaches a case's sample function. Chromium engines have no such check; the first runs (below) cover
them, but for `scan_gather`, whose per-case intervals there (about ±2% on bun, ±1.2–1.7% on
chrome-maglev) are too wide to check ±0.5% end to end: its per-case known answer is unverified on
bun and chrome-maglev outside one process.

## Reading a run

Every column's true ratio is known, in each case and in the geomean:

- **Detection**: the share of `*` marks on `up5`, `up10`, and `down5` cases and on every column's
  geomean, on the true side. `up2`'s cases are below the 3% case floor, so `*` can mark only `up2`'s
  geomean: `up2` is the 2% geomean target `plan` sizes runs for, `up5` a 5% case.
- **False positives**: every `*` on `base~aa` (cases and geomean), and any `*` on the wrong side.
- **Calibration**: the share of ± intervals that hold the true ratio (about 95% when they are right;
  a ± lies around the per-round ratios' geometric mean, not the pooled median it is shown with).
- **Bias**: a column's geomean off its true ratio by more than ±0.5%, or a case's, where the ±
  excludes the true ratio in run after run, is the suite's fault (a kernel that has stopped scaling
  on that engine or machine), not the tool's: check it in one process before reading the rest.

## Running

```sh
T=bench/tool/bench.ts
bun $T run selftest --mode=smoke
bun $T plan selftest --target=geo:2%
bun $T run selftest --mode=confirm --rounds=999 --budget=20m
```

## First runs (2026-11-29)

A desktop (AMD Ryzen 7 7735HS: 8 cores, 512 KB L2 each, 16 MB L3; performance governor), bun 1.4.5,
node 26.13.1, Chrome for Testing 159.0.8154.6: two confirm runs of the five columns, 20 min each with
two seeds (`selftest/selftest-linearity-1`, `-2`), 67 rounds each at 17 s a round (the store
suite's `signals klass` round on the same engines takes 43 s), no unclean cell. Base samples took
2.6–5.1 ms (chrome-maglev `scan_dense` 9.4 ms).

- Every column's geomean read its true ratio within 0.36% on every engine, every interval holding
  it, and `*` marked all 16 geomeans in both runs (`up2` with 55–67 of 67 rounds on its side).
- Cases: `*` marked 95 and 96 of the 96 `up5`, `up10`, and `down5` cells (the miss: bun
  `scan_gather` `up5`, 1.04 ±2.6%), none of `up2`'s (below the case floor), none of `base~aa`'s (0
  of 64 cases, 0 of 8 geomeans), and none on the wrong side.
- The 95% intervals held the true ratio in 342 of the 360 case and geomean cells (95%). Their misses
  come by case, a case's columns and twin together, as every column's ratio shares the base's
  per-round values.
  Over both runs' rounds, every case but `scan_gather` read within 0.46% of its true ratio;
  `scan_gather` read −0.9 to −1.2% on bun in every column, the twin −1.2% too (its base), and
  +1.4% [+0.2, +2.7] for chrome-maglev's `up2` (its other columns within 0.5%).
- A/A σ, geomean / median case (robust): bun 1.5–1.7% / 1.3%, node 0.7–0.8% / 1.1%, chrome
  0.6–0.7% / 1.0–1.2%, chrome-maglev 1.2–1.4% / 1.1%; the store suite's on the same desktop (two
  27-round runs, 2026-11-27) 1.8–2.0% / 4.1–4.4%, 1.3–1.7% / 3.4%, 1.0–1.1% / 1.5–1.7%, and
  0.7–1.3% / 1.3–1.5%. bun's `scan_gather` is the noisiest case (±2.6–3.3%).
- `compare` of the two runs: every geomean within, 6 of the 160 case cells apart (1 of the twin's
  32).
