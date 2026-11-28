# Cloud kit

For a timed run of the bench tool on a machine you do not sit at: a Claude Code cloud session, a CI
runner, a small VM. Such a machine is small (a cloud session's VM is about 4 vCPUs, 16 GB, 30 GB of
disk), its neighbours are invisible, and its time is limited, so a run there needs the checks of
bench/README.md "Small machines" and one more step: getting the records back.

- `facts.sh`: what the machine offers the tool, read without root in 1–2 min: OS, virtualization,
  CPUs and SMT, the clocksource, the CPUs a process may use, cgroups and the controllers the user
  manager delegates, whether `systemd-run --user --scope` works, and else whether tree accounting
  can (a subreaper, another process's CPU clock, through python3 and through the tool's own tree.ts
  with the bun on PATH: bench/README.md "Tree accounting"), PSI, memory, swap and `/dev/shm`, disk,
  bun and node against the repo's pins, the hosts the install needs, Playwright's Chromium and
  whether its browsers directory is writable, and 60 s of load from others in the tool's 100-ms
  windows (the share over its loud and clean thresholds for this CPU count), with steal. It prints a
  report and writes `facts.txt` and `facts.json` to bench/records/ (`--out=DIR` elsewhere). It
  prints no environment values (a fixed list of variables by name only) and changes nothing.
