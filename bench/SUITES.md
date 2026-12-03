# Write a benchmark suite

Define one operation in terms of work the caller observes. In the reconcile suite's `frontDelete`
case, one operation removes the first row of a mounted list. The case mounts a batch of lists once,
restores their contents before each sample, and times one forward edit per list. After sampling, it
checks the resulting DOM order on a representative list. The operation count is the number of lists
edited. See [the reconcile workload](suites/reconcile/cases.ts).

## Declare the comparison

Export a named `suite` implementing [Suite](tool/suite.ts) from `suite.ts`. A built-in suite lives
under `bench/suites/<name>/`. For an external study, pass the relative or absolute path to its
`suite.ts` wherever the CLI takes a suite name. Choose a stable `suite.name` for its record
directory.

1. Give each case a unique name and put it in an ordered group. Each column runs the group's
   selected cases in one fresh process or page per round. Cases later in the group inherit the JIT
   state of earlier cases. For a DOM workload, select page engines in `defaults.engines`.
2. Set `defaults.columns` with the baseline first and use `picks` for the cases to show beside the
   geomean. Implement `variants()` to list available adapters. In `load(variant)`, check the adapter
   and return its metadata and the set of cases it cannot run (`na`) as a `LoadedVariant`. Existing
   external suites that import `Loaded` must use `LoadedVariant` instead. The report shows
   unsupported cases as n/a.
   File-based suites such as [store](suites/store/variants/README.md) also accept external variants
   through `BENCH_VARIANTS`.
3. Give the suite a default Stage1 source `root`. Import the library under study through
   `stage1/src/…` so the bundler can resolve it to the selected revision for each column. Keep the
   cases and adapters with the suite.

## Build and time the workload

For a synchronous group that takes an adapter and a case predicate, use `adapterEntry` as in the
[lease suite](suites/lease/suite.ts). Export each group as `<group>Group` (e.g. `readGroup`) and
use the shared [`CaseFilter`](tool/suite.ts) type for the predicate. Existing external suites using
`adapterEntry` must rename their former `<group>Suite` exports; suite, group and case identifiers
and record keys are unchanged.

A custom `entry` returns source code that sets
`globalThis.benchLoaded = performance.now()` before the workload and calls
`globalThis.benchReport(rows, error)` once when it finishes. Apply the case filter and skip the
variant's `na` set.

Return `[name, operationsPerSample, samples]` for each selected, runnable case. For timings, each
sample is the elapsed milliseconds for that many operations. Use a positive integer count, the same
for every column and round of a case on a given engine. The runner rejects a host response with a
missing or duplicate row, unequal timing counts or an empty sample array.

Use `measure(run, setup, teardown)` to reset inputs and check results outside the timed callback.
Expose the result through a check or `benchSink`. If a loop sums reads solely to make them
observable, bound the sum (for example, `sum = (sum + value) & 0xfffff`) so the cost of leaving
the small-integer range cannot dominate the operation. Use `n()` for
repetition counts that scale down in smoke mode. See the [sampling helpers](tool/hosts/common.ts).

When application state affects the workload, supply a module exporting `prelude()` through
`suite.prelude`. The generated entry calls it after imported modules load and before the first case.
The store prelude writes several value types to a signal and runs an effect. It models a store that
has already held mixed signal values when the timed numeric reads begin. Use `--no-prelude` to
measure the effect of that setup explicitly. See the [store prelude](suites/store/prelude.ts).

## Choose what enters the result

- **Timings** enter the geomean by default. List a case in `excludeFromAggregate` when it answers a
  separate question and should appear only as an individual timing.
- **Heap measurements** belong to groups listed in `heapGroups`. Return samples in bytes per object
  with an operation count of 1. Engines without heap readings skip these groups.
- **Bundle size** needs its own consumer. Define `size.entries` for representative imports and
  calls, then use `size` to see the minified and Brotli bytes. Timing the adapter does not measure
  what an application ships.

## Verify the suite

Run these commands from the repository root with the path to your suite.

```sh
bun run bench list ./study/suite.ts
bun run bench run ./study/suite.ts --mode=smoke --keep
bun run bench plan ./study/suite.ts
```

Check that the listing has the intended baseline, candidates and case order. Smoke must exercise the
result checks and return all supported rows. Inspect the emitted code for the timed operation and
any prelude. In the first full-size report, check operations per sample and the shortest candidate's
median sample duration. If a clock step is as large as the change you need to detect, increase the
work per sample and verify the suite again. Follow the [measurement walkthrough](README.md) for
confirmation.
