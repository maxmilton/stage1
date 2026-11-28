# Cloud kit

For a timed run of the bench tool on a machine you do not sit at: a Claude Code cloud session, a CI
runner, a small VM. Such a machine is small (a cloud session's VM is about 4 vCPUs, 16 GB, 30 GB of
disk), its neighbours are invisible, and its time is limited, so a run there needs the checks of
bench/README.md "Small machines" and one more step: getting the records back.

- `facts.sh`: what the machine offers the tool, read without root in 1–2 min: OS, virtualization,
  CPUs and SMT (and whether `/sys/devices/system/cpu/online` is readable), the clocksource, the CPUs
  a process may use, cgroups and the controllers the user manager delegates, whether
  `systemd-run --user --scope` works, and else whether tree accounting can (a subreaper, another
  process's CPU clock, through python3 and through the tool's own tree.ts with the bun on PATH:
  bench/README.md "Tree accounting"), PSI, memory, swap and `/dev/shm`, disk, what a browser needs
  at launch (`ulimit -u` and the threads in use, the cgroup's `pids.max`, whether `$HOME/.config`
  takes a file, whether the sandbox allows `socket()` on AF_UNIX, `socketpair()` and `ptrace` of a
  child: "Chromium"), bun and node against the repo's pins, the hosts the install needs and node's
  package on npm, Playwright's Chromium and its headless shell, whether its browsers directory is
  writable and the newest local Chrome, and 60 s of load from others in the tool's 100-ms
  windows (the share over its loud and clean thresholds for this CPU count), with steal. It prints a
  report and writes `facts.txt` and `facts.json` to bench/records/ (`--out=DIR` elsewhere). It
  prints no environment values (a fixed list of variables by name only) and changes nothing (a
  probe file in each directory it checks for writing is removed at once; the traced child is
  killed).
