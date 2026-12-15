# Benchmark methodology

Use this guide with the JSON from a benchmark run. To choose a workload and collect a record, start
with the [measurement walkthrough](README.md).

## Reading a report

Run `bun run bench report <record.json> --cases`. Read the header first. Check the suite, source
trees, case selection, prelude, minifier, engine builds and stop reason. A smoke record uses smaller
workloads. For a timed record, check the number of clean rounds for the engine and cases your
decision depends on.

A **round** runs each selected engine and group. Within each engine and group, the runner shuffles
the columns using the recorded seed. Each column gets a fresh process or page and takes several
samples. The round is the unit of replication. Taking more samples within one process cannot
establish agreement across rounds.

### Case and aggregate estimates

| Report entry          | How to read it                                                                                                                                                                                                                                                                                       |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Baseline ns/op        | Median time per operation. Check the operation count and duration per sample. The detailed table flags a timer step large enough to obscure the target change in the shorter of the baseline and fastest candidate samples.                                                                          |
| Pooled ratio          | Candidate median divided by baseline median, pooling samples from rounds in which both ran. A timing ratio of 1.10 means the candidate took 10% longer.                                                                                                                                              |
| Paired estimate and ± | Take each column's median within a round, divide candidate by baseline, then take the geometric mean of those round ratios. The 95% interval uses the variation in their logarithms.                                                                                                                 |
| Geomean               | Combines eligible timed cases. The paired estimate and verdict require complete rounds across the candidate's fixed workload, including the baseline twin when configured. The row gives the complete-round count and a descriptive pooled aggregate. Heap rows measure bytes per object separately. |

A star (`*`) requires an effect of at least 3% for a case or 1% for a geomean. With an A/A twin
configured, the effect must also exceed the twin's deviation from 1. A two-sided 5% sign test
requires enough paired rounds on the estimated side of 1 (all six of six, or at least 14 of 18, for
example). The rule uses the **pooled** ratio for a case and the **paired** estimate for an
aggregate. A star is a decision about this workload and engine.

The **resolving power** line estimates the smallest change the rule would catch 80% of the time on a
judged engine, separately for the geomean and the median case. It uses the run's clean round counts
and the variation in its A/A log ratios. An unmarked 2% change in a case with 5% estimated
sensitivity leaves the question open. With too few complete rounds the report flags insufficient
coverage. Without usable A/A data the sensitivity is unknown.

Two marks call for inspecting the round data. A `~` means the candidate or baseline process medians
split into two clusters. A `!` means the pooled case ratio falls outside the paired estimate's
interval. Inspect the samples in the JSON and the history of cases in that group before attributing
the difference to a compiler tier.

## Machine noise

A **cell** is one round of one group on one engine, across all columns. A **pass** is an attempt
to run those columns in order, including the original attempt or a redo. A **result cell** stores
the operation count and samples of one case, column and engine across rounds. The runner
measures CPU busy outside the run over each process or page's lifetime. By default the loud threshold is
`min(1, available CPUs / 8)` cores, and the clean threshold is half of that. Read the actual
thresholds in the record. A burst can contaminate one cell even when the round's mean load is low.

- **Before a timed round**, the runner checks for competing benchmark processes and waits for three
  consecutive 100 ms windows at or below the clean threshold.
- **After an unclean pass**, it waits for quiet. When the budget allows, it repeats a timed cell
  once with every column in the original order. A complete, successful redo replaces the whole first
  pass.
- **When analysing the record**, an unclean counted process removes that entire cell's timing
  samples from every column. Heap readings remain available. The gate line reports waits, redos and
  exclusions. Use the case and aggregate coverage to see what survived.
- **When contention persists**, the run can stop `busy` if more than half of the last 20 eligible
  timed cells were unclean or gates consumed five minutes since the last clean timed cell. If a
  gate exhausts the time reserved for it in the budget, the runner can finish the round without
  further gates or redos. A partially completed round contributes no samples.

Inspect preflight warnings, scheduling, steal and per-round load when coverage is poor. The runner
records available CPU and frequency settings, memory pressure and timers that may fire during the
run. `--capped` declares an intentional frequency cap. Keep machine settings consistent between
comparisons. A quiet A/A twin alone cannot rule out contention that affects the candidate
differently.

### Tree accounting

Normally the runner measures its own CPU in a systemd user scope. On Linux without a working user
scope, `BENCH_ACCOUNTING=tree` measures the runner and its descendants through process CPU clocks
and procfs. This requires subreaper support and permission to read the clocks. The record gives the
accounting mode and, for tree reads, retry and inconsistency counts.

Tree accounting has no scope to enforce a memory cap, pin CPUs, or set CPU weight. The CLI refuses
`--mem`, `--pin` and `--weight` in this mode. Container browser engines require the systemd scope. The
[cloud kit](cloud/README.md) probes both accounting paths.

### Small machines

A CPU quota, CPU affinity and the choice of physical cores can affect results differently. In
particular, restricting affinity can change how many CPUs the engines see and how many compilation
or GC threads they start. Compare the host and CPU counts in both records. Confirm a decision that
turns on one case on the target setup.

