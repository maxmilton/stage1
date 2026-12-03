# Cold suite variants: the adapter contract

One file per variant, `variants/<name>.ts`; every file not starting with `_` or `.` is a variant.
A variant is a lifetime strategy for the same subsystem: a graph of computeds that consumers open
(an effect over every leaf) and close again.

| variant      | strategy                                                                                  |
| ------------ | ----------------------------------------------------------------------------------------- |
| `lease`      | a `leaseScope` generation: built at the first open, disposed at the last close (the base) |
| `persistent` | built once and kept; consumers only observe it                                            |

Research variants kept outside this repo (such as Preact's cold computeds, which would add a
dependency) run with `BENCH_VARIANTS=<their dir> bun $T run cold <column…>`: that directory then
holds every variant the run names (copy or link `lease.ts` and `persistent.ts` into it; ../README.md shows a Preact variant), and its own
`node_modules` for what they import. A research variant imports `../groups.ts`'s types only (type
imports are erased).

Adapter exports (all required):

| export             | does                                                                                                                                                                                               |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `meta`             | `{ strategy: string }`: how the graph lives while no consumer is open, in a word                                                                                                                   |
| `source(value)`    | a writable source holding `value`                                                                                                                                                                  |
| `write(source, v)` | writes it                                                                                                                                                                                          |
| `read(node)`       | a tracked read of a source                                                                                                                                                                         |
| `computed(fn)`     | a computed of `fn`                                                                                                                                                                                 |
| `subsystem(build)` | `{ open(observe) }`: `open` starts a consumer whose effect calls `observe(leaves)` with the leaves `build()` returned, and returns what closes it. When and how often `build` runs is the strategy |
