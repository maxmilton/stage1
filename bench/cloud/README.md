# Run benchmarks on a cloud machine

The cloud kit runs a fixed comparison on a Linux VM, CI runner or Claude Code cloud session. It
checks the host, installs the pinned tools, runs the benchmark and packs the records for retrieval.
The default comparison is the store suite's `signals` and `klass` variants. Use `--suite=selftest`
to measure workloads with known changes in the amount of work.

## Start a run

Use a checkout of the revision you want to measure. From its root, preview the commands, collect
fresh machine facts, then start the run with a unique name:

```sh
name=cloud-$(date -u +%Y%m%d-%H%M)
bash bench/cloud/run.sh --name="$name" --dry-run
bash bench/cloud/facts.sh
bash bench/cloud/run.sh --name="$name"
```

The dry run prints the exact columns, engines, case filter and budget. The facts script writes
`bench/records/facts.txt` and `facts.json`. Run it on the measurement host before each session so
its results describe the machine whose records will be packed.

The runner checks CPU accounting, finds or installs the pinned runtimes, installs root and bench
dependencies, then runs the environment checks, smoke, plan and confirmation. Leave the machine free
of other CPU-intensive work until it exits. The timed budget applies to confirmation. Allow
additional time for downloads, setup, engine checks and lock waits. For individual switches and exit
codes, use `bash bench/cloud/run.sh --help`.

### Starting a cloud session

For the repository's Claude Code workflow, make the intended revision available on the remote branch
and select that branch and an environment with package downloads enabled. Setup may need the npm
registry, nodejs.org and the Playwright or Chrome for Testing download hosts. The results workflow
needs permission to push a branch to the repository. On a CI runner or VM you manage, collect the
tarball through your normal artifact mechanism.

From a checkout on the intended branch, the session command is:

```sh
claude --cloud "$(cat bench/cloud/prompt.txt)"
```

The [session prompt](prompt.txt) runs the facts check, starts the runner and waits for both its exit
code and the final `run.sh ends` line in the **live** log. It asks the session to return the tarball
as the only file on a new `bench-results/<name>` branch. The tarball inherits the repository's
visibility and contains machine facts, logs and records. The kit filters files containing recognised
secret values during packing.

## The cloud profile

By default Bun, Node, Chrome TurboFan and Chrome Maglev **share one 20-minute budget**. The kit
selects case names matching `^(?!mem)`. In the store suite that omits the two heap cases. In 14
matched cloud and desktop records, their median bytes per object agreed within 0.033%, while the
heap group consumed 13–18% of cloud process time. Measure heap locally with matching bundles and
runtimes when it matters.

If the decision depends on the two Chromium tiers, spend the same budget on them alone. With records
already retrieved from comparable cloud machines, estimate the comparison locally, then select those
engines on the remote runner:

```sh
bun run bench plan store signals klass --engines=chrome,chrome-maglev --cases='^(?!mem)' --budget=20m --from=bench/records/cloud/store
# On the measurement host, after facts.sh
bash bench/cloud/run.sh --engines=chrome,chrome-maglev --minutes=20
```

On 2026-11-29, five selftest sessions each ran two ten-minute measurements per configuration.
Compared with running all four engines, the Chromium pair could detect a geomean change 0.66 times
as large (90% interval 0.62–0.70), and a median case change 0.74 times as large (0.63–0.87). Most of
the gain came from more rounds. The study did not establish equivalent per-case noise. Three earlier
store sessions also found smaller detectable effects with the V8 pair, but their four-engine control
included heap cases. Read the resolving power from the actual run.

### Validating the profile

To repeat the controlled comparison on one machine, run the facts check, then:

```sh
bash bench/cloud/run.sh --suite=selftest --validate=abba --minutes=10
```

Here `a` is all four engines on every case. `b` is the two Chromium engines with heap cases filtered
out. Selftest has no heap cases, so only the engine selection changes. The runner smoke-tests the control
and plans both configurations. It gives each of the four timed runs ten minutes, in the order
`a1, b1, b2, a2`, so each configuration runs once early and once late. Use the
[validation prompt](prompt-validate.txt) for this workflow in a cloud session.

