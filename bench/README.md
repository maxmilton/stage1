# Benchmarking Stage1

How much does reading a handwritten class accessor cost compared with reading a signal directly?
The `store` suite can answer that question on several engines using the same workload. Run the
following commands from the repository root.

## Choose the comparison

Install the repository dependencies and bench's pinned minifiers, then inspect the suites.

```sh
bun install && (cd bench && bun install)
bun run bench list
bun run bench list store
```

Use `list store --json` to read the same metadata from a script. Each command accepts `--help`.

The first column is the baseline. Here `signals` reads a record of signals and `klass` exposes
them through prototype getters and setters. The `read4` case counts individual reads. Select
that exact case so related names such as `read4_after` do not change what runs before it.
Keep the same filter through confirmation because earlier cases can change JIT state.

```sh
E=chrome,chrome-maglev
bun run bench run store signals klass --case=read4 --engines="$E" --mode=smoke --keep
```

Check the printed cases, columns, and engine checks. Smoke shrinks the workload and runs one
round. Use its bundle hashes and the kept files to verify which code ran. Reserve performance
decisions for full-size runs.

## Plan and measure

```sh
bun run bench plan store signals klass --case=read4 --engines="$E" --target=case:5% --budget=10m
```

When the plan fits, copy its confirmation command and run it in the same shell and directory.
The planner prefers measured walls for the same selection and labels borrowed estimates. If the desired precision will not
fit, narrow the comparison or run each engine separately. Timed runs need at least six rounds.
Screen and confirm both use full-size samples and automatically add a separately bundled copy
of the baseline, `signals~aa`, to measure noise. Their default budgets are 10 and 20 minutes.

The runner acquires the shared machine lock and checks for quiet. Queue additional runner commands
directly. Keep other builds, tests, and timing off the machine during measurement. For work outside
the tool, check for idle, acquire `~/.cache/stage1-bench.lock` with `flock`, and check again.
Release the lock before waiting for the machine to become idle.

## Read the result

Run `bun run bench report <record.json> --cases` on the JSON path printed by the runner. Start with
the baseline time per operation, the candidate/baseline ratio, and the identical baseline twin.
These are selected `read4` values from a full-suite store run on 2026-11-26 (`main-s2`, 18 rounds):

| Engine          | Signals per read | Klass / signals | Signals twin / signals |
| --------------- | ---------------: | --------------: | ---------------------: |
| Chrome TurboFan |         0.949 ns |      1.01 ±2.3% |             1.01 ±1.0% |
| Chrome Maglev   |          1.44 ns |     2.00* ±1.0% |            1.003 ±0.9% |

On TurboFan the accessor and the identical twin both measured about 1% above baseline. On Maglev
the accessor took twice as long while the twin stayed near 1. The star means the change cleared
the effect floor, the twin's deviation, and the paired-round sign test. The report labels the pooled ratio and gives the paired estimate with its own interval.
The detailed table shows the shortest candidate median sample and flags a clock step as large as the target change.
The ± describes uncertainty
in the per-round estimate. Read the resolving-power line before interpreting an unmarked result.
In this run the estimated change detectable 80% of the time for a median case was about 3.4% on
TurboFan. Report engines separately because application code can spend substantial time in Maglev.

## Compare source changes

Plain columns use this checkout's working tree. Use `--root=/path/to/worktree` to select another
source tree for all columns. To compare the same implementation across two worktrees in randomized
paired rounds, give each column a label, variant and source root:

```sh
bun run bench run reconcile before=current@../baseline after=current@. --mode=smoke
bun run bench plan reconcile before=current@../baseline after=current@.
bun run bench size reconcile before=current@../baseline after=current@.
```

Use a fixed baseline tree for a decision that needs to be reproducible. Suite code comes from the
selected suite. Library imports in each bundle, including the prelude, resolve to that column's
tree. The first column's A/A twin uses its tree too.

## Follow up

- Use `size store signals klass` for a consumer's minified and Brotli bytes with the pinned minifiers.
- Use `diag store klass --case=read4 --cases='^read4$' --engine=chrome-maglev` to investigate JIT
  behaviour in separate diagnostic passes.
- Use `compare <new.json> <old.json>` to check whether ratios reproduce across two runs. Check their
  cases, roots, prelude, engine builds, and minifiers first.
- Keep the JSON and text report from `bench/records/<suite>/` with the experiment. Default names
  receive a suffix on collision. An explicit `--name` must be unused.

See the [suite authoring guide](SUITES.md), [methodology and diagnostics](METHODOLOGY.md), and
[cloud instructions](cloud/README.md).
