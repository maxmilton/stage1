# Write a benchmark suite

See the [glossary](../docs/GLOSSARY.md#benchmarks) for the meanings of suite, case, group,
variant, column, engine, round, result cell, group cell, and pass. Existing generated group
functions retain their historical `*Suite` names for stable measured and diagnostic identities.

Start with a question and a unit. For a list deletion, decide whether one operation means deleting
one row from an already mounted list or mounting and then deleting it. In the reconcile suite,
setup restores each list before every sample, the timed callback performs only the forward edit,
and a check verifies the resulting DOM order. This prevents a fast implementation that skips work
from winning. See [the workload](suites/reconcile/cases.ts).

Export a `suite` implementing [Suite](tool/suite.ts) from a dedicated directory's `suite.ts`.
Give it a stable name for its record history. Run any of these commands with a built-in suite name
or a relative or absolute path to the external file:

```sh
bun bench/tool/bench.ts run ./study/suite.ts --mode=smoke
bun bench/tool/bench.ts plan ./study/suite.ts
```

1. **Describe the experiment.** Declare ordered case names in groups. A group runs in one fresh
   process or page per column per round. Keep case names unique across groups. Choose baseline-first
   default columns, headline cases in `picks`, and page engines for a DOM workload.
2. **Supply variants.** List them in `variants()`. In `load()`, validate each adapter and return its
   `LoadedVariant` metadata and cases it cannot run. The tool records those cases as n/a. For suites with file-based adapters, `BENCH_VARIANTS` selects an external adapter directory. Use `stage1/src/…` imports
   for the library under study so a different root can supply it.
3. **Build an entry.** Synchronous adapter suites can use `adapterEntry` as in the
   [lease suite](suites/lease/suite.ts). A custom entry sets `benchLoaded` and calls
   `benchReport(rows, error)` once, after its work completes. Each row carries its name, operation
   count per sample, and sample durations in milliseconds. Return every runnable case in the selected group exactly once. Use equal timing operation counts
   across columns and rounds on each engine. Declare unsupported cases in the variant metadata. Use the shared [sampling helpers](tool/hosts/common.ts) to scale smoke runs and separate
   setup and teardown from timed work.
4. **Declare measurement semantics.** Timing cases contribute to the geomean by default. Put
   heap measurements in `heapGroups` and report bytes per object. Engines without heap readings
   skip those groups. Use `excludeFromAggregate` for timings that should appear individually but
   would make a combined result misleading. Choose descriptive case names freely.
5. **Reproduce application state.** If the library's hot code normally sees mixed signal values,
   use a `prelude` module exporting `prelude()` to establish those types before each group. The
   generated entry calls it explicitly. Add `size.entries` for representative consumer bundles
   when shipped size matters.
6. **Verify the workload.** Smoke both variants, check observable results, selected rows, operation
   counts, and emitted code. Inspect sample duration in a full-size run before relying on ratios.
   For a library revision comparison, use the same adapter with two column roots. The
   [walkthrough](README.md) shows the commands.