- `run.sh`: the runner. From the checkout it sits in: tools, the scope (where `systemd-run --user
  --scope` fails, `BENCH_ACCOUNTING=tree` for every step: the run's CPU from its process tree, no
  memory cap; checked with the pinned bun, else exit 3), bun and node at the pins
  (`.bun-version`, `.github/.node-version`; node from npm where nodejs.org is blocked: "node"),
  `bun install` (the root, then bench/), Chromium at Playwright's pin (else the newest local
  Chrome; where it aborts at launch in its ProcessSingleton, Chrome's headless shell at the pin:
  "Chromium"), then `env`, `engines`, a smoke run, `plan`, and one timed A/B,
  `run store signals klass --mode=confirm`, with its A/A twin, filling `--minutes` (default 20,
  the tool's longest run) with as many rounds as fit (`--rounds=999`: the budget stops it). Its
  engines and cases are the cloud profile's ("The cloud profile"), or `--engines=LIST` and
  `--cases=RE` for the smoke run, the plan and the timed run alike. When the tool refuses for
  fewer than 6 rounds, the first smaller engine set its error names whose 6 rounds fit the time
  left runs in that time (the advice plans from quiet walls, so under load it can be refused
  again). Without a Chrome, or when the smoke run fails with the chrome arms, the chrome arms are
  left out of every later step (bun and node when none is left). `--validate` runs two timed
  runs instead ("Validating the profile"). Last it packs `bench/records/<name>.tgz` and logs
  `run.sh ends: …`. Its first log line names the CPU model (sessions differ: "What cloud
  machines showed"). `--dry-run` prints the steps; the header of `run.sh` lists its options and
  exit codes (0 done, 1 the timed run ended in an error, 2 usage, 3 the tool cannot run here, 4
  setup failed; every exit after the start, a SIGTERM's too, writes the tarball).
- `lib.sh`: the functions `run.sh` and `facts.sh` source that bench/tool/cloud.test.ts tests:
  the tarball's secret filter, the fallback engine set read from the tool's refusal, the engines
  without the chrome arms, a command line as text for the log, the CPU model, the npm
  downloads (the registry's integrity; node's `bin/node` against the kit's sha256), Chrome for
  Testing's zips, the newest local Chrome, a headless launch of Chrome and the pick of the headless
  shell where full Chrome aborts in it, and whether a directory takes a file (facts.sh's write
  probe).
- `prompt.txt`: the cloud session's prompt ("Starting a cloud session"); `prompt-validate.txt`
  the prompt of a validation session ("Validating the profile").

`run.sh` writes only under the checkout, `~/.cache/stage1-bench` (the tool's caches, bun's package
cache under `bun-install/`, and bun or node at the pins under `runtimes/` when the machine's are
other versions), the lock `~/.cache/stage1-bench.lock` and Playwright's browser cache
(`~/.cache/ms-playwright`), besides the installers' temporary files and what bun and the browsers
keep under `$HOME` themselves (bun's caches, Chrome's `~/.config` entry, fontconfig's and dconf's
caches). Its own package cache means a
local run downloads the packages once more. It pushes nothing and leaves out of the tarball any
file that holds a line (8 characters or more) of the value of a variable whose name looks secret
(TOKEN, SECRET, PASS, KEY, AUTH, CRED; not a value that names an existing path) or a proxy URL's
user info. It packs whatever `facts.txt` and `facts.json` bench/records/ holds, so run `facts.sh`
first, also locally. As root with systemd as PID 1 and no user manager, it starts `user@0.service`
and stops it at the end, with `user-runtime-dir@0.service` when that was not running before
(likely: that removes `/run/user/0` again).

## node

`run.sh` takes node at the pin from nodejs.org, checked against its `SHASUMS256.txt`. Where
nodejs.org is blocked (a chat session's sandbox reaches only registry.npmjs.org and github.com),
it takes `bin/node` from the npm package `node-linux-<arch>@<version>` (node-bin-gen's republish of
nodejs.org's builds, published from GitHub Actions with provenance): the tarball checked against
the registry's sha512 integrity, and `bin/node` against the sha256 the kit pins (`lib.sh`
`node_sha256`), which is the hash of the `bin/node` inside nodejs.org's own tarball (for v26.13.1
on 2026-11-28: the tarball matched `SHASUMS256.txt`, whose signature verified with a key from
github.com/nodejs/release-keys, and the npm package's `bin/node` was byte-identical). A version or
architecture without a pinned hash is not taken from npm (exit 3). On a node bump,
bench/tool/cloud.test.ts fails until the pin follows `.github/.node-version`. The pin is the npm
path's only trust anchor, so compute it from a tarball whose `SHASUMS256.txt` a release key signed
(`gpgv` against nodejs/release-keys' keyring, with a throwaway `GNUPGHOME` that leaves your own
GnuPG setup alone; checked 2026-11-28):

```sh
V=v$(cat .github/.node-version); cd "$(mktemp -d)" &&
  curl -fsS -O "https://nodejs.org/dist/$V/SHASUMS256.txt" -O "https://nodejs.org/dist/$V/SHASUMS256.txt.sig" \
    -O "https://nodejs.org/dist/$V/node-$V-linux-x64.tar.gz" &&
  curl -fsSL -o pubring.kbx https://github.com/nodejs/release-keys/raw/HEAD/gpg/pubring.kbx &&
  GNUPGHOME=$PWD gpgv --keyring ./pubring.kbx SHASUMS256.txt.sig SHASUMS256.txt &&
  grep " node-$V-linux-x64.tar.gz\$" SHASUMS256.txt | sha256sum -c - &&
  tar -xzOf "node-$V-linux-x64.tar.gz" "node-$V-linux-x64/bin/node" | sha256sum   # into lib.sh node_sha256
```

bun comes from npm in every case (`@oven/bun-linux-*`, Oven's own packages), checked against the
registry's integrity only. `facts.sh` reports whether the npm package of node's pin answers and
whether the kit pins its hash.

## Chromium

The tool launches Playwright's Chromium build at the revision the client pins
(`playwright-core/browsers.json`). Playwright downloads it from `cdn.playwright.dev`, which a cloud
session's default network list leaves out. That CDN redirects to Chrome for Testing on
`storage.googleapis.com` (same file, checked 2026-11-28 for 159.0.8154.6), which the list allows,
so `run.sh` uses Playwright's download when the CDN answers (with `--no-remove`: Playwright
otherwise deletes the browsers no checkout it knows of uses) and otherwise fetches the same zip and
unpacks it where Playwright looks (`chromium-<revision>/`, with its `INSTALLATION_COMPLETE`
marker), with `unzip` or else `python3`. With neither source (a chat session's sandbox), the chrome
arms run on the newest Chrome already on the machine (`lib.sh` `newest_chrome`, by `--version`, the
first of equal versions): a complete `chromium-*` build in Playwright's browsers directory, then
`CHROME_PATH`, then `/usr/bin/google-chrome`, through the tool's `CHROMIUM` override. `run.sh`
logs it, the record keeps `CHROMIUM` (`env.vars`), and each chrome arm's check line in the record
and the report says `not Playwright's pinned build: compare only with records of this build` (the
version gate and `compare` key on the version). With no Chrome either, it runs bun and node only.
`CHROMIUM=<executable>` set before `run.sh` skips all of this, with the same note.

Playwright 1.65.1 drives Chrome for Testing 153.0.8010.12, Playwright 1.63.0's chromium-1243, which
every Claude Code image seen so far carries (their `/usr/bin/google-chrome` was 153.0.8010.12 or
158.0.8127.36, the latter unchecked; the Codex image had no Chrome): every check of chrome and
chrome-maglev passed (2026-11-28, a local mirror).

A Chromium launch that fails (the check suite, a timed browser) puts the browser's stderr lines
(without a crash dump's stack frames and registers, so a FATAL line that names the cause stays), its
exit and the launch argv on the problem's line in `engines.txt`, the smoke's log and the record.
Three causes are known. In containers (2026-11-28): a `$HOME/.config` it cannot write (Chrome keeps
its crash database under `$XDG_CONFIG_HOME`, by default `$HOME/.config`, whatever `--user-data-dir`
says, and `--disable-breakpad` or `--crash-dumps-dir` do not avoid it: SIGTRAP, stderr
`chrome_crashpad_handler: --database is required`), and for a user other than root `ulimit -u` at
64 (SIGABRT; 256 ran). Only a writable `$HOME/.config` fixes the first for the tool: an exported
`XDG_CONFIG_HOME` lets Chrome start on its own, but never reaches the tool's browsers, which get the
hosts' fixed environment (bench/README.md "Hosts"). And in a Codex task (Chrome 159, uid 1000 in a
Kata VM, `/sys` hidden), every full Chrome: `FATAL:chrome/browser/process_singleton_posix.cc:297]
Check failed: . socket() failed: Operation not permitted (1)`, then crashpad's `ptrace: Operation
not permitted (1)` and `Received signal 6`. Full Chrome opens an AF_UNIX socket for its
ProcessSingleton before anything else, and no switch skips it (bench/README.md "Chrome's headless
shell"). bun and node ran there, whose spawns need `socketpair()`, and so did the proxy's AF_INET
sockets, so the sandbox likely denies `socket()` for AF_UNIX alone, and `ptrace` (a seccomp
filter, likely: unverified). A container with podman's default seccomp profile, `socket()` on
AF_UNIX and `ptrace` answering EPERM, printed the same three lines. `facts.sh` reports all of these
(`$HOME/.config` by creating a file there; the sandbox by trying `socket()` on AF_UNIX,
`socketpair()` and `ptrace` of a child of its own).

So once Chromium is in place, `run.sh` launches it headless once (`--dump-dom about:blank`, 30 s at
most, under the lock: `lib.sh` `launch_check`). Where that aborts in the ProcessSingleton
(`lib.sh` `chrome_pick`), it installs Chrome's headless shell at the same pin, which has no
singleton, as it does the full build: Playwright's download when the CDN answers, else Chrome for
Testing's `chrome-headless-shell-linux64.zip` from storage.googleapis.com (the CDN redirects to the
same file: 131,851,262 bytes for 159.0.8154.6, checked 2026-11-28), unpacked where Playwright looks
(`chromium_headless_shell-<revision>/`, with its marker); it launches the shell the same way and
points `CHROMIUM` at it. The chrome arms then run on the shell, as another build: its version
(`… headless shell`), its own gate entry and its note, and `compare` flags it against full Chrome.
Any other failure only logs its first FATAL line (else its last), and the smoke run decides as
before: when it fails with the chrome arms, `run.sh` runs it once more with bun and node and times
those two.

## The cloud profile

How `run.sh` spends a cloud run's 20 min. By default it times bun, node, chrome and chrome-maglev
(`--engines`) on every case but the mem group's (`--cases='^(?!mem)'`: the store suite's mem4 and
mem16, the only cases whose names start `mem`).

- **No mem.** mem cases count bytes, which do not depend on the machine: in 14 records of
  2026-11-27/28 (seven cloud sessions, seven runs on this desktop; the same bundles and runtimes)
  every engine's mem medians matched within 0.033%. Single samples did not: chrome mem4's could
  sit 2.7–3.4% off their median, so read medians. The mem group took 13–18% of a cloud run's
  process time, and each group runs in processes of its own, so leaving it out leaves the other
  groups' JIT state as it was. Take mem from a local run of the same commit (`--cases=^mem`, or
  the full suite).
- **The budget sets the rounds.** `--rounds=999` is above any count that fits, so a run of bun
  alone (about 9 s a round without mem on 4 vCPUs) can fit about 114 rounds in 20 min, where
  `--rounds=99` would have stopped it.
- **Fewer engines, more rounds.** Cloud noise came from short slowdowns inside single processes,
  one or two cases long, that pairing did not cancel and that the load counters did not see on
  Claude Code machines. More rounds are what resolve them, so when one or two engines decide, a
  run of those alone (`--engines=chrome,chrome-maglev`, the V8 pair) gives them about twice the
  rounds of a four-engine run. Resampling the recorded rounds of three Claude Code cloud sessions,
  and assuming an engine's noise does not depend on the others in the run (what "Validating the
  profile" tests), the V8 pair at 37 rounds resolved geomeans from 1.9% and cases from 4.9% at 80%
  (medians over its engines), where all four at 20 rounds resolved 2.8% and 6.4%; without mem it
  fits a few more rounds. Per group the cloud resolves little either way (four engines: create
  4.5–9.2%, track 6.3–15.4%, batch 6.0–12.5% per group geomean): judge groups there mainly on
  read and write.
- **Size it locally first.** `bun bench/tool/bench.ts plan store signals klass
  --engines=chrome,chrome-maglev --cases='^(?!mem)' --budget=20m --from=bench/records/cloud/store`,
  where "Results" unpacks earlier sessions' records (without any, `plan` uses the built-in local
  σ, which is optimistic for the cloud). Read each session's own resolving-power line before taking a missing `*` for no
  change: sessions differ (the median case's 80% reach was 3.7–4.8% in one Claude Code cloud
  session and 8.5–12.2% in another).

## Validating the profile

The profile's gains above come from a model of past records. `run.sh --validate[=ab|ba]` tests
them in one session: two timed runs back to back, each of `--minutes` (default 20, so about 50
min in all with the setup), as records `<name>-a` and `<name>-b`, in the given order (default
`ab`), both in the tarball:

- a, the control: bun, node, chrome and chrome-maglev on every case, mem included, as the kit ran
  before the profile;
- b, the profile: chrome and chrome-maglev without mem (bun and node where the chrome arms are
  left out, as in a Codex task without a working Chrome).

The smoke run takes the control's engines and cases, `plan` runs for both, and no smaller engine
set replaces a refused run: the control's 6 rounds took about 4.5–5.5 min on 4 CPUs (four engines
with mem), so below about 6 `--minutes` the tool refuses it and `run.sh` exits 1. `--engines` and
`--cases` do not go with it. `prompt-validate.txt` is its session prompt: alternate the order
between sessions, since engine noise can drift within a session:

```sh
claude --cloud "$(cat bench/cloud/prompt-validate.txt)"                      # ab
claude --cloud "$(sed 's/--validate=ab/--validate=ba/' bench/cloud/prompt-validate.txt)"  # ba
```

Then, per session: each record's resolving-power line (`report`), the control's mem medians
against a local run's, and the profile against the control,
`bun bench/tool/bench.ts compare bench/records/cloud/store/<name>-b.json bench/records/cloud/store/<name>-a.json`.
Run sessions one at a time, and note each one's CPU model (the log's first line): records of one
day so far ran on Xeons at 2.1 and 2.3 GHz in Claude Code sessions (the noisiest on the 2.1-GHz
one) and on a Xeon Platinum 8573C, its clock not named, in Codex tasks.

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
     With registry.npmjs.org alone `run.sh` still runs: node from npm, and the chrome arms on a
     Chrome the machine has ("node", "Chromium").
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
`bench-results/<name>` with no history, and nothing else. `prompt-validate.txt` is the same for
`run.sh --validate=ab`, with waits for its two runs (about 50 min; the background task's 2-h
limit covers them) and both records' lines in the report.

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
bun bench/tool/bench.ts report bench/records/cloud/store/$N.json   # --validate: $N-a.json, $N-b.json
git push origin --delete "bench-results/$N"
```

## Comparing with a local run

Run the same A/B locally at the same commit, with the cloud run's seed, engines and cases (its
record and report show them), so both runs use the same column orders:
`bun bench/tool/bench.ts run store signals klass --mode=confirm --engines=<same> --cases=<same> --seed=<seed>`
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

## What cloud machines showed

The first session (2026-11-27) settled some of it: no systemd user manager, no D-Bus and a tmpfs at
`/sys/fs/cgroup` without controllers (the kit stopped there at once; `run.sh` now runs tree
accounting instead), 4 vCPUs (Xeon at 2.1 GHz, one thread per core), the tsc clocksource, steal
0.02% and 0.012 cores of load from others at rest, `unzip` present, `cdn.playwright.dev` blocked.

Six runs of the kit (2026-11-28):

- Three Claude Code cloud sessions (4, 4 and 2 vCPUs; Xeon at 2.1 or 2.3 GHz, so the CPU differs
  between sessions): exit 0 with all four arms, 17–20 rounds in 20 min, 0 unclean cells of 408–480,
  1–2 gate waits of 0.3 s. Tree accounting worked (subreaper and clocks; 0 reads still
  inconsistent), `PLAYWRIGHT_BROWSERS_PATH` (holding chromium-1243) was writable for the Chrome for
  Testing download, `/dev/shm` was the machine's memory (16 or 8 GB), and `bun install` worked
  behind the proxy. The agent's waits stayed under the clean threshold.
- A chat session's sandbox (2 vCPUs, 8 GB; only registry.npmjs.org and github.com reachable; Chrome
  for Testing 153 at `/usr/bin/google-chrome` and as chromium-1243): exit 3, node had no source.
  `run.sh` now takes node from npm and runs the chrome arms on that Chrome ("node", "Chromium"). A
  local mirror ran to exit 0 with all four arms, node from npm and the chrome arms on Chrome 153
  with their note: the Playwright image as root on 2 of the host's 16 CPUs (a cpuset, so the tool
  counted load on those 2 CPUs' /proc/stat lines, where the sandbox, 2 CPUs online, counts the
  whole machine's: the Codex mirror's path), on an internal network whose one way out was a proxy
  to registry.npmjs.org and github.com, Chrome for Testing 153 as chromium-1243 and
  `/usr/bin/google-chrome`; 6 rounds in an 8-min budget, 0 of 144 cells unclean.
- A Codex task (9 vCPUs of a Kata VM, uid 1000, `/sys` mostly hidden: no
  `/sys/devices/system/cpu/online`, no `/sys/fs/cgroup`): the tool read 1 CPU there, so 0.0625
  cores clean, and stopped `busy` after 0 rounds. With 9 CPUs (clean 0.5) every cell of its first
  round, and of both smokes, would have been clean (at most 0.37 cores). The tool now reads
  /proc/stat's per-CPU lines there (bench/README.md "Machine noise"). Its load readings already
  counted all 9 CPUs; only the thresholds, and the preflight's steal share (per 1 CPU), were off.
  Steal there was 0.03% at rest (at most 0.19 cores in a 100-ms window) but 0.25 cores on average
  during the run's processes, up to 0.59: the VM's host contends while the run computes. That is
  more than the 0–0.37 cores those processes read busy outside the run, so time stolen from the
  run's own threads likely counts in their CPU clocks too and cancels out of that reading. Its
  Chrome 159 died at launch ("Chromium"). A local mirror (the Playwright image as uid 1000, all of
  `/sys` and `/proc/pressure` masked, no cpuset: the host's 16 CPUs online and allowed, Codex's
  whole-machine path; out only through a proxy that refused cdn.playwright.dev) read its CPUs from
  /proc/stat (0.5 cores clean), ran 9 rounds of all four arms in an 8-min budget with 0 of 216
  cells unclean, and Chrome 159 launched.
- A second Codex task (the same machine type): the tool read 9 CPUs, the chrome arms' checks kept
  Chrome's stderr, the ProcessSingleton's FATAL ("Chromium"), the smoke dropped them, and bun and
  node ran 37 rounds in 20 min to exit 0, 0 of 444 cells unclean. `run.sh` now runs Chrome's
  headless shell there. A local mirror of it (the Playwright image as uid 1000 on 9 of the host's 16
  CPUs, all of `/sys` masked, a seccomp profile that answers EPERM to `socket()` on AF_UNIX and to
  `ptrace`, out only through a proxy that refused cdn.playwright.dev, nothing downloaded yet)
  printed the Codex task's FATAL for full Chrome, then took the shell's zip from
  storage.googleapis.com and ran 9 rounds of all four arms, the chrome arms on the shell with their
  note, in an 8-min budget to exit 0, 0 of 216 cells unclean. Without that profile the same
  container, the shell already in place, kept full Chrome (9 rounds, exit 0, 0 of 216); `compare` of
  the two flagged `build changed` on both chrome arms, their klass geomeans within (1.007 against
  1.013, 1.444 against 1.448).

Still open: whether a background command survives a session's pause (`run.sh`'s clock line flags a
gap), and whether the headless shell starts in a Codex task itself (in the mirror only, so far).