Validation sets its own engines and case filter and records a refused run as a failure. If smoke removes
the Chromium engines and both selftest configurations run only Bun and Node, the session is a null
control. For the known work ratios and the cases on which to judge them, see
[the selftest suite](../suites/selftest/README.md).

## Results

Check the process exit code and the end of the live `bench/records/<name>/runner.log`. The runner
packs `bench/records/<name>.tgz` before writing its final log line. Check for the packing
confirmation, including on a failed run. The log inside the tarball can therefore end earlier than
the live log.

| Exit | What to inspect                                                                                                                                                         |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0    | The `done` line names the actual engine set and record. If six rounds would not fit, an ordinary run may have succeeded on fewer engines in a `<name>-fallback` record. |
| 1    | Read the confirmation log and any completed rounds. A timed run failed, for example because of insufficient budget or clean coverage, or a judged engine error.         |
| 2    | Check the arguments and whether the run name is already in use.                                                                                                         |
| 3    | Check the tool and runtime pins, systemd user scope, and process-tree accounting probes in the facts and log.                                                           |
| 4    | Inspect the install, browser setup and smoke logs for the failing step.                                                                                                 |

For a returned results branch, substitute its run name below. Unpack it under `bench/records/cloud/`
so local plans do not automatically use the remote machine's round times and noise.

```sh
name=cloud-20261201-0930
git fetch origin "bench-results/$name"
mkdir -p bench/records/cloud
git show "FETCH_HEAD:$name.tgz" | tar -xz -C bench/records/cloud
cat "bench/records/cloud/$name/runner.log"
```

For an ordinary store run, read
`bun run bench report "bench/records/cloud/store/$name.json" --cases`. If the log names a fallback,
use `$name-fallback.json`. Validation records carry the run suffix (for example,
`selftest/$name-b1.json`). Once you have verified the extracted records, the temporary remote branch
can be removed with `git push origin --delete "bench-results/$name"`.

### Comparing with a local run

Match the source revision and dirty state, columns, case filter, engines, prelude, minifier and
seed. Verify the tool, suite and bundle hashes as well as the actual browser build. Use
`bun run bench compare <cloud.json> <local.json>` and read the machine and setup differences first.
Compare the direction and size of the ratios on each engine. Cloud and local runs can give the same
estimate with different uncertainty. Confirm a decision driven by one case on its target machine.
See [Records](../METHODOLOGY.md#records).

## Troubleshooting setup

**CPU accounting.** When the host cannot create a systemd user scope, the kit checks for subreaper
support and access to another process's CPU clock using the pinned Bun. If both checks pass, it uses
tree accounting, which has no memory cap. For the record fields and limits, see
[Tree accounting](../METHODOLOGY.md#tree-accounting).

**Runtime pins.** The kit reads Bun's version from `.bun-version` and Node's from
`.github/.node-version`. For Node it can fall back from nodejs.org to an npm binary. That path
requires the registry integrity check and a matching binary hash in [lib.sh](lib.sh). When updating
the pin, derive the binary hash from the official archive after verifying its signed checksum list
with the Node release keyring. The fallback requires a hash for the version and architecture in use.

### Chromium

The kit tries Playwright's pinned Chromium. If the Playwright download is unavailable, it can fetch
the pinned Chrome for Testing zip or select an installed Chrome. With a ProcessSingleton socket
failure on full Chrome, it tries the pinned headless shell. An override through `CHROMIUM` selects
an executable explicitly. Read the actual selection in the engine check.

For a launch failure, inspect `engines.txt` or the smoke log for the browser's stderr and exit
status. The facts report includes whether the host permits a Unix socket, whether Chrome can write
to `$HOME/.config`, and the available process and thread limits. If Chromium is unavailable or smoke
fails with Chromium selected, the kit drops the Chromium engines and uses the remaining engines,
falling back to Bun and Node when none remain. Check the final engine list before interpreting the
result.
