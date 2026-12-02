# Cloud kit

For a timed run of the bench tool on a machine you do not sit at: a Claude Code cloud session, a CI
runner, a small VM. Such a machine is small (a cloud session's VM is about 4 vCPUs, 16 GB, 30 GB of
disk), its neighbours are invisible, and its time is limited, so a run there needs the checks of
bench/METHODOLOGY.md "Small machines" and one more step: getting the records back.

- `facts.sh`: what the machine offers the tool, read without root in 1–2 min: OS, virtualization,
  CPUs and SMT (and whether `/sys/devices/system/cpu/online` is readable), the clocksource, the CPUs
  a process may use, cgroups and the controllers the user manager delegates, whether
  `systemd-run --user --scope` works, and else whether tree accounting can (a subreaper, another
  process's CPU clock, through python3 and through the tool's own tree.ts with the bun on PATH:
  bench/METHODOLOGY.md "Tree accounting"), PSI, memory, swap and `/dev/shm`, disk, what a browser needs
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
  "Chromium"), then `env`, `engines`, a smoke run, `plan`, and one timed run of the suite's
  columns, `run store signals klass --mode=confirm` (`--suite=selftest`: `run selftest base up2
  up5 up10 down5`), with its A/A twin, filling `--minutes` (default 20, the tool's longest run)
  with as many rounds as fit (`--rounds=999`: the budget stops it). Its
  engines and cases are the cloud profile's ("The cloud profile"), or `--engines=LIST` and
  `--cases=RE` for the smoke run, the plan and the timed run alike. When the tool refuses for
  fewer than 6 rounds, the first smaller engine set its error names whose 6 rounds fit the time
  left runs in that time (the advice plans from quiet walls, so under load it can be refused
  again). Without a Chrome, or when the smoke run fails with the chrome arms, the chrome arms are
  left out of every later step (bun and node when none is left). `--validate` runs two or four
  timed runs instead ("Validating the profile"). Last it packs `bench/records/<name>.tgz` and logs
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
hosts' fixed environment (bench/METHODOLOGY.md "Hosts"). And in a Codex task (Chrome 159, uid 1000 in a
Kata VM, `/sys` hidden), every full Chrome: `FATAL:chrome/browser/process_singleton_posix.cc:297]
Check failed: . socket() failed: Operation not permitted (1)`, then crashpad's `ptrace: Operation
not permitted (1)` and `Received signal 6`. Full Chrome opens an AF_UNIX socket for its
ProcessSingleton before anything else, and no switch skips it (bench/METHODOLOGY.md "Chrome's headless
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
  rounds of a four-engine run. Sessions that ran both ("Validating the profile") measured what that
  buys at equal time: the profile's detectable effect (the smallest change `*` catches 80% of the
  time) was ×0.66 (90% interval ×0.62–0.70) that of all four engines on the geomean and ×0.74
  (×0.63–0.87) per case on selftest's kernels, in five sessions, and ×0.75–0.84 and ×0.81–0.93
  that of all four engines with mem on store, in three Claude Code cloud sessions. Per group the
  cloud resolves little either way (four engines: create 4.5–9.2%, track 6.3–15.4%, batch
  6.0–12.5% per group geomean): judge groups there mainly on read and write.
- **Size it locally first.** `bun bench/tool/bench.ts plan store signals klass
  --engines=chrome,chrome-maglev --cases='^(?!mem)' --budget=20m --from=bench/records/cloud/store`,
  where "Results" unpacks earlier sessions' records (without any, `plan` uses the built-in local
  σ, which is optimistic for the cloud). From four-engine records, `plan` assumes an engine's noise
  does not depend on the others in the run. On selftest the V8 pair's showed no rise alone (95%
  upper bounds ×1.02 on the geomean, ×1.09 per case); three earlier store sessions, outside that
  test, read its geomean noise ×1.16 higher alone, and if that holds, `plan` reads that much
  optimistic there. Read each session's own resolving-power line before taking a missing `*` for
  no change: sessions differ (the median case's 80% reach was 3.7–4.8% in one Claude Code cloud
  session and 8.5–12.2% in another).

## Validating the profile

`run.sh --validate[=ab|ba|abba]` measures the profile's gains in one session: timed runs back to
back, each of `--minutes` (default 20), of two arms:

- a, the control: bun, node, chrome, and chrome-maglev on every case, mem included, as the kit ran
  before the profile;
- b, the profile: chrome and chrome-maglev without mem (bun and node where the chrome arms are
  left out, as in a Codex task without a working Chrome).

`ab` (the default) and `ba` run each arm once, as records `<name>-a` and `<name>-b`, in that order.
`abba` runs four: a, b, b, and a, as `<name>-a1`, `<name>-b1`, `<name>-b2`, and `<name>-a2`, so
each arm runs once early and once late and a drift within the session weighs on both alike.
`--suite` picks the suite and its columns for every step, with the records under
`bench/records/<suite>/` (in the tarball too): `store` (signals against klass, the default) or
`selftest` (base against up2, up5, up10, and down5: changes of known size). selftest has no mem
cases, so there the two arms differ in engines only, and without the chrome arms they are the same
run, bun and node on every case. The smoke run takes the control's engines and cases, `plan` runs
for both arms, and no smaller engine set replaces a refused run: on store the control's 6 rounds
took about 4.5–5.5 min on 4 CPUs (four engines with mem), so below about 6 `--minutes` the tool
refuses it and `run.sh` exits 1. `--engines` and `--cases` do not go with it. The gains in "The
cloud profile" are what five sessions measured with `abba` on selftest ("What five sessions
found") and three Claude Code cloud sessions with `ab` or `ba` on store (2026-11-29).

`prompt-validate.txt` is its session prompt, `--validate=abba --minutes=10 --suite=selftest`: four
runs of 10 min, about 50 min with the setup:

```sh
claude --cloud "$(cat bench/cloud/prompt-validate.txt)"
```

Then, per session: each record's resolving-power line (`report`), on store the control's mem
medians against a local run's, and the profile against the control,
`bun bench/tool/bench.ts compare bench/records/cloud/selftest/<name>-b1.json bench/records/cloud/selftest/<name>-a1.json`
(and `-b2` against `-a2`; `-b` against `-a` for `ab` and `ba`). Run sessions one at a time, and
note each one's CPU model (the log's first line): records of one day so far ran on Xeons at 2.1
and 2.3 GHz in Claude Code sessions (the noisiest on the 2.1-GHz one) and on a Xeon Platinum
8573C, its clock not named, in Codex tasks.

### What five sessions found

Five `abba` sessions on selftest ran under the criteria below (2026-11-29): three Claude Code
cloud sessions (4 vCPUs; a Xeon at 2.3 GHz once and at 2.1 GHz twice), a Claude Code chat sandbox
(2 vCPUs, a Xeon at 2.1 GHz), and a Codex task (9 vCPUs, a Xeon Platinum 8573C, the chrome arms on
Chrome's headless shell). All 20 timed runs exited 0 at their budget (15–17 rounds per control
run, 28–35 per profile run), and none was excluded. An earlier Codex task lost its chrome arms at
the timed gate (since fixed), ran as a null control (×0.97 on the geomean, ×0.92 per case:
consistent with 1), and was replaced.

- **No rise in noise, but equality is not confirmed.** The profile's per-round noise over the
  control's, on the V8 pair: geomean ×0.94 (90% ×0.88–1.00, 95% ×0.86–1.02), "equivalent"; per
  case ×0.95 (90% ×0.85–1.06, 95% ×0.83–1.09), inconclusive. So the assumption that an engine's
  noise does not depend on the others in the run is neither confirmed nor refuted: per case the
  sessions spread about twice as widely as planned, which leaves a fall of up to about 15% open.
  No sensitivity reads a rise.
- **The gain is mostly rounds.** At equal time (two 10-min runs per arm) the profile's detectable
  effect was ×0.66 (90% ×0.62–0.70) that of all four engines on the geomean and ×0.74
  (×0.63–0.87) per case; rounds alone give ×0.70 and ×0.78. These are selftest's numbers, against
  four engines without mem; for a store-like suite the store figures in "The cloud profile" stand.
- **The known answers.** `*` caught the known changes about as often as the tool's model predicts
  (within 5 points, pooled per level and arm), the resolving-power line held (changes past it were
  caught 95–96% of the time), and the ± covered the truth in at least 90% of trials in every judged
  row. False positives ran at 2.0% per case (11 of 544 trials), within the nominal 5%; 4 of 68 on
  geomeans are too few to judge. The one wrong-side `*` fell on up2, which the rule allows. The
  reported ratio was unbiased within ±0.5%, except the twin's pooled median in the profile arm
  (−0.5%, mostly one session's chase and scan cases). Three scan or chase dose strata fell 11–12
  points short of the model, likely because the pooled median is noisier in memory-bound cases
  than the model assumes.
- **Still open.** The per-case question (more sessions, or a σ that pairs cells across arms),
  store-like suites, and each environment alone (one chat and one Codex session). The profile
  leaves out bun and node, and these sessions say nothing about them.
- **Departures from the plan.** The sessions overlapped in time (the load counters show no trace
  of it); the analysis script was fixed after the first three sessions' records were unpacked,
  though before any timing it uses was read; and a further session (a second chat sandbox), one
  more than planned, was left out by a rule fixed from environments and start times alone.

### Pre-registered criteria

These criteria were fixed before the first session of `run.sh --suite=selftest --validate=abba
--minutes=10`. Each session makes four timed runs of 10 min, in the order a1, b1, b2, a2. The
sessions have run; "What five sessions found" summarizes the result.

selftest has five columns: base, up2, up5, up10, and down5. In every case they do 100, 102, 105,
110, and 95% of the base's work. The tool adds the A/A twin, base~aa.

The sessions test the model's key assumption: an engine's per-round noise does not depend on
which other engines share the run. If that holds, the profile gains only from its extra rounds.

#### Sessions and arms

- **Sessions.** Five, one at a time, each started after the previous one's tarball is pushed: a
  Claude Code chat session, a Codex task, then three Claude Code cloud sessions. Each session's CPU
  model comes from the first line of its log.
  - The number of sessions is fixed before any records are read: five, or four (two Claude Code
    cloud sessions) when that is chosen before then, never after.
  - A session that the exclusions below remove is replaced once by another from the same
    environment, else by a Claude Code cloud session.
  - After at most 8 attempts, the included sessions are analysed as they stand. A verdict needs at
    least 3 sessions; fewer are reported as description only.
  - The primary measure is computed once, after the last session. Each record's own report is read
    as it arrives.
- **Arms.** a runs bun, node, chrome, and chrome-maglev; b runs chrome and chrome-maglev.
  - selftest has no mem cases, so a and b differ in their engines only.
  - In a Codex task, both arms run the chrome arms on Chrome's headless shell.
  - Where run.sh leaves the chrome arms out, a and b both run bun and node. Such a session is a
    null control, with a ratio of 1 by construction: it is reported, not counted, and replaced.
- **Validity, before any statistic.** The four records must agree on the code, tools, engine
  versions, CPU, budget (600 s), and order. The bundles of a and b may differ only by the case
  regex. A session that fails this is re-run.

#### Exclusions

Only these remove a session, never a σ or a verdict:

1. **Any of the four runs exits non-zero.** The tarball's log has no `done: order abba` line
   (logged only when all four runs exit 0), or a `confirm … exit` line is missing or non-zero, or
   a record is missing or has a `stop` of `"interrupted"`.
   - run.sh packs the tarball before it logs `run.sh ends: exit N`, so that line and run.sh's exit
     code come from the session's own report; a non-zero one excludes too.
   - A run the tool refuses also counts here, for example because 6 rounds do not fit in 10 min,
     which a 2-vCPU sandbox may hit. The budget is not raised to fit.
2. **Fewer than 6 rounds.** Either `rounds` is below 6, or an engine in both arms has fewer than 6
   rounds with a clean case, or its median case has fewer than 6 clean rounds.
3. **A busy stop.** A `stop` of `"busy"`, at any round count.

The secondary measures take every run that passes these checks on its own.

#### Primary measure: the noise ratio b/a

The ratio is computed per engine present in both arms: chrome and chrome-maglev.

- **Residuals.** For each round, take the paired log ratio less the column's known log ratio. Use
  all five non-base columns:
  - They all measure the same per-round noise, because the dosed columns repeat the base's unit of
    work more or fewer times.
  - Five columns sharing one base are worth about 2.5–3 twins.
- **σ per arm**, pooling a1 with a2 and b1 with b2:
  - the geomean σ: the root mean square of the per-round geomean residuals;
  - the case σ: the median, over (case, column), of 1.4826 times the median |residual|.
- **Why centre on the known ratio.** Each case's own median is not used as the centre, because it
  shrinks the robust σ at small round counts: ×0.91 at 9 rounds and ×0.95 at 15. At the expected
  17–25 rounds per run of a and 30–50 of b, that inflates b/a by up to about 3%, and by 4–7% at
  the earlier store sessions' 6–9 against 12–17. On those sessions' twins:
  - the tool's own σ put the profile's per-case noise rise at ×1.19, and the known centre at ×1.07;
  - the geomean's rise was ×1.16 either way.
- **Why the geomean σ is a root mean square.** On the earlier sessions' twins the geomean residuals
  were near normal, and a robust geomean σ was about twice as noisy between sessions.
- **Guard.** A dosed column whose mean residual on an engine lies more than 2% from 0 is left out
  on that engine, in both arms.
- **Pooling.** Per session, take the mean over its engines of ln(σ_b/σ_a). Across sessions, take
  the mean of those, with t intervals at df = sessions − 1.

#### Decision

Each measure, geomean and case, gets one of these verdicts:

| verdict                         | condition                               |
| ------------------------------- | --------------------------------------- |
| up (noise rises in the profile) | the 95% interval lies above 1           |
| down                            | the 95% interval lies below 1           |
| equivalent                      | the 90% interval lies within ×0.87–1.15 |

The ×1.15 bound is chosen because a rise of that size turns the doubled rounds' reach of ×0.71 into
×0.81.

- The assumption is **refuted** when either measure is up or down. If the assumption holds, that
  happens at most 5% of the time per direction. A measure that is both up (or down) and equivalent
  is reported as "refuted within ±15%".
- It is **confirmed** when both measures are equivalent.
- An equivalent case measure with an inconclusive geomean is reported as just that.
- When the verdicts on all five columns and on the twin alone differ, both are reported, and the
  all-columns verdict stands.
- **Precision.** It is planned at a spread between sessions of 0.08 (ln) on the geomean and 0.06
  per case. The earlier sessions spread less (0.04 and 0.03), but by luck: a single session's own
  sampling noise was larger (0.13–0.18 on the twin alone).
  - Five sessions give the geomean ±8% at 90% and ±10% at 95%, and the case measure ±6% and ±8%.
    Three sessions give ±14% and ±22%, and ±11% and ±16%.
  - When the assumption holds, the geomean reads "equivalent" 87% of the time with five sessions,
    70% with four, and 44% with three; the case measure 99%, 93%, and 69%. So at three sessions
    the geomean has under a 45% chance of "equivalent" even then, and an inconclusive geomean is
    the expected outcome, not evidence against the assumption.
  - A true ×1.15 rise reads "up" 82% of the time on the geomean and 97% per case, with five
    sessions.

#### Secondary measures: the known answers

These are computed per dose, level, and arm, and per case group (alu, scan, and chase). Their
intervals come from a cluster bootstrap over (session, run, engine).

- **Detection: a `*` on the right side.** The floors cut differently by dose:
  - Per case (floor 3%):
    - up2 gets a `*` only when its estimate overshoots to 1.03 or more. The model gives 1–14%, so
      up2 per case is not a detection target.
    - up5 loses its `*` below 1.03, and down5 above 0.97.
    - up10 practically never loses it.
  - On geomeans (floor 1%): only up2 is cut, below 1.01.
  - down5's ln-effect equals a +5.26% rise, so it is caught a little more often than up5.
- **False positives.** The tool's band is the twin's own |ratio − 1|, so the tool never marks the
  twin.
  - Instead, dose 0 is judged against the twin band of the arm's other run: a1 against a2's, b1
    against b2's, and back. The nominal rate is at most 5%; the model gives 0–4%.
  - A `*` on the wrong side of a dose flags the rule: more than 2 on up2, or any on up5, up10, or
    down5. The model expects fewer than 1 over all trials.
- **Calibration.** Observed detection minus rulePower's chance at each run's own σ and rounds,
  judged within ±10 points.
  - The resolving-power line holds when the trials past its geomean figure, or past its case
    figure for the quieter half of cases, are caught 80% of the time or more. That is, the
    interval's upper bound is not below 80%.
  - At the expected rounds, the normal model expects the median case to be caught 77–82% of the
    time at its line (77–79% at 6–9 rounds).
  - Amended before any session's records were read: the tool's per-case robust σ gained a
    small-sample factor (`tool/stats.ts` `robustSd`). These checks recompute every session's σ and
    line from its records with the factor, whichever version printed its report.
- **Coverage and accuracy.**
  - Coverage of the ±: the nominal coverage is 95%. It counts as under-covering when the upper
    bound lies below 90%.
  - Bias of the ratio: it counts as biased when the interval lies wholly outside ±0.5%, the
    kernels' local linearity.
  - Per case, the dosed columns' coverage and bias are judged on the alu cases (the twin's on
    every case). A neighbour sharing the cache can move the scan and chase cases' cost per unit
    within a process (`suites/selftest/README.md` "Shared caches"), so they are reported against
    the same bounds, and a breach there alone is read as the suite's, not the tool's.

#### What changes

The profile's gain is the reach that `detectable` gives at b's σ and rounds over the reach at a's,
on the geomean and per case, per session and across sessions.

- **The 90% interval of the gain lies below 1 on either measure:** keep "Fewer engines, more
  rounds" and re-quote it.
  - When the assumption is confirmed, drop the caveat that assumes it.
  - When it is refuted up, state the noise rise.
- **The interval lies at or above 1 on both measures:** drop that advice.
- **Otherwise:** keep the current quotes and add this result.

run.sh's default engines and the mem decision are not at stake.

If the selftest detection difference b − a on up5, up10, and down5 runs against the gain's
direction, nothing changes until that conflict is resolved.

#### Reported

- **Per session:** the environment, CPU model, vCPUs, and commit; each run's exit code, stop,
  rounds, and unclean cells; and the engines and the browser build.
- **Per engine:** the σ values and their ratios.
- **Across sessions:**
  - the ratio with both intervals, and the verdicts;
  - six variants: twin only, the tool's own σ, a robust geomean σ, the alu cases alone, adjacent
    runs (b1/a1 and b2/a2), and same-arm runs (a2/a1 and b2/b1);
  - the secondary tables against their expectations.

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
`run.sh --validate=abba --minutes=10 --suite=selftest`, with waits for its four runs (about 50 min;
the background task's 2-h limit covers them) and the four records' lines in the report.

## Results

The records are git-ignored, so the tarball comes back on a branch of its own, one commit with no
history (the session's GitHub proxy lets it push any branch). In a public repository that branch is
public: it holds the machine's facts, the logs and the records (their `env.vars` keep a secret-like
variable only as `(set)`). The session cannot delete branches (the proxy rejects deletions), so
delete it yourself once copied; a deleted branch's commit likely stays fetchable by its SHA for a
while. A session can also have a second, private repository attached and push the branch there
instead (unverified for this flow). Unpack the tarball outside
`bench/records/<suite>/`: `plan` takes walls and σ from the newest record there, and a cloud
record would size your next local plan.

```sh
N=cloud-20261201-0930   # the run's name
git fetch origin "bench-results/$N"
mkdir -p bench/records/cloud && git show "FETCH_HEAD:$N.tgz" | tar -xz -C bench/records/cloud
cat bench/records/cloud/$N/facts.txt bench/records/cloud/$N/runner.log
bun bench/tool/bench.ts report bench/records/cloud/store/$N.json   # --suite=selftest: selftest/; --validate: $N-a.json and $N-b.json, abba $N-a1.json to $N-a2.json
git push origin --delete "bench-results/$N"
```

## Comparing with a local run

Run the same A/B locally at the same commit, with the cloud run's seed, engines and cases (its
record and report show them), so both runs use the same column orders:
`bun bench/tool/bench.ts run store signals klass --mode=confirm --engines=<same> --cases=<same> --seed=<seed>`
(add `--root=<tree>` for a fixed commit: bench/README.md "Compare source changes"). Check that both headers show
the same `code` and `git.root` hashes, tools and prelude, then
`bun bench/tool/bench.ts compare bench/records/cloud/store/<cloud>.json bench/records/store/<local>.json`.
`compare` flags another machine (the CPU model or the virtualization: `machine differs`) and a setup
that differs (CPU counts the engines saw, or the CPUs the runs used): across 16 and 2 CPUs on one
machine geomeans moved by at most ~1.2% between runs, while single cases moved consistently by up to
~18% (bench/METHODOLOGY.md "Small machines"), so judge geomeans first and confirm a decision that rests
on one case on the target setup. `compare`'s test is within each run only. Between runs on one
machine with one seed, up to 6 h apart, its limits were about ±2.3% per case and ±0.7% per geomean
at 16 CPUs (~27 rounds) and ±3.1% and ±0.9% at 2 CPUs (~20 rounds), and a klass column still missed
6% of its cases (bench/METHODOLOGY.md "Records"). A comparison between a cloud VM and a local run needs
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
  /proc/stat's per-CPU lines there (bench/METHODOLOGY.md "Machine noise"). Its load readings already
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

Another Codex task (2026-11-29, the same machine type) ran the chrome arms on Chrome's headless
shell 159.0.8154.6: it started there, and both chrome arms passed their version gates. chrome's and
node's had failed in `engines` on the gate's time alone (×1.6–1.9 slow), and passed when the smoke
checked them again seconds later. The smoke then dropped chrome at its timed browser's 10-ms gate:
it read 11.5/10.4 ms against its version gate's 6.7/6.8, TurboFan code slowed ×1.5–1.8 by host
contention (every loop of the gate, the `| 0` witness too; the round that followed measured 0.79
cores of steal), so `run.sh` left both chrome arms out and timed bun and node alone. A timed
browser's bound is now relative to its version gate's reading, and a suite that fails on the gate's
time alone runs again (bench/METHODOLOGY.md "Version gate").

Still open: whether a background command survives a session's pause (`run.sh`'s clock line flags a
gap).