- `run.sh`: the runner. From the checkout it sits in: tools, the scope (where `systemd-run --user
  --scope` fails, `BENCH_ACCOUNTING=tree` for every step: the run's CPU from its process tree, no
  memory cap; checked with the pinned bun, else exit 3), bun and node at the pins
  (`.bun-version`, `.github/.node-version`), `bun install` (the root, then bench/), Chromium at
  Playwright's pin, then `env`, `engines`, a smoke run, `plan`, and one timed A/B,
  `run store signals klass --mode=confirm`, with its A/A twin, filling `--minutes` (default 20,
  the tool's longest run) with as many rounds as fit. When the tool refuses for fewer than 6
  rounds, the first smaller engine set its error names whose 6 rounds fit the time left runs in
  that time (the advice plans from quiet walls, so under load it can be refused again). A smoke
  run that fails with the chrome arms runs once more with bun and node, which the rest then uses.
  Last it packs `bench/records/<name>.tgz` and logs `run.sh ends: …`. `--dry-run` prints the
  steps; the header of `run.sh` lists its options and exit codes (0 done, 1 the timed run ended in
  an error, 2 usage, 3 the tool cannot run here, 4 setup failed; every exit after the start, a
  SIGTERM's too, writes the tarball).
- `lib.sh`: the functions `run.sh` sources that bench/tool/cloud.test.ts tests: the tarball's
  secret filter and the fallback engine set read from the tool's refusal.
- `prompt.txt`: the cloud session's prompt ("Starting a cloud session").

`run.sh` writes only under the checkout, `~/.cache/stage1-bench` (the tool's caches, bun's package
cache under `bun-install/`, and bun or node at the pins under `runtimes/` when the machine's are
other versions), the lock `~/.cache/stage1-bench.lock` and Playwright's browser cache
(`~/.cache/ms-playwright`), besides the installers' temporary files. Its own package cache means a
local run downloads the packages once more. It pushes nothing and leaves out of the tarball any
file that holds a line (8 characters or more) of the value of a variable whose name looks secret
(TOKEN, SECRET, PASS, KEY, AUTH, CRED; not a value that names an existing path) or a proxy URL's
user info. It packs whatever `facts.txt` and `facts.json` bench/records/ holds, so run `facts.sh`
first, also locally. As root with systemd as PID 1 and no user manager, it starts `user@0.service`
and stops it at the end, with `user-runtime-dir@0.service` when that was not running before
(likely: that removes `/run/user/0` again).

## Chromium

The tool launches Playwright's Chromium build at the revision the client pins
(`playwright-core/browsers.json`). Playwright downloads it from `cdn.playwright.dev`, which a cloud
session's default network list leaves out. That CDN redirects to Chrome for Testing on
`storage.googleapis.com` (same file, checked 2026-11-28 for 159.0.8154.6), which the list allows,
so `run.sh` uses Playwright's download when the CDN answers (with `--no-remove`: Playwright
otherwise deletes the browsers no checkout it knows of uses) and otherwise fetches the same zip and
unpacks it where Playwright looks (`chromium-<revision>/`, with its `INSTALLATION_COMPLETE`
marker), with `unzip` or else `python3`. With neither source, it runs bun and node only.
`CHROMIUM=<executable>` (the tool's override) skips this: a cloud VM has a Chrome at
`/usr/bin/google-chrome` (likely Chrome for Testing, of another version), so its records compare
only with records of that build.

## Starting a cloud session

Checked against the Claude Code docs on 2026-11-28 unless marked.

1. **The code.** Commit `bench/` (this kit included) and push the branch to bench. `claude --cloud`
   clones your current directory's GitHub remote at your current branch, not your local checkout;
   when the branch is not on GitHub it prints `Branch <name> is not on GitHub` and starts from an
   older commit. When the Claude GitHub App is not installed on the repository (or
   `CCR_FORCE_BUNDLE=1` is set), it uploads a bundle of the local repository instead: every
   branch's history and uncommitted changes to tracked files (untracked files are left out), under
   100 MB, else the current branch only, else a snapshot of the working tree. A session from a
   bundle can push the results branch only when your GitHub connection has push access to the
   repository.
2. **The environment, once.** At claude.ai/code, the environment selector under the message box:
   add an environment, or edit one from its settings icon.
   - Network access: **Limited** with **Allow package managers** checked (a new environment's
     default). Its list has every host `run.sh` needs: registry.npmjs.org, nodejs.org,
     storage.googleapis.com, github.com. Adding `cdn.playwright.dev` under **Allowed domains** lets
     Playwright download Chromium itself (optional: the same file comes from storage.googleapis.com).
   - Setup script, optional (`run.sh` downloads what is missing itself, about 100 MB per session).
     It runs as root before the session starts, and the environment is cached when it ends within
     about 5 min. Keep the versions in step with the pins; `run.sh` checks the versions again and
     replaces a wrong or broken copy, but only its own downloads are checked against published
     hashes:

     ```bash
     #!/bin/bash
     # bun and node at the repo's pins, where bench/cloud/run.sh looks before it downloads them
     BUN=1.4.5 NODE=v26.13.1 R=${HOME:-/root}/.cache/stage1-bench/runtimes
     mkdir -p "$R/bun-$BUN/bin" && cd "$(mktemp -d)" && {
       curl -fsSL -O "https://nodejs.org/dist/$NODE/SHASUMS256.txt" -O "https://nodejs.org/dist/$NODE/node-$NODE-linux-x64.tar.gz" &&
         grep " node-$NODE-linux-x64.tar.gz\$" SHASUMS256.txt | sha256sum -c - && tar -xzf "node-$NODE-linux-x64.tar.gz" -C "$R"
       curl -fsSL "https://registry.npmjs.org/@oven/bun-linux-x64/-/bun-linux-x64-$BUN.tgz" | tar -xzO package/bin/bun >"$R/bun-$BUN/bin/bun" &&
         chmod +x "$R/bun-$BUN/bin/bun"
     } || true
     ```

3. **The session.** The prompt is `prompt.txt`. From the checkout, on the pushed branch, after
   picking the environment above with `/remote-env` (the CLI uses that pick, not the web's
   selector): `claude --cloud "$(cat bench/cloud/prompt.txt)"` (bash, zsh, fish 3.4+). Pasting the
   prompt inside double quotes instead would run its backticks and `$(…)` on your machine; a
   command substitution's output is not evaluated again. Or at claude.ai/code pick the repository,
   then the branch in the control after the repository selector, and the environment above, and
   paste the file's contents. Use Auto mode: the docs disagree on Accept edits in a cloud session
   (one page calls it the `default` mode with file edits pre-approved, another says it runs
   without stopping), and Plan waits for your approval. `claude -p "<message>" --cloud
   <session-id>` sends a follow-up; `claude --teleport <session-id>` pulls the conversation into
   your terminal (its branch only once pushed).
4. **Keep it running.** A session's VM pauses after a few minutes without activity, and your next
   message restores it and starts Claude Code again; whether a background command survives that, or
   counts as activity, is not documented (unverified), and a pause inside a timed sample would go
   unseen. So the prompt keeps the session in its turn until the run ends. A paused VM can be
   reclaimed, and a reclaimed one restores no shell command: its git-ignored records are gone. In
   a cloud session a background command may run 30 min, or up to 2 h with a `timeout`; a
   foreground one 2 min by default and up to 10 min, after which it moves to the background. `run.sh` logs the timed
   phase's wall clock against the kernel's uptime and flags a gap over 5 s (a pause or a clock
   step; unverified which a pause shows).

### The prompt

`prompt.txt` asks the session to run nothing else that uses CPU and to print no environment
variables; to run `facts.sh` in the foreground, then `run.sh` in the background with a 2-h
timeout, and to stay in its turn with waits that use no CPU until `runner.log` ends with
`run.sh ends` and the background task reports its exit code; to report facts.sh's report, the
exit code, the log's tail and the record's header, gate line and per-engine geomean and
resolving-power lines; and to push the tarball alone, as the one commit of a new branch
`bench-results/<name>` with no history, and nothing else.

## Results

The records are git-ignored, so the tarball comes back on a branch of its own, one commit with no
history (the session's GitHub proxy lets it push any branch). In a public repository that branch is
public: it holds the machine's facts, the logs and the records (their `env.vars` keep a secret-like
variable only as `(set)`). The session cannot delete branches (the proxy rejects deletions), so
delete it yourself once copied; a deleted branch's commit likely stays fetchable by its SHA for a
while. A session can also have a second, private repository attached and push the branch there
instead (unverified for this flow). Unpack the tarball outside
`bench/records/store/`: `plan` takes walls and σ from the newest record there, and a cloud record
would size your next local plan.

```sh
N=cloud-20261201-0930   # the run's name
git fetch origin "bench-results/$N"
mkdir -p bench/records/cloud && git show "FETCH_HEAD:$N.tgz" | tar -xz -C bench/records/cloud
cat bench/records/cloud/$N/facts.txt bench/records/cloud/$N/runner.log
bun bench/tool/bench.ts report bench/records/cloud/store/$N.json
git push origin --delete "bench-results/$N"
```

## Comparing with a local run

Run the same A/B locally at the same commit, with the cloud run's seed and engines (its record and
report show both), so both runs use the same column orders:
`bun bench/tool/bench.ts run store signals klass --mode=confirm --engines=<same> --seed=<seed>`
(add `--root=<tree>` for a fixed commit: bench/README.md "Commands"). Check that both headers show
the same `code` and `git.root` hashes, tools and prelude, then
`bun bench/tool/bench.ts compare bench/records/cloud/store/<cloud>.json bench/records/store/<local>.json`.
`compare` flags another machine (the CPU model or the virtualization: `machine differs`) and a setup
that differs (CPU counts the engines saw, or the CPUs the runs used): across 16 and 2 CPUs on one
machine geomeans moved by at most ~1.2% between runs, while single cases moved consistently by up to
~18% (bench/README.md "Small machines"), so judge geomeans first and confirm a decision that rests
on one case on the target setup. `compare`'s test is within each run only. Between runs on one
machine with one seed, up to 6 h apart, its limits were about ±2.3% per case and ±0.7% per geomean
at 16 CPUs (~27 rounds) and ±3.1% and ±0.9% at 2 CPUs (~20 rounds), and a klass column still missed
6% of its cases (bench/README.md "Records"). A comparison between a cloud VM and a local run needs
at least those margins, which no measurement covers there yet, and none covers single cases across
setups. Expect the cloud run to mark fewer `*` (fewer rounds, more noise): weigh agreement on side
and size, not equal marks.

## Unverified on a cloud VM

The first session (2026-11-27) settled some of it: no systemd user manager, no D-Bus and a tmpfs at
`/sys/fs/cgroup` without controllers (the kit stopped there at once; `run.sh` now runs tree
accounting instead), 4 vCPUs (Xeon at 2.1 GHz, one thread per core), the tsc clocksource, steal
0.02% and 0.012 cores of load from others at rest, `unzip` present, `cdn.playwright.dev` blocked.
Still for `facts.sh` and `run.sh` to settle: whether tree accounting's subreaper (`prctl`) and other
processes' CPU clocks work on that kernel (a refused `prctl` stops every locked command; unreadable
clocks would leave every cell unclean, `treeReads.inconsistent` close to `reads`; `run.sh` stops at
exit 3 on either), whether `PLAYWRIGHT_BROWSERS_PATH` (set there, holding only another Chromium
revision) is writable for the Chrome for Testing download, the size of `/dev/shm` (Chromium ran with
podman's 64 MB in a local mirror), whether the CPUs and SMT siblings differ between sessions, the
agent's own load while it waits (over the clean threshold, 0.25 cores on 4 vCPUs, it would stop
every run `busy`), and whether `bun install` works behind the session's proxy (the docs name bun as
a package manager with proxy problems). Whether the VM pauses while a background command runs is
left to `run.sh`'s clock line.
