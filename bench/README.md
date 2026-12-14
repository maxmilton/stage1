# Benchmarking Stage1

How much does a prototype getter add to a signal read? The `store` suite compares two ways to
read the same four signal-backed fields. The `signals` variant calls `get` on
each signal. The `klass` variant reads through a getter on the class prototype. The `read4` case
reports time per field read.

## Commands

Run these commands from the repository root on Linux. Install the project dependencies first so the
benchmark package can use the root's Playwright and TypeScript installations. Then list the suites
and inspect `store`.

```sh
bun install --frozen-lockfile && (cd bench && bun install --frozen-lockfile)
bun run bench list
bun run bench list store
```

Each command accepts `--help`. If the pinned Chromium build is missing, install it with
`bun playwright install --no-shell chromium`. The runner uses a systemd user scope by default. On a
host without one, see [Tree accounting](METHODOLOGY.md#tree-accounting).

## Choose the comparison

The first column is the baseline. Select the exact case and keep the same selection through
confirmation. Running another case first in the same process can change what the JIT compiles.

```sh
engines=chrome,chrome-maglev
bun run bench run store signals klass --case=read4 --engines="$engines" --mode=smoke --keep
```

Smoke runs one shortened round by default. Check that both engines passed, both columns ran `read4`,
and the report identifies the intended source tree. Use the kept bundles to inspect the code. Smoke
timings help the planner estimate the cost of a full round.

## Plan and measure

Plan for the smallest change that would affect your decision. Here the target is a 5% change in a
single case with a ten-minute budget. For a release decision, record the maximum acceptable
regression alongside the workload, measured baseline and engine build.

```sh
bun run bench plan store signals klass --case=read4 --engines="$engines" --target=case:5% --budget=10m
```

Read the estimated time per round and its source. The planner labels estimates borrowed from other
workloads. Run the confirmation command it prints from the same directory. If six rounds cannot fit,
narrow the engine or case selection and plan again. If the run fits but the target is out of reach,
report that limit or give the comparison more time.

Both `screen` and `confirm` use full-size samples. Their default budgets are ten and twenty minutes
respectively. By default each adds a separately bundled copy of the baseline (`signals~aa`). This
A/A comparison measures how far two copies of the same code diverge in that run.

The runner takes the shared machine lock itself. Queue additional runs directly and keep builds,
tests and other CPU-intensive work off the machine while it measures. For work outside the runner,
check for idle, acquire `~/.cache/stage1-bench.lock` with `flock`, and check again. If the machine
is busy, release the lock before waiting.

## Memory limits for agent sessions

Before a memory-intensive build, test run, or benchmark on a shared Linux host, start one watchdog
from a shell inside the agent session.

```sh
bench/tool/watchdog.sh &
```

Check `~/.cache/stage1-bench/watchdog.log` for a `watchdog start` entry with the session PID. The
script finds the nearest `claude` or `codex` ancestor. If detection fails, pass the session PID as
the first argument.

The watchdog raises workers' OOM scores where permitted and can kill them when memory limits are
crossed. Check the log after exit status 137. For limits and overrides, see the
[script header](tool/watchdog.sh).

On hosts with a systemd user manager, use `--mem` to cap a benchmark. For other heavy commands,
follow the idle and lock checks above, then run the command in a capped systemd user scope.

```sh
systemd-run --user --scope --quiet -p MemoryMax=3G \
  -p MemorySwapMax=0 choom -n 1000 -- bun test
```

Exercise kill behavior against stand-in processes with the [watchdog tests](tool/watchdog.test.ts).

## Read the result

Run `bun run bench report <record.json> --cases` with the JSON path printed by the runner. Check the
stop reason, engine checks and clean-round counts. In each engine's `read4` row, a
candidate/baseline time ratio above 1 means the getter took longer.

For example, these are the `read4` results from `main-s2`, a **full-suite** store run on 2026-11-26
(18 rounds, Chrome for Testing 159.0.8154.6). The pooled ratio compares the columns' median samples.
The paired estimate compares the columns within each round and carries the 95% interval.

| Engine          | Signals per read | Klass / signals, pooled | Klass / signals, paired | Signals twin / signals, pooled |
| --------------- | ---------------: | ----------------------: | ----------------------: | -----------------------------: |
| Chrome TurboFan |         0.949 ns |                    1.01 |              1.02 ±2.3% |                           1.01 |
| Chrome Maglev   |          1.44 ns |                  2.00\* |              2.00 ±1.0% |                          1.003 |

On TurboFan the candidate and twin both measured about 1% above baseline on the pooled estimate. The
report estimated that a 3.4% change in the median case would be detected 80% of the time. On Maglev
the getter took twice as long and cleared the tool's decision rule (`*`). Give the result for each
engine. To interpret the marks, coverage and resolving power for your own run, see
[Reading a report](METHODOLOGY.md#reading-a-report).

## Compare source changes

Plain variant names use the suite's default library tree, including uncommitted changes. Use
`--root=/path/to/worktree` for a shared root. To compare two revisions within the same rounds, give
each column a `label=variant@root`. These commands assume the baseline revision is checked out at
`../baseline`.

```sh
bun run bench run reconcile before=current@../baseline after=current@. --mode=smoke
bun run bench plan reconcile before=current@../baseline after=current@.
bun run bench size reconcile before=current@../baseline after=current@. --json=bench/records/reconcile-size.json
```

Both columns run the same suite and adapter. The bundler resolves Stage1 source imports, including
those from the prelude, against each column's root. Check the resolved roots in the plan. The size
command compares representative consumer bundles in minified and Brotli bytes. Keep
`bench/records/reconcile-size.json` with the timing record.

## Config and code

- For runner settings, package dependencies and harness tests, see [Config and code](METHODOLOGY.md#config-and-code).
- To explain a surprising ratio, [diagnose the timed bundle](METHODOLOGY.md#diagnosing-a-result).
- To check whether a result reproduced, [compare the records](METHODOLOGY.md#records).
- To measure a new workload, [write a suite](SUITES.md).
- To run on a VM and retrieve the records, use the [cloud kit](cloud/README.md).
- For historical Chromium engines representative of connected TVs, use the [CTV kit](ctv/README.md).