On a VM, also inspect steal during the measured processes. A host can be quiet at the gate and take
CPU away when the guest starts computing. For remote measurements,
[choose a cloud profile](cloud/README.md#the-cloud-profile) using records from comparable machines.

## Engines

The default judged engines are Bun (JavaScriptCore), Node (V8 TurboFan), and two Chromium
configurations: `chrome` with TurboFan enabled and `chrome-maglev` with Maglev as its highest tier.
Suites may select their own defaults. Read the two Chromium results separately. For tier
investigations, the additional Turbolev, Sparkplug and field-trial configurations are marked
`[information]`. The runner reports their failures. Its own problems and those on judged engines
determine the run's exit status. See the [engine definitions](tool/engines.ts).

### Version gate

Use `bun run bench engines chrome chrome-maglev` to check the installed pair. The version gate
caches a passing result for the build, executable, flags, host environment and check code. To repeat
it, add `--recheck`. On V8 it checks the effective flags, observed tier and compiler traces. On Bun
it checks for optimizing JSC compilation. A loop time alone cannot identify the active compiler. A
time-only gate failure can be retried when the other checks pass.

Before timing, each browser also passes a check in the instance used for the run. The runner checks
Chromium renderer flags each round. A failed version gate leaves the engine `UNSUPPORTED`. Look in the
record's engine check for the reason, in the log for launch errors and in `.flags.txt` for flag
dumps.

### Chrome's headless shell

`CHROMIUM=/path/to/executable` selects an installed Chromium build. Both an override and the
headless shell appear in the engine check. The shell can run on Linux hosts where full Chrome aborts
while creating its ProcessSingleton socket. It differs in renderer layout and field-trial behaviour.
Keep the browser build fixed for direct comparisons. For installation and fallback selection, see
[Chromium in the cloud kit](cloud/README.md#chromium).

### Firefox and WebKit

These information engines use Playwright's pinned Firefox and WPE WebKit. The runner tries the host
build, then a matching local Playwright container image where container accounting is available.
`BENCH_BROWSER_PATH=host` or `container` selects one path. Check the recorded revision, host or
image, timer step and GC behaviour before interpreting a result.

Firefox can request a collection and reports an approximate heap size. WebKit cannot force a page
collection, skips heap groups and has coarser page timing. Both engines consume budget even when only
the judged engines determine the required rounds. Run them separately when their cost would leave
too few rounds for the primary comparison.

## Diagnosing a result

Match the timed engine, column, root, minifier, case selection and prelude. In `diag`, `--case`
names the case to examine and `--cases` filters the workload that runs around it. To diagnose the
walkthrough's isolated `read4` on Maglev:

```sh
bun run bench diag store klass --case=read4 --cases='^read4$' --engine=chrome-maglev --keep
```

For a case timed in a full group, keep the original group selection. Check the diagnostic bundle
hash against `bundles["klass/read"].sha` in the timed JSON. The tool runs each diagnostic pass
separately. Compare its reported ns/op with the timed case before using a trace to explain it.
Tracing can change compilation decisions.

| Question                                                                   | Diagnostic evidence                                                                                                     |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Which tier compiled this function, and why did it deopt or miss an inline? | V8 defaults to `tier,deopt,inline,ic`. Bun defaults to `jsc` for compiles, graphs, inlining and OSR exits.              |
| Did objects share maps or switch to slow properties?                       | `--what=maps` on V8 when the suite supplies an `objects` entry.                                                         |
| Which code ran out of line?                                                | On Node, use `--what=optcode --fn=<regex>` for matching disassembly.                                                    |
| Where did execution spend time?                                            | `--what=profile` on Bun, Node or Chromium. For hardware counters on a supported host, use `--what=perf` on Bun or Node. |

Find the summary and JSON under `bench/records/<suite>/diag/`. With `--keep`, the raw traces and
source-mapped bundles are in `bench/.scratch/`. Firefox and WebKit have no diagnostic passes.

## Records

Runs write `.json`, `.txt`, `.log` and engine flag dumps beneath `bench/records/<suite>/`. The JSON
and text report are updated after each completed round. Preserve the JSON for any result you cite.
It contains the samples and the information needed to reanalyse them. Default names gain a suffix on
collision. An explicit `--name` must be unused.

Use `bun run bench compare <new.json> <old.json>` to check whether ratios reproduce. First verify
the column roots and dirty state, suite and tool hashes, seed, case filter, prelude and minifier in
the two records. The command checks builds, machine and CPU setup, common cases and operation
counts. It compares the paired log ratios against the two runs' combined 95% half-widths, including
the twin's comparison. Those intervals measure variation **within** each run. Inspect misses on the
twin alongside misses on the candidate.

`report`, `compare` and `plan` calculate statistics from stored samples. Older records may lack
per-column source information or explicit case metadata. For legacy records, `mem*` rows count bytes
and `cold*` timings enter the aggregate. Reanalysing an older JSON file can therefore give a
different result from its saved text report. To plan from a particular record or directory, use
`plan --from=<path>`.

## Config and code

Consult the [runner configuration](tool/config.ts) for budgets, timeouts, load thresholds, host
environment and minifier overrides. The [statistics](tool/stats.ts) implement pairing, the sign test
and the power estimate. The [report](tool/report.ts) applies the clean-cell mask and computes
workload coverage.

### Hosts

Engine processes receive the runner's fixed environment, including the inherited PATH and HOME. Bun
and Node hosts run from `/` and load the bundle before importing diagnostic modules. If identical
bundles behave differently between sessions, compare the recorded `hostEnv`, `hostCwd`, engine build
and scheduling.

Install dependencies in the root and then in `bench/`. The benchmark package pins its minifiers and
uses the root's Playwright, TypeScript and lint tools. It also uses the root's lint config, whose
`bench/**` override holds the rules that differ for bench. From `bench/`, run `bun run -b lint` for
its formatter, linter and typecheck, and `flock ~/.cache/stage1-bench.lock bun test tool` for the
harness tests.
