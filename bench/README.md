# Benchmarking stage1

For agents and humans. One tool, `bench/tool/bench.ts`, runs every suite under one lock and writes
one record format. It replaces the older per-study harnesses and reads their records. The store
suite comes from one of them, its groups and cases unchanged, and `--no-prelude` rebuilds that
harness's bundles.

## Rules

1. **One benchmark at a time on this machine, for every session and agent.** The lock is
   `~/.cache/stage1-bench.lock` (flock). `bench.ts run`, `size`, `engines` and `diag` take it themselves and
   wait while someone else holds it. A command queued on the lock does not count as a benchmark in
   the holder's idle check (it only sleeps), so queue freely. If you time anything outside the tool,
   check that the machine is idle first, then take the same lock:
   `flock ~/.cache/stage1-bench.lock <command>`. Never wait for idle while holding the lock.
2. **Timed runs need a quiet machine.** `run` checks before every round: no other benchmark-like
   process (bench hosts, `bun test`, `playwright test`, Playwright's browsers on the host or in a
   Playwright image, another run's container server `bench-pw`), then 3 windows of 100 ms in a
   row with at most the run's `cleanMax` cores busy outside it (the machine's busy CPU less the
   run's own, which its systemd scope counts, or its process tree where no scope can be made: "Tree
   accounting"; half its `busyMax`: 0.5 cores on 8 or more CPUs, 0.125 on 2: "Machine noise"; a
   VM's steal counts as busy). Other containers do
   not count: podman and conmon alone would block every run while any container runs. screen and
   confirm wait up to 5 min for quiet (less when the budget leaves less, but at least 1 s), then
   stop (`busy`, or `budget`). A cell counts only when each of its processes saw at most
   `cleanMax` (clean). After an unclean pass they read windows again (no scan) before anything
   else of the round runs (the gate), then run that cell once more (the redo). A load that leaves
   more than half of the last 20 timed cells unclean stops them (`busy`): a steady load does, even
   one that slips through the quiet checks. So do gates that have waited 5 min in all since the
   last clean timed cell (`busy`; a clean cell starts the count again): a steady load just over
   `cleanMax` lets every gate through in the end while its cells stay unclean.
3. **At most 20 min per run**, so no run holds the lock for long. `--budget` defaults to 10 min for
   smoke and screen and 20 min for confirm, and can't go higher. The runner stops between rounds
   when the next round would not fit. A timed run plans to stop only at `--rounds`, its cap, or a
   round count where `*` peaks (6, 9, 12, 15, 17, 20, …: "Reading a report"): it starts a round
   only when every round up to the next of those fits, each at its slowest round so far (with the
   quiet check and the record's write) plus the rounds' mean time in waits for quiet, gates and
   burst redos; those may take their own round's share, not the later rounds' time or the next
   round's margin. A gate that runs out of that time lets the rest of its round run without gates
   or redos, to at most 30 s past the budget; its seconds stay out of the mean, so when the load
   has ended and the round kept to its plan the run goes on. A round that a stop cuts (the gates'
   5 min, the busy stop, that ungated rest past those 30 s, a signal) is left out. When 6
   rounds do not fit it does not start or stops at once, an error naming the smaller engine sets
   that fit: before any setup when timed records of the same `--cases` say so, else from its own
   rounds (a smoke estimate is an upper bound, 1.3–1.9× the timed walls in three comparisons, and
   only has to fit round 1); a `--rounds` below 6 is refused outright. A wait for quiet, a gate or
   the busy stop that stops a timed run before 6 rounds is an error too (the budget's names the
   engine sets). In a run of 6 rounds or more, so is a judged engine that ends with too few clean
   rounds: fewer than 6 rounds with a clean case (no `*` possible), or a median case with fewer
   than 6 clean rounds (no `*` on half its cases or more, while its geomean's is possible:
   "Reading a report"). The errors name each engine and why, and the run exits 1. A round slower
   than all before, or a stop at a gate or the busy stop, can still leave it between those counts. A
   hard `timeout` kills it 60 s after the budget.
4. **Smoke first, then plan, then time.** A smoke run checks the harness and prints full-size
   estimates. `plan` turns measured walls and A/A noise into the rounds where `*` would mark the
   target change 80% of the time (its own power, the model of the report's resolving power: none
   for a target at the floor, which `*` marks at most about half the time; `--target` defaults to
   geo:2%) and their minutes, and says how often `*` would mark it at the rounds that will run,
   or that no `*` is possible when the budget fits fewer than 6 rounds; a budget too short for the
   listed engines also gets the smaller engine sets that fit, with their rounds and `*`'s chance.
   Walls come from the newest record of the same `--cases` (a timed one before a smoke), and only
   then from other cases, marked; the A/A σ comes from the newest A/A run of the same `--cases`
   first too (a two-case run's σ is not a full suite's). Smoke ratios are not results.

## Commands

bench/ is a package of its own ("Config and code"): install the root, then bench, once with
`bun install && cd bench && bun install && cd ..`, then run the tool from the repo root:

```sh
T=bench/tool/bench.ts
bun $T run store signals klass --mode=smoke      # harness check: sizes ÷20, 1+2 samples, 1 round
bun $T plan store signals klass --target=geo:2%   # rounds and minutes from records
bun $T run store signals klass --mode=confirm --rounds=9   # timed; adds signals~aa (A/A) itself
bun $T report bench/records/store/<name>.json [--cases]
bun $T compare <new>.json <old>.json [--engines=chrome:chromium,…]   # does a run reproduce another?
bun $T size store signals klass                   # Bun → terser/swc → brotli 11
bun $T engines [engine…] [--recheck]              # version gate (cached), timed gates, scheduling
bun $T env                                        # the machine (governor, EPP, boost, Tctl, load)
bun $T diag store reactive --case=track4 --engine=node      # why a case runs as it does (below)
```

The first column is the base, and every other column is a ratio to it. `name~tag` is the same code
bundled again, which makes an A/A twin. `--cases=<regex>` picks cases. Compare records only at the
same `--cases`, because a case runs in the JIT state the cases before it leave. `--root=<stage1
tree>` bundles every `src/` import from that tree instead of this one (another worktree, or a
`git worktree add` of an older commit for an A/B). Without it the library under test is this
checkout's working tree, which in a checkout shared by several sessions holds their uncommitted
`src/` edits too (the record's `git.root` gives `dirty` and a diff hash): for a result you will act
on, bench a fixed commit through `--root`.

`run` (its default `--minify=terser`), `diag` and `size` run the second pass with bench's own
devDependencies, pinned exactly in package.json: terser 5.51.2 and @swc/core 1.16.22, the versions
the records name in `tools` (the first few, from 2026-11-26, name @swc/core 1.16.20). A test checks
that the installed versions are the pins. `BENCH_TERSER` / `BENCH_SWC` point a command at another
install's entry file (terser's `main.js`, @swc/core's `index.js`). A new pin changes bundles and
sizes, so compare records only at the same `tools`.

Each round runs the columns in a new random order per engine and group (not a rotation, which keeps
every column behind the same neighbour). The order comes from a seed that the record and report
show; `--seed=<seed>` repeats a run's orders when the columns, `--cases` and engines are the same
(every order comes from one stream drawn round by round, engine by engine and group by group, so an
engine dropped by its checks shifts every later order). Every bundle first calls the suite's prelude (below);
`--no-prelude` leaves it out, which reproduces the older harnesses' bundles byte for byte.
`--per-round=min` makes each process's fastest timed sample its per-round value instead of its
median, recorded in the run: opt-in and no default, the cloud kit's included, though it helps
most on cloud machines ("Reading a report").

| mode      | samples           | rounds                                  | A/A column | quiet check            | verdicts |
| --------- | ----------------- | --------------------------------------- | ---------- | ---------------------- | -------- |
| `smoke`   | 1 + 2, sizes ÷ 20 | 1                                       | no         | recorded only; no gate | never    |
| `screen`  | 3 + 7             | `--rounds` (9) clean, cut by the 10 min | added      | waits; gate, redo      | yes      |
| `confirm` | 3 + 7             | `--rounds` (9) clean, cut by the 20 min | added      | waits; gate, redo      | yes      |

"Clean": screen and confirm go on past `--rounds` until every (engine, group) cell has that many
rounds whose processes each saw at most half the loud threshold ("Machine noise"), to at most the
largest count where `*` peaks up to twice as many (17 for 9), as the budget allows, and stop past
`--rounds` only where `*` peaks. A timed `--rounds` is at least 6, the fewest for any `*`.

## The store suite

`suites/store/`: how fast app state reads, writes and tracks in each form stage1 offers (20 cases in
7 groups: create, read, track, write, batch, app, mem). Columns are `suites/store/variants/*.ts`
(its README.md has the adapter contract):

- `signals`: a record of signals, `get`/`set` (the base);
- `klass`: a hand-written class, a `$key` signal field plus a prototype get/set pair per key (the
  README recipe);
- `reactive`: `reactive()` on such classes, removed from the library and frozen in the variant
  (its production path): the reference the removal was measured against.

`bun $T run store` runs all three (timed modes add the `signals~aa` twin). Research variants kept
outside this repo run with
`BENCH_VARIANTS=<their variants dir> bun $T run store <column…> --root=<their tree>`, and
`--no-prelude` reproduces their older harness's bundles byte for byte.

`bun $T size store` prints brotli, then minified, bytes of each entry (`base`, `lib`, `lib+sig`,
`app4`, `app32`: suites/store/size.ts) for Bun + terser and Bun + swc, with Bun alone's brotli
last, each cell as Δ against the first variant listed. Judge by the second-pass rows, as apps that
minify Bun's output again ship: on 2026-11-26 reactive's `lib+sig` was +102 B (terser) and +108 B
(swc) over signals, and +123 B in Bun alone's row.

## Engines

| engine                             | what                                                                                                             | role                                                |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `bun`                              | JSC, Bun 1.4                                                                                                     | judged                                              |
| `node` (alias `node-turbofan`)     | V8 TurboFan (Node 26)                                                                                            | judged                                              |
| `chrome` (alias `chrome-turbofan`) | Chromium, Playwright defaults (field trials off) + `--no-turbolev`: TurboFan, poly 4, like ~98% of stable Chrome | judged                                              |
| `chrome-maglev`                    | the same + `--max-opt=2`: Maglev is the top tier (many real apps' code never gets past it)                       | judged                                              |
| `chrome-turbolev`                  | field trials off + `--turbolev`: the pre-stable Turbolev arm                                                     | information                                         |
| `chrome-sparkplug`                 | `chrome` + `--max-opt=1`: Sparkplug is the top tier                                                              | information                                         |
| `chrome-fieldtrial`                | the field-trial testing config (Turbolev + poly 10, no real population)                                          | information: continuity with old `chromium` records |
| `node-turbolev`                    | `node --turbolev` (V8 14.6's Turbolev)                                                                           | information                                         |
| `firefox`                          | SpiderMonkey: Playwright's Firefox at the client's pinned revision, unclamped timers, TestUtils GC               | information ("Firefox and WebKit")                  |
| `webkit`                           | JSC in WPE: Playwright's WebKit at the client's pinned revision, 20 µs timers, no forced GC                      | information ("Firefox and WebKit")                  |

The default is `bun,node,chrome,chrome-maglev`. The report marks every engine section and check line
`[judged]` or `[information]`; decide on judged arms. Problems of information arms are reported,
but `run` exits 1 only for its own problems and judged arms'. Records store the canonical name
(`chrome-turbofan` → `chrome`, `node-turbofan` → `node`).

**Version gate.** Before any timing, `run` and `engines` look up each engine's check in
`~/.cache/stage1-bench/checks/<engine>-<version>-<hash>.json`. The hash covers the arm's flags,
field trials, tier and gate limit, the full version (bun revision, V8, Playwright), the executable,
the hosts' fixed environment and cwd (which the check launches get too), and the check code itself
(tool/checks.ts, engines.ts, lock.ts, hosts/tier.ts, hosts/chromium.ts, hosts/browsers.ts,
hosts/pw-server.mjs). When it is missing (an unseen version, flag set, environment or path), the
check suite runs (cold, all 10 arms with their timed browsers: 33 s) and is cached if it passes:

- **Flag availability.** An unknown probe flag, passed last, must be reported. That proves the
  engine reports unknown flags (Chrome 158's V8 prints `Error: unrecognized flag` on stderr and
  parses on; node exits with `bad option`). Then no arm flag may be reported unknown.
- **Effective flag dump.** node: `--print-flag-values`; Chromium: every renderer's, read from
  `launchServer`'s stdout. It must show `--expose-gc`, every arm flag, and the tier's values
  (`--max-opt=2` implies `--no-turbofan`; `=1` also `--no-maglev`) and poly count.
- **Tier cap** (natives launch): `stage1Work`, tiered up by 200k calls in 40 bursts with 20 ms
  yields, must run exactly the arm's top tier per `%ActiveTierIs*` (Turbolev code counts as
  Turbofan); `%GetOptimizationStatus` is recorded raw.
- **Compiler proof** (a separate trace launch, no natives): `--trace-turbo-inlining` names
  `stage1Leaf` only under TurboFan, `--print-turbolev-inline-functions` names `stage1Work` only under
  Turbolev, and Maglev/Sparkplug arms show neither. The call-tiered `| 0` loop is recorded as a
  witness (Chrome 158: TurboFan and Maglev ~36 ms, Turbolev ~2, Sparkplug ~73). It is a note, never
  a gate.
- **Smi-safe gate** (`& 0xfffff`), and efficiency mode off. Limits: 10 ms, chrome-maglev 20 ms
  (Maglev ~7, TF tier ~4.2); chrome-sparkplug's ~40 ms is recorded only. bun needs a DFG/FTL
  compile instead of the V8 checks.
- **The unflagged default** (Chromium arms with `--no-turbolev`): one more launch without that flag,
  field trials as the arm has them, reads from its renderers' dumps which compiler the same Chrome
  runs without it, as a note (`unflagged default: turbofan` for Chrome 159), never a failure.
- Firefox and WebKit have a gate of their own (below).

A failing suite is not cached, because load or efficiency mode can be transient. The run drops that
arm as `UNSUPPORTED` with the reasons, and the next run checks it again. An arm is never relabelled.
Then, per run, each page arm gets a timed browser. A Chromium arm's must report the checked version
and pass the Smi-safe gate at the arm's limit, and its renderers' flag dumps are re-checked every
round; a Firefox or WebKit arm's runs its gate page again. A browser that exits or disconnects (a
page fails and the browser is gone within 2 s) drops its arm with one problem line. A Chromium
launch that fails (the check suite's, a timed browser's) puts on its problem line, from
Playwright's browser log (its last 150 lines), the browser's stderr lines there without a crash
dump's stack frames and registers (the cause, such as a FATAL line, comes before the dump), at most
10 (the first ones and the last 3), its exit and the launch argv, which the log and the record keep (hosts/chromium.ts `launchText`). Every
record carries each engine's check summary (`checks.<engine>.suite`), and `.flags.txt` holds the
dumps. `engines --recheck` ignores the cache. The cache directory can be deleted at any time.

**Another Chromium.** `CHROMIUM=<executable>` launches that build instead of Playwright's (the cloud
kit sets it to the newest local Chrome where Playwright's cannot be installed, and to Chrome's
headless shell where full Chrome aborts at launch). The version gate keys on its version and path,
`compare` flags a version that differs, and each chrome arm's check (the record, the report,
`engines`) notes `CHROMIUM=<exe>: not Playwright's pinned build (Chromium <pin>): compare only with
records of this build`. Playwright 1.65.1 drove Chrome for Testing 153.0.8010.12 (Playwright
1.63.0's chromium-1243) through every check of chrome and chrome-maglev (2026-11-28).

**Chrome's headless shell.** Every full Chrome on Linux first sets up its ProcessSingleton through
an AF_UNIX `socket()`, and aborts when that fails (`FATAL:chrome/browser/process_singleton_posix.cc
… socket() failed: Operation not permitted`: a sandbox that denies such sockets, such as a Codex
task's). No switch, feature or variable skips it (Chromium 159 calls it unconditionally in
`ChromeMainDelegate::PostEarlyInitialization`; `--headless=old`, `--single-process`, `--no-zygote`
and `--disable-features=ProcessSingleton` aborted alike), and the headless shell (Chrome for
Testing's `chrome-headless-shell`, Playwright's chromium-headless-shell) has none, so there the
cloud kit points `CHROMIUM` at the shell of the same pin (cloud/README.md "Chromium"). Its
`--version` line is the full build's, so the tool marks the version by the file name, `… headless
shell (Playwright …)`: its own version-gate entry, a build that `compare` flags, and the note `… not
Playwright's pinned build (Chromium <pin>): Chrome's headless shell (no field-trial testing config,
one renderer per page): …`. At 159.0.8154.6 (2026-11-28, in a container: the shell under a seccomp
filter that denies AF_UNIX `socket()` and `ptrace`, full Chrome without it) its V8 flag dumps were
full Chrome's line for line, and chrome, chrome-maglev, chrome-turbolev and chrome-sparkplug passed
every check with full Chrome's tier caps, traces, gates and `| 0` loops. It differs elsewhere: one
renderer per page, where full Chrome holds three (one of them `--top-chrome-webui`), so about half
the flag dumps (427 in a timed run where full Chrome printed 807 and 939); no crash handler and no
StorageService process; and it ignores the field-trial testing config, so chrome-fieldtrial fails
its checks there. On this desktop, two short A/Bs per build (`store signals klass`, chrome and
chrome-maglev, 9 rounds, one seed) gave the same geomean ratios within `compare`'s limits (the one
miss was against a full Chrome run with two contended rounds, which the other full Chrome run missed
too), and more single-case klass misses across builds (16 of 144) than within one (5 of 72), which two
runs per build cannot tell from noise; its per-op times were equal or 1–4% lower. So weigh a shell
record against full Chrome's as another build: ratios, never times.

ananicy-cpp's `bun`/`node` rule puts those processes, and every child (Chromium included), on
SCHED_IDLE at nice 16. The tool avoids it in two steps:

- bun and node always start as `bench-bun` / `bench-node` (symlinks in
  `~/.cache/stage1-bench/bin/<hash of the executable>/`, so sessions with different binaries never
  re-point each other's), which no rule names. podman starts as `bench-podman` (its rule sets
  nice 10) and the host Firefox as `bench-firefox` (its rule sets nice −4), the same way.
- The run first sets itself back to SCHED_OTHER at nice 0. The `bun` you start the CLI with can
  be hit at its exec, and the renamed run would inherit that.

Each host reports its policy at exit, and the run's processes are checked every round: its
descendants and each page arm's processes (a container's conmon and everything under it), each
SCHED_IDLE one filed under its arm. Not every process in the scope: Chromium's crash handler leaves
its browser's tree, stays in the scope, and runs SCHED_IDLE under ananicy-cpp's rule for it, while
it only waits for a crash. Tree accounting adopts it into the run's tree, so it is left out by
name; a zombie (in either accounting) is left out too.

### Firefox and WebKit

Information arms, never judged and not in the default list: not Safari and not a stock Firefox, but
Playwright's own builds (x86-64; WebKit is the WPE port), at the revisions the client's
playwright-core pins in its `browsers.json` (Playwright 1.65.1: Firefox 1572 reporting 159.0,
WebKit 2388 reporting 27.2). The revision is the target; the reported version is a cross-check
only, since an older WebKit build reports 27.2 too. Running both with the default arms adds about
half to each round (store suite: Firefox ≈ 7.4 s, WebKit ≈ 3.2 s per column and round), so about a
third fewer judged rounds fit a budget: run them separately, e.g. `--engines=firefox,webkit`. `plan` counts judged
arms only for rounds and the reach of `*` (information arms still count in the walls and the
budget). These arms have no σ until an A/A run of them exists; until then `plan` gives "at least"
the other arms' rounds, and the reach of `*` as unknown.

**Where each runs.** Each run picks a path per arm and records it (the check line's `host` or
`container`, the executable or the image Id, and why a path was skipped):

1. Playwright's host build under `~/.cache/ms-playwright/<name>-<revision>/`, when it exists, starts
   and reports the target version. Firefox's usually does. WebKit's is built for Ubuntu 24.04 and
   does not start where libicu74, libxml2 or libmanette is missing (newer distributions), so it
   runs in the image there.
2. Else a local podman image of `mcr.microsoft.com/playwright` whose version label
   (`org.opencontainers.image.version`) is the client's Playwright version, the `resolute` tag first
   (config.ts `PLAYWRIGHT_IMAGE`, `IMAGE_FLAVOR`), run by its full Id (a tag can move) and never
   pulled: with none, the reason names the pull command
   (`podman pull mcr.microsoft.com/playwright:v1.65.1-resolute`).
3. Else the arm is unsupported, with both reasons.

`BENCH_BROWSER_PATH=host` or `=container` forces one path (default `auto`); a different path, build
or image Id is a different version gate entry, and `compare` flags a change of build or path
between two records.

**The container.** `bench-podman --cgroup-manager=cgroupfs run --rm -i --init --pull=never
--cgroups=disabled --network=host --shm-size=1g --label stage1-bench.owner=<pid>:<start time>`, with
the client's playwright-core and hosts/pw-server.mjs mounted read-only. pw-server.mjs runs the
client's own playwright-core in the image (the image supplies the OS libraries and `/ms-playwright`,
and has no Playwright package of its own), so client and server are the same version by
construction; it prints the endpoint and the browser's executable, which must lie under
`/ms-playwright/<name>-<revision>/`. Why the flags:

- `--cgroups=disabled` keeps conmon and every container process in the run's scope: the memory cap,
  CPU accounting, AllowedCPUs and the idle rules cover them (by default the container moves to a
  libpod scope outside the run). No `--memory` or `--cpus`: the scope limits it already.
- `--network=host`: the browser loads the host's page server over loopback, a secure context.
- `-i` and `--rm`: the container stops when its stdin closes (the run closing it, or the run dying:
  gone within 0.5 s of a SIGKILL of the run) and removes itself. A run's start (and `engines`)
  removes owner-labelled containers whose owner process is gone, before its idle check; a podman
  call that fails or takes over 10 s is logged ("container sweep skipped") and the run goes on.
- `--cgroup-manager=cgroupfs`: the hosts' environment has no session bus, and podman warned 8 times
  per start before falling back to it. `--shm-size=1g`: podman's default `/dev/shm` is 64 MB.
- node starts as `bench-pw` (ananicy-cpp's node rule would put every browser process on
  SCHED_IDLE), and after each start every task of that container (conmon, its init, the server and
  the browser) is set back to SCHED_OTHER at nice 0 (WebKit's start script is bash, whose rule sets
  nice −4); later web processes inherit it. Only the container's: other arms' processes keep their
  own scheduling, whichever arms a run lists.

**Pages.** One `Bun.serve` per run on 127.0.0.1 (port 0) serves each page once with COOP
same-origin and COEP require-corp (cross-origin isolated). Chromium's `page.route` cannot serve
these: Firefox's navigation is interrupted and WebKit's `goto` times out, and neither page is
isolated. Chromium arms keep `page.route`. No bundle differs: only the page head does, and both
arms borrow bun's size slot (`benchEngine = "bun"`: WebKit lands on the 5–12 ms target, Firefox at
9–41 ms per sample).

- **Timers.** Firefox runs with `privacy.reduceTimerPrecision` and
  `privacy.reduceTimerPrecision.unconditional` off: 30-ns steps. WebKit's isolated pages step 20 µs
  (1 ms when not isolated), about 0.4% of its shortest samples.
- **GC.** Firefox's `gc()` is `TestUtils.gc()` (pref `dom.testing.testutils.enabled`), which only
  queues a collection, then a synchronous XHR to the page server's `/gc`, whose nested event loop
  runs it before `gc()` returns (about 3.5 ms a call). A call where `majorGCCount` did not rise
  counts as missed, and any miss is a problem line. The sync XHR also delivers MessageChannel
  messages posted before it (the check notes it): no suite uses MessageChannel today. WebKit has no
  way to force a collection from a page (no `$vm`, `JSC_useDollarVM` is rejected, and the driver's
  `requestGC` cannot run while the page is busy), so its `gc()` is a no-op: setup garbage is
  collected inside timed samples, in WebKit only. Every WebKit check line and report section says
  so. Each page is a fresh content process in both browsers.
- **Heap.** Firefox's reading is `gcBytes + mallocBytes` (pref `dom.enable_memory_stats`): a rough
  heap reading (gcBytes alone misses malloc'd slots and elements: a 16-element array's object read
  81 B of GC arena plus 151 B malloc'd). WebKit has none: the suite's `heapGroups` (store: `mem`)
  run as n/a rows.

**The gate.** Per check (cached as above) and again for the run's timed browser, one served gate
page must show: the target version, cross-origin isolation, a timer step within the arm's limit
(Firefox 1 µs, WebKit 20 µs), the Smi-safe gate within 10 ms, Firefox's GC working (two `gc()`
calls raise `majorGCCount` by 2 and clear a WeakRef made in an earlier task, with no miss) and its
heap reading, and, for WebKit, the sink loop (hosts/tier.ts `SINK_JS`, these arms only) within
12 ms: JSC's FTL removes its allocation (~6.3 ms), while with FTL off the Smi-safe loop still
passes the gate (4.3 ms) but the sink loop takes ~31 ms. A failure drops the arm and is not cached.

**Scheduling.** The arm's threads are read while the gate page and every timed page run (a page's
content process is gone by the round's end). SCHED_IDLE, or SCHED_OTHER at a positive nice, is a
problem, and so is reading no thread at all (the arm's processes not found, so nothing was
checked); the rest is a note: threads a browser sets itself (WebKit's disk thread SCHED_BATCH at
nice 19, Firefox's audio thread SCHED_RR) and ananicy-cpp's nice −4 for Firefox, which comes back
after a reset (its rescans name Firefox's processes; without root the run cannot stop that).

## Reading a report

- The point estimate is the ratio of pooled medians (as in every older record), shown with ± the 95%
  t half-width of the per-round paired ratios.
- `*` = real. It must pass all of these:
  - at least 3% for one case, or 1% for a geomean;
  - outside the same run's A/A band (|A/A ratio − 1| for that case or geomean);
  - at least K of the R paired rounds on its side of 1, K by the 5% sign test: the smallest k
    with P(X ≥ k) ≤ 2.5% for a fair coin. It is two-sided, because the side is the estimate's own.
    That gives 6 of 6, 7 of 7, 8 of 8, 8 of 9, 9 of 10, 14 of 18 and 15 of 20. Below 6 rounds no K
    exists, so `*` needs R ≥ 6; a run of 6–8 rounds needs every round on the estimate's side.

  Judge ~1% only on geomeans.

  The rule's power is a sawtooth in R: one more round raises K, except at the counts where K(R) =
  K(R − 1), which with 6 are the good ones: 6, 9, 12, 15, 17, 20, 23, 25, 28 (stats.ts `isGood`).
  At an A/A σ of 1.5% a 2% geomean change is caught 54% of the time in 6 rounds, 50% in 7, 46% in 8,
  79% in 9 and 76% in 10 (stats.ts `rulePower`). So `--rounds` defaults to 9, a timed run stops
  where `*` peaks (rule 3), and `plan` searches those only.

  In two A/A runs (2026-11-19) with injected shifts at 18 rounds, `*` fired falsely once in 288
  cases. It caught a 3% change in one case 39% of the time, 5% 84%, and a 1% geomean change 10
  times in 16. (An earlier rule, K = R − ⌊R/10⌋, caught 9%, 41% and 3 in 16.) The 2026-11-26 A/A
  run (the default engines, chrome-maglev included) gave 1 in 144, 37%, 88% and 3 in 8. `plan`
  prints the rule's chance for your target. A missing `*` is not "no change": read the ± and the
  per-round ratios.

- The ± is the interval of the per-round paired ratios' geometric mean, shown beside the pooled
  median; when the two disagree (bimodal processes, a tier-up that comes late in some rounds),
  trust neither alone. `!` marks a case whose pooled median lies outside that interval, and the
  engine's `pooled median vs per-round estimate apart (N): …` line lists them with both
  estimates (display only: no rule reads it). In one hold beside 16 busy threads, chrome-maglev
  read4's pooled 1.087 sat below all of its per-round ratios (1.25–2.06).
- The per-round value: a process's median timed sample, or with `run --per-round=min` its
  fastest, which the record keeps (`perRound`; `report`, `plan` and `compare` read each record's
  own, and a record without it, every older one, is median). It feeds the paired ratios, their ±,
  the side counts, the geomeans' per-round values and the σ (so `!` weighs the pooled median
  against the min's per-round estimate); the pooled-median point estimate, the A/A band, `~` and
  the first sample stay as they are, and the header says `per-round value: …`.
  It helps where a slowdown covers part of a process, as in the cloud: resampling the records of
  2026-11-27/28, the geomean's 80% reach shrank to about ×0.75 in Claude Code cloud sessions,
  ×0.77 in chat sessions and ×0.86 in Codex tasks, and per case to ×0.89–0.95, while on this
  desktop it was neutral (×0.95–1.02). Its risk is a case whose samples have two modes within a process:
  the min reads the fast one only. In the cloud chrome create16's per-round estimates on the min
  and on the median lay 21–25% apart in all five Claude Code sessions (on this desktop at most
  5%), and across cases at least 4% apart the min added 5 `*` and removed 7. So under the min a
  case's `*` that the median does not give also needs its two per-round estimates within 3% (on
  either side), the engine's `held back by the min guard (N): …` line lists the cases that lost
  theirs, with both estimates, and the column's geomean reads every case over 3% apart on the
  median. On those records the min alone gave 22 klass `*` that the median did not: the guard
  held back the 6 over 3% apart and kept 16 (at most 2.8% apart). A `*` that both give stays:
  holding back every case over 3% apart would take 47 of the 539 klass `*` both gave (40 in the
  cloud; bun read_poly's 2.11 in 20 of 20 rounds, 3.8% apart, among them), where the guarded min
  marks 555 klass cases to the median's 564. On geomeans it took back the one `*` the min alone
  gave (chrome in one of the five Claude Code sessions, from create16), so they marked as the
  median's did. Even without the guard the two choices mark some cases differently (47 of 936
  klass verdicts in the cloud and desktop records, 28 of them under a 4% gap), and a change that
  only adds tail time (GC pauses, deopts) can move the median and not the min. The
  resolving-power line (below) leaves the guard out (6 of the min's 561 klass marks there), and
  under the min its per-case reach read about 1 point optimistic. Choose it before the run, never after
  reading its results; it is no default, also not in the cloud kit, until klass verdicts across
  sessions support it.
- Unclean cells are left out of every statistic: the pooled medians and means, the paired ratios,
  the first sample, bimodal detection, the A/A band, and also `compare` and `plan`'s σ. A (round,
  engine, group) cell is unclean when a counted process of it saw more than the run's `cleanMax`
  cores busy outside the run, half its `busyMax` ("Machine noise"); mem cases count bytes and are
  never left out. The header says how many: `unclean cells (a process saw > 0.5 cores busy outside
  the run), left out of every statistic: N of M (x%); per engine …`, then the clean rounds per
  (engine, group) cell against the target (the rounds run when the budget cut them) and the cells
  short of it. A round a stop cut is no round: its samples leave the record, and its processes
  (past `rounds`) count in none of these lines. An engine's heading gives the geomean's paired
  rounds; a case with unclean cells has fewer of its own (`--cases`). Records without `cleanMax`
  (older ones) leave out only cells over their `busyMax`, and records without `busyMax` use
  `BENCH_BUSY_MAX` or 1 core.
- A geomean's per-round value is centred over the cases a round has: with every case present, the
  mean of their log ratios; with holes (an unclean cell, a failed process), the cases' common level
  plus the round's mean shift from each present case's median (g_r = mean_C(m_c) + mean_{P_r}(x_{c,r}
  − m_c)). Dropping such rounds lost them; filling them with the medians pulled them toward 1. The
  same per-round geomean feeds `plan`'s σ.
- `gate: N waits, T s (x% of the rounds' time), longest W s; redos R (q% clean); unclean timed
  cells left out L of M`: the gate's waits for quiet after unclean passes ("Machine noise") in the
  finished rounds (a round a stop cut is not counted: the log has its gates), their time in all and
  as a share of those rounds' time, the longest; the cells redone after it and the share whose redo
  counted with no process over `cleanMax`; the unclean timed cells the statistics leave out; and,
  when any, `rounds finished without gates (the budget) K`: rounds where a gate ran out of the
  budget's time, so the rest ran ungated. Records whose redos were off (an older version's
  `--no-redo`) read `redos off`; records from before the gate show none, and their
  `burst redos (on, at once)` were redone right away. Records from before the gate's clean
  threshold gated and redid only cells over `busyMax`.
- Per judged engine, ``resolving power (A/A σ: …): `*` catches 80%: geomean ≥ X%, case median ≥
  Y%``: the smallest change `*` catches 80% of the time at this run's own A/A σ (unclean cells left
  out), over the geomean's rounds (those with a clean case) and the median case's clean rounds
  (stats.ts `detectable`, the `rulePower` model `plan` uses), with how many cases have fewer than
  6 clean rounds (no `*` there). The geomean's σ is the SD of its per-round log ratios; a case's
  is robust (`case median … robust σ`, in `plan` too): 1.4826 × the median absolute deviation of
  its per-round log ratios, which one or two slowed processes barely move, as the rule (the sign
  test, the pooled median) is barely moved by them. With shifts injected into the A/A twins of
  the records of 2026-11-27/28, a case's SD put the median case's reach at 1.3–3× what `*` caught
  in cloud sessions (one Claude Code cloud session read 14–15%, where resampling its own rounds
  gave 3.6–6.0%), the robust σ within about 0.5 points over an environment's records (slightly
  optimistic), and a single cloud record's line within −2.1 to +1.0 points (0.6 on average) of
  what injection into that record measured; on this desktop it moved the line by at most 1.2
  points at 16 CPUs and pinned to one core's two threads, and by up to 5.1 pinned to one thread of
  each of two cores, where the injected shifts sided with it (caught 80% from 5.0%; the SD said
  8.0%, the robust σ 4.5%). On geomeans the SD was as accurate.
  Below 6 rounds with a clean case it says ``no `*` possible`` (with
  or without the twin), and below 6 clean rounds of the median case
  ``case median no `*` possible``: half the cases or more get none, while the geomean's `*` still
  can. A timed run of 6 rounds or more whose judged engine ends with either exits 1 with an error
  naming it and why (run.ts `starless`; smoke runs never; a shorter run's stop error covers its
  engines). Without the twin's σ it says `resolving power unknown` (`no A/A twin`, or a twin with no
  case of 2 paired rounds). Undetected load (a noisy neighbour on a VM) raises the σ it reads, so
  read it before reading a missing `*` as "no change". It is likely optimistic under steady load,
  whose cost differs between columns: in one oversubscribed hold (4 loaded rounds) a real column's
  geomean σ against the base was 2.98% while the A/A twin's was 0.87% (×3.4), and a probe's
  create:read ratio moved by ×0.70.

- `~` = bimodal across processes: the per-round medians of the column or the base split into two
  clusters of ≥ 2 rounds, ≥ 5% apart and ≥ 4× the within-process SD apart. Read the per-round
  ratios in the JSON for these, not only the pooled median. In the 2026-11-26 A/A run 18 of its 288
  timed cells were flagged, chrome batch4's 7.7% split (that run's one false `*`) among them;
  chrome-maglev create16's modes mix within processes and stay unflagged.
- Every geomean row shows create/get/set (the suite's picks) next to it. The `first sample` column
  shows V8's mid tier.
- The header carries the provenance: git sha + dirty-diff hash of the root tree and the tool, a
  content hash of the tool's and the suite's own files (`code`: git misses untracked files), tool
  versions, the column-order seed, the prelude, the hosts' environment and cwd, engine checks,
  governor/EPP/boost, per-round load (cores busy outside the run, the run's CPU pressure, Tctl,
  clock, steal), unclean cells and clean rounds, and SCHED_IDLE counts. The JSON's `env.vars` has the
  orchestrator's engine-relevant environment (NODE_OPTIONS, BUN_*, BENCH_*, …), which differs
  between sessions; a variable whose name matches TOKEN, SECRET, PASS, KEY, AUTH or CRED (any case)
  is recorded as `(set)`, never its value. The hosts never see it (`hostEnv`, "Config and code").
  `env.virt` is `systemd-detect-virt`'s answer (`none` on bare metal) and `env.container` the
  container markers present (`/run/.containerenv`, `/.dockerenv`): recorded only.
- `contended` is the round's mean load from others over the run's `busyMax` (1 core in records
  before it). The per-second sampler runs through gate waits, while the load is on, so a round
  with gate waits nearly always reads contended; its unclean cells say what the load hit.
- A burst: the CPU counters are read at every host process's (or page's) start and end, so each
  process records the cores busy outside the run over its life (`procs[].busy`, and the steal in
  it, `procs[].steal`). Each round records the process the most load hit (`roundsMeta[].peak`). It
  flags `burst` when that load was over the run's `busyMax` ("Machine noise"), and the process's
  cell is loud. A short burst barely moves a round's mean, but it can land on one process. Such
  bursts are real on a desktop: an idle 30-s probe (2026-11-19) found VS Code using 550 ms of CPU
  in one 200-ms window. A window under 100 ms gets no reading
  (lock.ts `MIN_WINDOW_MS`): /proc/stat counts 10-ms ticks, so on an idle machine 5-ms windows read
  up to 3.5 cores and 20-ms windows up to 5.1. Many smoke processes (20–150 ms) get none. The
  per-second sampler skips such slivers too: in the 2026-11-26 A/A run, round 3 read 12.86 cores
  in the one between its last tick and the round's end, while no process of that round saw over
  0.37.
- `stop` is "interrupted" until the run finishes, so a crashed or killed run's record says so. A
  SIGTERM or SIGINT stops it at once: no process or page starts after it, the round it cut is not
  counted (its samples leave the record), and the record is written before the browsers close.
  `busy` can also come inside a round, from the gates' 5 min or the busy stop; that round
  is not counted either, unless the stop came after its last cell. A gate that runs out of the
  budget's time stops nothing: the rest of its round runs without gates or redos
  (`roundsMeta[].rushed`) until a cell would start 30 s past the budget (`budget`, the round not
  counted), and the checks before the next round decide ("Quiet checks, the gate and the redo").

## Diagnosing a result

`diag` shows why one case runs as it does on one arm: the tiers its functions reach, what deopts
them, what gets inlined and why not, IC states, maps, optimized code, JSC's graphs, a CPU profile,
CPU counters. It runs in passes of its own, never inside timed samples. It bundles the case's group
with run's own code (entry, prelude, minifier, full size), checks byte for byte that the
source-mapped build is that bundle, and prints its sha: compare it with the timed record's
`bundles["<column>/<group>"].sha` (the same `--cases`, `--root`, `--minify` and prelude give the
same bundle). It maps every position back to a source line through source maps (terser's or swc's, then Bun's).
It takes the lock and waits for an idle machine, like `engines`; a run of the default pieces takes a
few seconds per engine.

```sh
bun $T diag store reactive --case=track4 --engine=node            # V8 default: tier,deopt,inline,ic
bun $T diag store reactive --case=track4 --engine=node --what=optcode --fn=reactive.ts:27
V=<variants dir>   # research variants kept outside this repo
BENCH_VARIANTS=$V bun $T diag store small-model --case=read4 --engine=chrome-turbolev --what=inline
BENCH_VARIANTS=$V bun $T diag store fast-model --case=read4_after --engine=bun   # bun default: jsc
bun $T diag store reactive --case=track4 --engine=node --what=maps,profile,perf
```

| `--what`  | engines   | shows                                                                                                      | from                                                                                                                                      |
| --------- | --------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `tier`    | V8        | per function: code objects per tier (OSR in brackets), what each optimized code inlined, its deopts        | V8 log (`--log-code`)                                                                                                                     |
| `deopt`   | V8        | each deopt: kind, reason, source position, the optimized function it left                                  | `--log-deopt`                                                                                                                             |
| `ic`      | V8        | IC sites ending polymorphic, megamorphic or generic: transitions, maps, keys                               | `--log-ic`                                                                                                                                |
| `inline`  | V8        | inlined and dropped call sites with reasons, budgets and the function compiled                             | `--trace-turbo-inlining` (Chromium: `--print-turbolev-inline-functions`), then `--trace-maglev-inlining --trace-opt` in a pass of its own |
| `optcode` | node      | optimized code objects, their size and the builtins they call; `--fn=<regex>` writes their disassembly     | `--print-opt-code` (Chromium release builds print none)                                                                                   |
| `maps`    | V8        | fast properties, one map per label, fast prototypes, for the objects the suite's `objects` hook builds     | `%HasFastProperties`, `%HaveSameMap`                                                                                                      |
| `jsc`     | bun       | per function: compiles per tier, the access and call nodes of its last DFG graph, OSR exits, inlined calls | `BUN_JSC_*`, in two passes                                                                                                                |
| `profile` | all       | self time per function, and the share of samples with the case's code on the stack                         | `--cpu-prof` (bun, node), the Profiler domain (Chromium)                                                                                  |
| `perf`    | bun, node | the host process's counters: IPC, branch misses, cache and L1d misses per 1k instructions                  | `perf stat`                                                                                                                               |

Output: `bench/records/<suite>/diag/<name>.{txt,json}` (and `.optcode.txt` with `--fn`); the
text is the summary, the JSON has every function, deopt, IC site and decision. `--keep` keeps the raw
logs, traces, bundles and each pass's stdout and stderr in `bench/.scratch/<name>.raw/` (delete it
when done). `--cases`, `--minify`, `--root` and `--no-prelude` are run's.

Reading it:

- **Check the header first.** It gives the version, the bundle's sha (run's), the lines of the case's
  code, and each pass with the case's ns/op. Compare those with the timed run: a pass far off ran
  differently. For example `--print-opt-code` moved node reactive track4 from 15.5 to 12.1 ns/op.
  The tracing passes keep V8's default compile concurrency for that reason: one TurboFan thread (9.6)
  or synchronous compiles (12.1) changed what tiered up when.
- **`case`** marks the case's code: the lines between the first and last line naming it in quotes
  (`want("track4")` … `rows.push(["track4", …])`). Other cases' code is left out of the text. Shared
  code (`src/`, the variant) shows what every case so far did to it, since a pass runs the whole
  group. `--cases` narrows that, at the price of a different JIT state.
- **TurboFan drops.** "over the cumulative budget at U/920 (+N: size S + existing opt code E, ×1.2)"
  is V8 charging a callee its size plus its own optimized code's inlined bytecode, with a 1.2
  reserve. "dropped within the budget" means the call site went away or could not be inlined.
  Concurrent compiles interleave their traces, and main-thread prints cut into their lines, so the
  rounds are linked by the call sites they share and the counts are approximate. Maglev's trace
  therefore runs in a pass of its own: in one pass with TurboFan's, node klass track4 read 133
  drops within the budget to 53 over it; apart, 6 to 32 (reactive 2 to 31; a synchronous trace,
  1 to 16).
- **Maglev and Turbolev** give their own reasons ("call frequency (0) < minimum threshold (0.05)").
- **JSC** names a function `name#hash`, a hash of its source. Copies with the same source (read4's
  and read4_after's loops) share it, so `#2` is the second instance, placed at the second copy.
  Graphs are DFG IR after parsing: `GetByOffset` is an inlined field load, `GetByIdFlush` a read
  through the IC (an out-of-line getter call), `GetByValMegamorphic` a megamorphic keyed load. Bun
  1.4.4 segfaults now and then with `BUN_JSC_dumpSourceAtDFGTime` (1–3 runs in 10). A crashed host
  runs again, at most twice, and the header says so.

Examples: three findings, reproduced on 2026-11-19, each against a column without the effect.
(b) and (c) use research variants kept outside this repo: small-model, whose getters are methods,
and fast-model, whose getters are accessors. In (a), `reactive` was a variant file holding the
accessor code src/composables.ts later had, as it is again since the library's was removed, so the
output names `variants/reactive.ts:27`, as today's suite does.

- **(a) node reactive track4** (14.8 ns/op; klass 9.4). The shared getter's keyed load is megamorphic.
  TurboFan drops the getter for its budget, because its own optimized code adds 217 (here in sum16,
  shared with track16; which compile drops it depends on tier-up order). Maglev never
  inlines it (an accessor call has no call feedback):

  ```
  KeyedLoadIC MEGAMORPHIC at variants/reactive.ts:28 `return get((this as any)[f]);`: 0→1→N, 1 maps, keys $b $c
  turbofan NOT inlined ×17 variants/reactive.ts:27 `get [k]() {` into variants/_transparent.ts:40: over the cumulative budget at 673–795/920 (+282: size 18 + existing opt code 217, ×1.2)
  maglev NOT inlined ×4 variants/reactive.ts:27 `get [k]() {` into store/cases.ts:209: call frequency (0) < minimum threshold (0.95)
  ```

  With `--what=optcode --fn=reactive.ts:27`, the getter's out-of-line TurboFan code
  `calls … KeyedLoadICTrampoline_Megamorphic`. klass's getters are dropped the same way (+276), but
  its IC sites stay monomorphic.

- **(b) small-model read4 on chrome-turbolev** (3.0 ns/op; fast-model 0.75). Turbolev inlines the
  method-kind getter as a small function, but not the library `get` it calls, which has no call
  feedback. fast-model's accessor-kind getter gets both inlined:

  ```
  turbolev inlined ×16 variants/small-model.ts:26 `get(this: Row) {` into variants/_transparent.ts:40: Small function, skipping max-depth
  turbolev NOT inlined ×16 src/signal.ts:310 `export const get = …` into variants/_transparent.ts:40: call frequency (0) < minimum threshold (0.05)
  ```

- **(c) bun fast-model read4_after** (7.24 ns/op; read4 1.49, the same loop's other copy). In
  read4_after's copy the getters are called out of line (`GetByIdFlush`), and the getter's own
  code does a megamorphic keyed load. In read4's copy they are inlined (`GetByOffset` ×12):

  ```
  case store/cases.ts:190 `let sum = 0;` [#CEN3fV #2]: Baseline, DFG, FTLForOSREntry, FTL
        last of 3 graphs: GetByIdFlush ×4, GetByVal
       variants/fast-model.ts:75 `return get(this[field]);` [#CTiWoH]: DFG ×2, FTL ×2, Baseline
        last of 4 graphs: GetClosureVar ×2, GetByOffset ×2, GetByValMegamorphic, DirectTailCall
  ```

## Machine noise

What a run records about the machine, the controls it offers, and what is left to the person at the
keyboard. The tool judges per-round paired ratios, so whatever shifts a whole round cancels; what
stays is what hits one process of a pair: another process's burst, the core a host lands on, a
wake-up on a busy sibling. Every run records enough to see which of those it met.

**Recorded in every run** (no root, nothing that changes a host):

- Per host process at its exit (`procs[]`): the CPU it last ran on (`cpu`, /proc stat field 39), its
  main thread's run time and run-queue wait (`runMs`, `waitMs`, /proc schedstat), its anonymous
  memory and the transparent huge pages in it (`anonKB`, `hugeKB`, smaps_rollup), and the CPU count
  its engine saw (`cpus`: `availableParallelism()` in node, `navigator.hardwareConcurrency` in bun
  and pages). The hosts read their own /proc after the bundle reported, so the timing is
  untouched; a page's numbers are its busiest content process's, read before the page closes.
- Steal (a VM's host running others on the run's CPUs, /proc/stat's eighth field): counted as load
  from others everywhere, and also apart, per process (`procs[].steal`) and per round
  (`roundsMeta[].stealMean`, `stealMax`), cores; recorded only when above 0.
- Per round (`roundsMeta[].machine`): every cpufreq policy's governor, EPP, boost and
  scaling_max_freq (one value, or each value with the policies holding it), the lowest
  scaling_max_freq / cpuinfo_max_freq, the user manager's top-level slices (weight, cpu.idle,
  effective CPUs), memory pressure (some avg10) and available memory.
- The report adds a covariates line per engine (CPUs last run on, run-queue wait, huge-page share,
  CPU count seen) and a machine line that flags any frequency field that changed since round 1.
- `--perf` (opt-in, when `perf stat` works unprivileged, i.e. `perf_event_paranoid` allows it):
  each bun and node host runs under `perf stat -e cycles,task-clock` (its effective clock, `ghz`;
  a timeout kills perf and the host it forked), and each round's package energy comes from a
  system-wide `power/energy-pkg/` count (`energyJ`). Pages get no clock. When perf cannot count,
  the record says why (`perf`).

**The loud threshold.** `busyMax = min(1, cpus / 8)` cores busy outside the run, `cpus` the CPUs the
run may use (/proc/self/status `Cpus_allowed_list`) of the online ones: 1 core on 8 or more CPUs,
0.5 on 4, 0.25 on 2. The online CPUs come from `/sys/devices/system/cpu/online`; where a sandbox
hides /sys (a 9-vCPU Kata VM read as 1 CPU there: 0.0625 cores clean, every cell unclean) or the
file reads empty, from
/proc/stat's per-CPU lines (the kernel prints one per online CPU), then `Cpus_allowed_list`, then
`availableParallelism()` (machine.ts `onlineOf`); the record's `cpusFrom` and a report line
(`online CPUs: from …`) name any source but /sys.
On 2 CPUs one competing thread reads at most 1 core, and processes it overlapped for more than
three quarters of their life ran 47–70% slower: a 1-core threshold never fired there.
`BENCH_BUSY_MAX` sets it outright (unscaled). The record keeps it (`busyMax`); the run's start
check, the burst flag and `contended` use it. Half of it is the clean threshold (`cleanMax`, 0.125
cores on 2 CPUs, kept in the record too): the quiet checks before rounds, the gate, the redo,
masking and the busy stop use that ("Unclean cells and clean rounds"; `engines` and `diag` wait for
at most 1 core, `BENCH_BUSY_MAX`).

**Quiet checks, the gate and the redo.** A wait for quiet reads 100-ms windows (lock.ts
`MIN_WINDOW_MS`) until 3 in a row (`QUIET_WINDOWS`) each show at most `cleanMax` cores busy outside
the run, on the CPUs it may use. /proc/stat counts 10-ms ticks, so a window reads in steps of 0.1
core whatever the CPU count: on 2 CPUs a window at most 0.125 has at most one tick of others' work
in it, on 16 at most 0.5 has five. On this desktop at rest (5 min each, 2026-11-28), 98.7% of the
windows on 2 pinned CPUs read at most 0.125 and 99.6% on all 16 at most 0.5; with a steady load in
10-ms slots on one of the 2 CPUs, 54% did at 0.15 cores, 40% at 0.2 and 17% at 0.3. One window
alone let a steady load just over the threshold through often; three in a row still let one of
random phase through now and then (0.3 cores: about once per 22 s at 0.125, once per 2.4 s at
0.25), and a load in step with the windows (30 ms of every 100) never passed one at 0.25. Before
every round the run checks this way, after a scan for benchmark-like processes (each second while
one runs). After any pass of a cell whose process saw more than `cleanMax` (an unclean pass, heap
groups' included: their readings show the load too), the run reads windows the same way, without
the scan, before anything else of the round runs: the gate. After the round's last cell it gates
only a redo due: the next round's check guards what follows. Every wait lasts at most 5 min
(config.ts `IDLE_WAIT_S`; a gate at most what the gates since the run's last clean timed cell
left of their 5 min in all, run.ts `gateTally`) and at most what the budget leaves after the
round's planned rest, the rounds reserved up to the run's next stopping count and the next round's
15% margin (run.ts `reserveOf`). A wait before a round that runs out stops the run
(`stop: "busy"`, or `"budget"` when the budget's time was the shorter), and so does a gate that
runs out of the gates' 5 min (`busy`, the gates' seconds in the record's `gatesSinceCleanS`; the
round is not counted unless the gate came before its last cell's redo, which is then skipped). A
clean timed cell (each counted process at most `cleanMax`; heap groups and cells without readings
do not count) starts the gates' 5 min again; the round's start check and a round's ungated rest
neither add to it nor reset it.

A gate that runs out of the budget's time stops nothing: the redo is skipped and the rest of the
round runs without gates or redos (its planned rest is reserved and its unclean cells are left
out; `roundsMeta[].rushed`; before the round's last cell's redo, only the redo is skipped).
Modelled on synthetic 3-s bursts at 25% and at 50% duty (2 CPUs, 19-min runs, 200 each,
2026-11-28, likely), cutting the round there lost a round in 7 of 200 runs at each duty; finishing
it lost none, and about 1 run in 25 finished a round that way. The reserve is the rest's quiet
length, and a load that lasts runs it slower: in a live check (2 CPUs, one busy thread from round 6
on, 2026-11-28) that round's cells took 7 s against 4 s quiet, and the run ended 2 s past its
budget; in another (one busy thread through the 6th and last round of a 2-min run) the budget ran
out with 2 of its 18 cells left. A cell that would start 30 s past the budget (config.ts
`RUSH_GRACE_S`, half the hard `timeout`'s 60 s) cuts the round instead (`budget`), so the overrun
is at most 30 s and one cell. The check before the next round leaves that gate's seconds out of the
rounds' mean time outside the plan, and that round out of the slowest round once there is one (its
rest can have run under the load): the gate took only what the reserve left, so when the round
kept to its planned length the rounds reserved and the next one's margin are still there, and the
run goes on once the load has ended (run.ts `afterRound`). In a model of the gate (a load from a
random point that ends 1 s after a gate the budget capped ran out; 200 runs each, 2026-11-28,
likely), the runs that reached 6 rounds went from none to 124 and 198 of 200 on 2 CPUs (every case
and engine with signals and its twin, 400-s budget, the load from about 40 or 150 s on) and to 200
of 200 (three engines and six cases, 120- and 150-s budgets); without the next round's margin
reserved, 4 and 7 of 200 and none, and with a rushed round raising the slowest round, 87, 190 and
none. A live check (2 CPUs, three engines and six cases, a 2-min budget, one busy thread from 1.5 s
into round 3 until 1 s after the budget capped that round's gate; 2026-11-28) finished the round
ungated and went on to 6 rounds in 117 s, exit 0, where the tool before this stopped after the 3rd
(an error). The ungated rest redoes nothing, so its unclean cells stay left out, and the run can
still end with an error: in another (16 CPUs, bun and node, six cases, a 100-s budget, the load
on until 2 s after the cap) round 4 left 5 of its 10 cells out, and the run reached 6 rounds but
exited 1 on bun's median case (5 clean rounds). A gate that passes is its round's own time outside
the plan, all of it: a single long load that ends before the budget caps the gate charges every
later round its share, which usually ends the run (in the same model, 2 min of load about a minute
into a 400-s run: none of 200 reached 6 rounds, as before).

After a gate that passed, an unclean timed cell runs again once (the redo): every column, in the
same order (the seeded stream of orders is untouched), if it fits the same budget, never for a
cell with a failed process, and never for a heap group (its mem cases are never masked); an
unclean redo is gated again. The redo counts only when every column of it ran without failing:
its samples are then the round's, and the originals stay in the cell's `replaced` and the
processes' `replaced` flag, out of every statistic and of the round's burst flag. A redo with a
failed or missing column (a timeout, a dropped browser) never mixes the two passes in one cell:
the first pass stands and the redo's processes are `replaced`. The busy stop: more than half of
the last 20 timed cells unclean ("Unclean cells and clean rounds"; config.ts `BUSY_CELLS`; a cell
as it counts after its redo; heap groups, cells without readings and a round's ungated rest not
counted) stop the run (`stop: "busy"`; the round is not counted unless that was its last cell): a
steady load passes the windows now and then but leaves nearly every cell unclean. Gating and
redoing at the clean threshold rather than the loud one (2026-11-28) was modelled on recorded
100-ms window traces of this desktop at rest and under steady loads, synthetic and four recorded
traces of 3-s bursts, and 30–60-s builds (2 CPUs and 16 threads, 12- and 20-min runs of every
case and engine with signals and its twin, 200 runs each; likely). Quiet runs, 3-s bursts at 25%
and 50% duty and builds at 25–75% kept their rounds and clean cells per minute (within 0.2), left
0–1.5 points fewer cells out (a cell between the two thresholds is now gated and redone rather than
left out), and never stopped `busy`. With klass too (the default `signals klass`, whose rounds take
about 1.6× as long), 3-s bursts at 50% duty on 2 CPUs left 24% of the cells out of 20-min runs,
stopped 6 of 200 `busy` and ended 198 with an error, most for a median case short of 6 clean rounds;
at 25% none stopped or failed (likely). Live on 2 pinned CPUs (2026-11-28) such bursts stopped one
of two runs `busy` in round 2 after 267 s (64% duty in that round), and the other ran 9 rounds and
failed on chrome-maglev's median case (3 clean rounds). Steady loads on 2 CPUs stop: at 0.15 and 0.2
cores every run stopped `busy` in its first round, at 92 and 119 s median (48 and 51 s gated at the
loud threshold). At 0.3 cores the clean windows still come, three in a row about every 22 s, so each
unclean cell waits through two long gates: with the busy window alone 20-min runs stopped `busy` at
665 s median (112 s gated at the loud threshold), and in 12-min runs the budget capped a gate in the
first round, which finished ungated, and the run then stopped on the budget at about 550 s (an
error: under 6 rounds). The gates' 5 min in all since the last clean cell now stop them first, in
12- and 20-min runs alike: at 360 s median (p90 397 s); with klass as a third column at 370 s in
20-min runs (busy window alone: 671 s) and 365 s in 12-min runs, where 31 of 200 stop on the
budget first. In that model (the same loads, 2 and 3 columns, 2 CPUs and 16
threads, 200 runs each, 2026-11-28, likely) the gates' sum changed nothing else: not quiet runs,
3-s bursts at 25% and 50%, builds at 25–75%, nor 0.15 and 0.2 cores on 2 CPUs, which the busy
window stops first (92–134 s). On 16 threads loads of 0.15–0.3 cores stay under `cleanMax` (0.5)
and gate nothing; at four times those (0.6–1.2 cores, synthetic: four copies of the 2-CPU traces)
runs stopped at 120–131 s (busy window), 366–372 s (the gates' sum, where the busy window alone
stopped 20-min runs at 919–951 s) and 330 s (one gate at 5 min). Live on 2 pinned CPUs
(the full suite, 2026-11-28), 0.15 cores stopped `busy` in round 1 after 89 s: its processes read
0.14–0.29, the gates passed in 0.3–3 s and every redo read over 0.125 too. Under 0.3 cores a 20-min
run waited 58 s before round 1 and 40 s per gate (18 gates, the longest 177 s); 13 min in, at the
round's 10th timed cell, the budget capped a gate, the round finished ungated, and the run stopped
on the budget after it at 864 s (an error), not `busy`. With the gates' 5 min in all, the same load
(0.29 cores measured) stopped the same run `busy` in round 1 at 329 s, exit 1: 8 gates of 5–73 s
after bun's first four cells, whose passes and redos all read over 0.125 (up to 0.38). Under 3-s
bursts at 50% (signals and its twin, 12 min) the gates since a clean cell never summed past 17 s,
and the run went as before the change: 6 rounds in 548 s, 82 gates (80 before), 22 of 144 cells left
out (18), exit 1 on three median cases (2026-11-28). Replayed over recorded runs' cells with the
earlier gate, quiet holds and gated holds under 3-s bursts at 50% left out at most 7 of any 20; in
that model the busy stop fired in 3% of 2-CPU runs (signals and its twin) at 60% duty, and in 98% (2
CPUs) and 56% (16 threads) at 75%. A hold pinned to 2 CPUs that other work shared, from before the
gate, would have stopped in its round 7 of 22 when replayed without the gate and redo it predates:
an upper bound, as the gate and the redo now wait out and run again every cell left out at that
point. The stop replaced one at 15 loud cells in a row, which a load straddling the threshold never
reached.

Only load readings, the budget and completion decide; no timing of the code under test does. Gate
and redo time is not in the walls `plan` reads. The budget check plans each round at the slowest
so far (with its quiet check and record write, less its gates, redos and wait for quiet) plus the
rounds' mean time in those (run.ts `roundLength`). Planned without them, a 7-min run under 3-s
bursts at 50% duty on 2 CPUs started a 4th round whose gates the budget could not fit and lost it.
With them, a model replaying four recorded traces of that load (full suite, 4 engines, where 6
rounds take about 500 s) refused after round 1 at a 560-s budget in half of the alignments (round
1's mean is one round's), and stopped at 6 rounds without a cut at 640 and 720 s, where the check
without them lost a round to a cut or ended at 7 or 8 rounds (2026-11-27, likely). Each round
records its gates (`gates`, `gateS`, `gateMaxS`), the first process after a gate that wait's
seconds (`afterGateS`, to check clock effects after pauses), the record `redo` ("gate"; "off" in
smoke runs and in timed runs of an older version's `--no-redo`; older records' `true` redid at
once) and `gateWindowMs`. Modelled on recorded load traces and checked against two live holds of
the earlier policies (2026-11-27; likely), the gate and redo give about ×1.1–1.4 the clean
case-rounds of no redo under bursty load (an immediate redo, the earlier policy, was about
neutral), much of it from the finer round-start check (also 2–3.5% of a quiet run's time). A
10-min live hold of the gate (2 CPUs, 3-s bursts at 50% duty) matched predictions registered from
its own load trace within 2 SD (gate time at the high end): 6 rounds, 71 gate waits taking 32% of
the run, 58% of redos clean, 13% of timed cells left out. Gated at the clean threshold, a 12-min
live run on the same load (the base and its twin, 2026-11-28) also got 6 rounds (548 s, 80 gate
waits taking 34% of the rounds' time, 66% of 53 redos clean, 18 of 144 timed cells left out
against the earlier gate's 26 of 144), never stopped `busy`, and exited 1: three engines' median
case had 4–5 clean rounds. With klass as a third column, round 1 of two such runs took 145–148 s,
75–83 s of it in waits, gates and redos, and the check before round 2 stopped both (`budget`, an
error): give that a 20-min budget. Elsewhere it is about neutral on data,
with two costs (model): under 30–60-s loads the gate gets less clean data than the finer start
alone (×1.18 against ×1.23 no redo's at 75% duty), making every engine of a round about as clean
as the first rather than adding data; and on 2 CPUs at a 9-min budget the redo's time costs
rounds, so the geomean's chance of `*` falls (42% against 55% for the gate without the redo, 3-s
bursts at 50% duty) while the per-case chance rises (28% against 20%); at 19 min the difference is
gone. The redo is always on: an option that turned it off was removed, as without it the same
bursts left out 5–11 of 20 cells and could end a run `busy` (replayed, likely).

**Unclean cells and clean rounds.** A cell whose counted processes (a redo's that counts, else the
first pass's) include one over `cleanMax`, half the loud threshold (0.125 cores on 2 CPUs, 0.5 on 8
or more; the record keeps `cleanMax`), is unclean, and every statistic leaves it out ("Reading a
report"), and like a loud one it is gated and redone. Why half (recorded runs,
2026-11-28; readings as a share of `busyMax`): processes reading between half and all of it ran
8–20% slower, and their cells' per-round A/A ratios spread 8–14% against the same run's 5.8% in
its quiet cells, in a hold pinned to 2 CPUs with background load on them; under a steady load of
random phase they ran 5–9% slower with a 10–11% spread, and were half of all cells. Between 0.4
and 0.5 the one hold with data read 6% slower and 12% spread (18 cells, thin); below 0.4, 0–4%
slower at the quiet spread. Quiet holds had 0–0.8% of their cells between half and all (the
pinned hold with background load 10.6%), and 3-s bursts 0–3%, which a model of them turns into
0.2–1.6 points more cells left out and 0–2% fewer clean cells per minute (likely) when they were
only left out. Gating and redoing them too keeps the clean cells per minute (within 0.2 in the
model above), but a light load is not waited out the way a heavy one is: its windows pass the
gate now and then, so its redos run under it. Live (2026-11-28, signals), 0.2 cores for 60 s from
round 1 on 2 pinned CPUs left 6 cells out (gates of 0.3–12.4 s, 1 of 7 redos clean) and the run
went on to 9 rounds, while a steady 0.14 cores there stopped a run `busy` after 83 s; on 16 CPUs
a build-like load (8 threads, 30 s on and 30 s off) was waited out by every gate, all 5 redos
clean and no cell left out. In contended holds of this machine (2026-11-27, 2-core and larger
bursts) the loud threshold alone brought per-case σ from 16.2% back to 3.6% (3.9% on quiet holds);
in a run pinned to 2 CPUs with one competing thread, the 0.25 threshold brought it from 10.7–34%
back to 2.3–4.5%. Masking costs rounds, so timed runs count them: they go on past `--rounds` until
every (engine, group) cell that ran has `--rounds` clean ones, to at most the largest count where
`*` peaks up to twice `--rounds` (17 for 9), within the budget. Past `--rounds` they aim at the
first count where `*` peaks by which every cell could have its clean rounds (from 9 with one cell
short: 12, not 10), and stop when every cell has them there (`stop: "rounds"`), at the cap
(`stop: "cap"`), or when the next such count no longer fits (`stop: "budget"`). The extra rounds
keep unclean cells' clean counts where `*` can judge them; those cells can end on counts where it
peaks less (11 of 12, say). Masking acts on whole (engine, group) cells across every column, so a
column cannot lose rounds alone; a process's length still sets how much load it can meet (a slower
JIT mode is somewhat more likely unclean), which can bias only a cell whose processes run in two
modes. Smoke runs keep their planned rounds. Load the reading cannot see (memory bandwidth from one
core, load on other CPUs of a pinned run, a VM's neighbours) is not masked: the resolving-power line
still shows what it cost.

**The bench slice.** Every locked command's scope runs in its own top-level user slice,
`stage1bench.slice` (no dash: systemd reads `a-b.slice` as `a.slice/a-b.slice`), so every run
competes for the CPU from the same place. Every locked command first stops any other scope in it
(only a lock holder starts one there, so they are killed commands' leftovers, which would read as
another benchmark; a run records them as `stopped`, a preflight warning). `--weight=N` sets the
slice's `CPUWeight` while the run holds the lock (a weight on the scope would compete only inside
the slice; the record keeps `weight`), read back in its cgroup (`stop: "weight"` when it does not
show) and reset at the run's end, on SIGINT and SIGTERM, and when the run throws; a run without
it resets a weight a killed run left. `--pin=<cpus>` sets the scope's `AllowedCPUs`.

**Tree accounting** (`BENCH_ACCOUNTING=tree`; `cloud/run.sh` sets it when `systemd-run --user
--scope` fails, as in a cloud session's container: no user manager, no D-Bus, a tmpfs at
`/sys/fs/cgroup`). Without a scope there is no cgroup that counts the run alone, so the run counts
its process tree (tool/tree.ts, glibc's libc.so.6 through bun:ffi):

- Its own CPU: the orchestrator's and its reaped children's (`getrusage`), plus each live or
  zombie descendant's CPU clock (`clock_gettime` on the process's CPU clock: exact, exited threads
  included, no permission needed) and its reaped children's time (/proc stat `cutime + cstime`,
  10-ms ticks, so each reading is up to 10 ms low per process with reaped children). "Busy outside
  the run" is still the machine's busy CPU (/proc/stat) less that, so steal, interrupts and other
  processes count as before. A reading lists /proc and reads every stat, then /proc/stat, then the
  clocks, so the machine's counters sit between the tree's halves. A process reaped mid-read moves
  its time into its parent's, which the read can then miss: while any listed process vanished, it
  reads again (3 tries at most; one born since the previous read counts too: retrying only for
  processes read before missed 0.6–1.2 cores on 5 of 1441 container pages). Before anything else
  the command makes itself its descendants' subreaper (`prctl`; refused, the command stops, exit 1;
  `cloud/run.sh` checks it first, exit 3): their orphans, Chromium's zygotes at a browser's close
  with every renderer's CPU, and its crash handler, stay in the tree, as zombies once they exit (Bun
  never reaps them). Without it own CPU fell by 69% of a Chromium workload.
- Agreement with a cgroup over the same readings (2026-11-28; tree minus cgroup, cores; store
  signals klass with bun, node, chrome and chrome-maglev, a smoke and a 6-round screen each): on
  16 CPUs in each mode (the scope's cgroup, less the ancestors in it), per process p95 0.028, p99
  0.042, max 0.055 (smokes 0.107), per-second samples max 0.057, quiet windows max 0.003; in a
  Playwright-image container on 4 CPUs (its cgroup, less the run's ancestors), per process p95
  0.024, p99 0.034, max 0.055 (smoke 0.073), per-second samples max 0.049, quiet windows max
  0.015. No reading differed by more than the 4-CPU clean threshold, 0.25. A second try took 19–23%
  of the reads among the desktop's ~410 processes, 1–6% among the container's ~45; none stayed
  inconsistent. A one-core burst of 8 s outside the run in that container read 0.80 and 0.99 cores
  busy on the two processes it hit, and the gate and the redo ran as in a scope.
- What it lacks: no memory cap (`MemoryMax`, `MemorySwapMax=0`: a run that grows takes the
  machine's memory and swap; the preflight warns), no CPU pressure, no bench slice. `--mem`,
  `--pin` and `--weight` are refused (exit 2), and Firefox and WebKit run on the host build only
  (a container's conmon and podman's processes were never checked in the tree). A process in the
  run that ignores SIGCHLD loses its exited children's CPU: own CPU falls, its window reads busy and
  the cell unclean, on the safe side, and `treeReads.backwards` counts such falls over 50 ms (0 in
  every run above). A process born and reaped within one reading (a few ms) is missed
  there and counted in the next. Each reading scans /proc: about 2.6 ms at 410 processes.
- The run's processes are its descendants, so none sits outside its scope. A killed command's
  leftovers are the processes whose environment holds the lock's marker (`STAGE1_BENCH_LOCK`,
  which every process a locked command starts inherits) and their descendants (a Chromium zygote's
  children can lose it, likely), less this command's ancestors and descendants, zombies and a
  queued peer's waiting flock: each locked command SIGKILLs them first (a run records them in
  `stopped`, preflight warnings). A process started by hand with the hosts' environment is killed
  too, and so would be a rootless podman's pause process started under the lock, so the start's
  container sweep is skipped (no container arm runs).
- The record keeps `accounting` (`systemd` or `tree`; older records: none, i.e. systemd) and, at the
  end, `treeReads` (the tries a read may take, reads, read again, still inconsistent after them,
  backwards); the report prints an `accounting:` line, and `compare` flags two records read with
  different accounting.

An earlier opt-in yield control (the other user slices at `CPUWeight=idle` while a run held the
lock) and its block experiments were dropped: they removed no noise on a quiet machine or under
bursts, and under steady load the A/B ratios themselves are biased ("Small machines").

**Preflight.** Before timing, a run checks and records (`preflight`): the governor, EPP and boost on
every policy (a disagreement warns, as does a global boost file that disagrees with the policies),
scaling_max_freq / cpuinfo_max_freq (under 0.995 warns, unless `--capped` declares a cap or boost
off), the platform profile when the firmware has one, memory pressure (avg10 over 0.1% warns) and
available memory (under 10% warns), the start's idle reading (over the clean threshold, `cleanMax`,
warns: cells that read so are left out, and a load that lasts stops a timed run) and its steal (over
2% of the run's CPUs warns: a VM's host runs others on them), any user or system timer due before
the budget ends (`systemctl list-timers`; timers it cannot read are an info line, not "none"), the
CPUs the run may use, the leftovers of killed commands it stopped (scopes; tree accounting: their
processes), and that tree accounting caps no memory.
Warnings print first; ok and info lines go to the record. Not checked: the power source, thermal
trip points (often bogus), CPU pressure (the run's own load is in it), and I/O pressure (a terminal's
io_uring waits can read as constant I/O pressure).

**Not done by the tool** (root, and the whole machine): a frequency cap or boost off removes the
speed gap between cores and the clock's dependence on temperature (on one mini PC the same loop ran
about 2.3% faster on the two preferred-core pairs than on the rest, already when cold); SMT off
removes sibling sharing. Run them right before a run and undo them right after (a reboot also
resets them), pass `--capped`, and compare records only at the same setting (the records' machine
lines show it):

```sh
P=/sys/devices/system/cpu/cpufreq
for p in $P/policy*; do echo 4000000 | sudo tee $p/scaling_max_freq; done   # cap at 4.0 GHz (kHz)
for p in $P/policy*; do sudo tee $p/scaling_max_freq < $p/cpuinfo_max_freq; done   # undo
echo 0 | sudo tee $P/boost    # boost off (acpi-cpufreq, amd-pstate); undo: echo 1
echo 1 | sudo tee /sys/devices/system/cpu/intel_pstate/no_turbo   # intel_pstate; undo: echo 0
echo off | sudo tee /sys/devices/system/cpu/smt/control   # SMT off; undo: echo on
cat $P/boost $P/policy*/scaling_max_freq | sort | uniq -c   # check, before and after
```

**Not used, on purpose.** Pinning the bench (`--pin`, or a cpuset on its scope) changes the CPU
count the engines see (pinned to 4 CPUs, bun and node both report 4 instead of 16), and with it the
JIT compiler and GC thread pools: a different workload, not a quieter one. ASLR off (`setarch -R`)
would remove the layout randomness the A/A twin relies on: the band would narrow without removing
a variant's own layout luck, and V8 randomizes its own heap addresses anyway; the record keeps
`aslr`.

**Small machines** (a small VM, a container, `--pin`, a restricted slice). Allowed, with what
transfer means there (store suite, signals against klass, the default engines: quiet holds pinned
to 2 CPUs on one core and on two against one at 16, 2026-11-27; three runs at 16 CPUs and three
pinned to 2, one seed, up to 6 h apart, 2026-11-28):

- Geomean verdicts transfer within ~1–2%: between any two runs across the setups no geomean moved
  more than ~1.2%, and in the holds every geomean `*` matched and no case's `*` changed side.
- Single cases move with the setup, consistently and by up to ~18%, and can gain or lose `*`:
  bun write_effect +18%, bun create4_after, node create16 and node read4 by 4–5%, and chrome
  batch4, component and track4 and chrome-maglev component by 3–6% (on their side in every pair
  of runs, their size less settled). The CPU count the engines see sets their JIT and GC thread
  pools, and which CPUs matter too: bun write_effect read 1.16 pinned to one thread of each of two
  cores and 1.28–1.37 on the two threads of one core. Confirm a decision that rests on one case
  on the target setup. `compare` flags records whose engines saw different CPU counts
  (`procs[].cpus`) or that used different CPUs (`--pin`), with these numbers (a pin alone: the
  write_effect one), and records from another CPU model or virtualization ("Records").
- Steady load is not decision-grade, and the tool stops it: more than half of the last 20 timed
  cells unclean stop the run (`busy`; before 6 rounds, an error), also when the load slips
  through the quiet checks now and then ("Quiet checks, the gate and the redo": in the model, 0.15
  and 0.2 cores on 2 CPUs within about 2 min, 0.3 cores only after about 11 min of a 20-min run).
  It offers no busy mode: in a hold beside 16 busy threads (loud cells kept) only 6
  rounds fit, 34 of 44 quiet `*` were lost, chrome-maglev's geomean read 1.16 instead of 1.44 (its
  twin moved 3%), even its per-round paired estimate read 1.22, and the A/A twin's σ understated
  the A/B's about ×3 on chrome.
- On 2 CPUs a cell is clean only up to 0.125 cores busy outside the run, and a 100-ms window only
  with at most one 10-ms tick of others' work in it, so every wait for quiet (before a round, a
  gate) may last at least 1 s when the budget leaves less (config.ts `QUIET_MIN_S`). A pinned run
  shares its CPUs with whatever else is scheduled there: in one 22-round hold pinned to 2 CPUs that
  other work shared, 17% of the cells read over 0.125, and replayed without the gate and redo it
  predates, the busy stop would have ended that run in round 7, after 6 finished rounds (an upper
  bound: the gate and the redo now wait out and run again every one of the 11 cells left out then).
  On a 4-vCPU VM the clean threshold is 0.25 cores; the agent's own use of those vCPUs while it
  waits, and steal, are not measured there, and a steady share over that would stop every run `busy`
  (unverified). The preflight warns when the start's idle reading is over the clean threshold.
- In a container without a systemd user manager (a cloud session's) no scope can be made, so the
  run uses tree accounting ("Tree accounting"): it reads the run's own CPU about as closely as a
  cgroup does, but caps no memory and refuses `--pin` and `--weight`.
- On a VM, steal counts as busy, but the gate reads its windows while the run is idle, when the
  run's own demand draws no steal: a host contended only while the run computes can pass the gate
  at once, leaving it to the cells' own readings. A 9-vCPU Kata VM had such a host (2026-11-28:
  steal 0.03% at rest, 0.25 cores on average during the run's processes, up to 0.59, more than the
  0–0.37 cores they read busy outside the run; cloud/README.md "What cloud machines showed").

To run on a machine you do not sit at (a cloud session, a CI runner, a small VM) and get the
records back: the cloud kit, [cloud/README.md](cloud/README.md).

## Records

`bench/records/<suite>/<name>.{json,txt,log,flags.txt}`, git-ignored (bench/.gitignore, with
`.scratch/`): cite a record by its path in your notes, and keep the ones that matter. Runs build
their bundles in `.scratch/`, a dot-directory because bench/tsconfig.json type-checks (checkJs)
every .js file under bench/ outside dot-directories: a bundle kept anywhere else fails bench's
`tsc --noEmit`. The `.json` is the older harnesses' record plus schema-1 fields (tool/record.ts),
so their digest scripts read it, and `report`, `plan` and `compare` read their old records. The
`.json` and `.txt` are rewritten after every round, so a stopped run keeps its finished rounds.
`plan --from=<record or dir>` reads records kept elsewhere; with none, it plans with the
2026-11-26 A/A run's σ (plan.ts `FALLBACK_SIGMA`, robust per case) and asks for a smoke run for
the walls.

`compare <new> <old>` checks whether a run reproduces an older one, per pair of engines
(`--engines=new:old,…`; default the engines both ran): another machine (the CPU model or the
virtualization, `systemd-detect-virt`, when both records state them: margins measured on one
machine need not hold) and frequency settings (governor, EPP, boost, scaling_max_freq) that
differ between the records' first rounds, a change of the engine's build (its full version, and
a Firefox or WebKit arm's path), a setup that differs (CPU counts the engines saw,
`procs[].cpus`, or the CPUs the runs used, `--pin`: one line with what such a difference moved,
"Small machines"), the cells (cases only one ran, n/a rows, `ops`; smoke against smoke), then
per column but the base and per timed case both ran (a column with none says so) whether the
two ratios to the base agree: their mean per-round log ratios m within the two records' 95% t
half-widths of those means, |m₁ − m₂| ≤ √(ln(1 + h₁)² + ln(1 + h₂)²) (each from its own
per-round values, so exact), and the same for the geomean over the cases both ran (its
per-round values), with create/get/set. Each ratio shows the pooled median and exp(m) (`per round`).
The A/A twin's column takes the same test, which it passes across runs (below). A miss
marked `(bimodal)` has process modes on either side. The test is within each run only: run-to-run
variation is in neither ±. On this machine with one seed (three runs at 16 CPUs and three pinned to
2, up to 6 h apart, 2026-11-28) the limit was about ±2.3% per case and ±0.7% per geomean at 16 CPUs
with ~27 rounds, and ±3.1% and ±0.9% at 2 CPUs with ~20 rounds (medians); between runs of one setup
klass against signals missed 26 of 432 cases (6.0%) and 2 of 24 geomeans (with the pooled medians,
34 and 5), and the A/A twin 13 of its 432 cases (3.0%; 14 with the pooled medians) and no geomean.
With the runs made exchangeable (400 permutations of rounds among each setup's runs) the twin
missed 4.1% of cases (pooled medians 5.1%) and 4.1% of geomeans, inside the rule set before
computing them (at most 6% observed and 4–6% permuted) for the twin to take this test. Judge a
column's misses against the twin's in the same comparison, not against zero. A comparison across
machines (a cloud VM against this desktop) or seeds needs at least those margins and is not covered
by them, and across setups none covers a single case: confirm those on the target setup. `compare`
does not check that the two runs had the same prelude setting, `--cases`, `--minify` or root commit:
read both headers (`report`) first.

## Config and code

- `tool/config.ts` is the one config: lock, symlink and check-cache dirs, the CPU accounting
  (`BENCH_ACCOUNTING`), the terser/swc entry files and options, budgets, idle, loud and clean
  thresholds, the busy stop, default gate limit.
- `tool/`:
  - `bench.ts` CLI;
  - `run.ts` runner;
  - `engines.ts` arms and what their checks must show;
  - `checks.ts` the version gate (check suite and cache);
  - `lock.ts` lock, idle and quiet checks, load, scheduling, the bench slice, the `bench-*`
    symlinks, a killed command's leftovers; `tree.ts` tree accounting's CPU reads and subreaper;
  - `stats.ts`, `report.ts`, `plan.ts`, `size.ts`, `bundle.ts`, `env.ts`;
  - `machine.ts` what the machine did (covariates, per-round state, preflight rules);
  - `diag.ts` the diag command, `diagparse.ts` what it reads (V8's log and traces, JSC's reports,
    profiles, perf) and the source-map places;
  - `hosts/` bun/node hosts, the Chromium page, Firefox and WebKit (`browsers.ts`: target, path
    selection, launch, the page server and head, the gate page; `pw-server.mjs`, the container's
    server) and the tier and sink scripts.
- A suite is `suites/<name>/suite.ts` exporting a `Suite` (tool/suite.ts): groups and cases, picks,
  root tree, variant loading, the entry source, a prelude, optional sizes, and an optional `objects`
  entry for `diag --what=maps`. Suites import the library as `stage1/src/…` (stage1's package name;
  only `stage1/src/*` resolves in bench/, through bench/tsconfig.json `paths`, not `stage1` or
  `stage1/lite`), which in a bundle resolves into the run's root tree at any depth (tool/bundle.ts
  `rootPlugin`).
  Write case loops with Smi-safe accumulators
  (`& 0xfffff`, not `| 0`): Chrome 158's TurboFan runs `| 0` sums that leave the Smi range ~17×
  slower.
- **App-state prelude.** `Suite.prelude` names a module that exports `prelude()`. Every entry
  calls it first, at bundle load: after the modules the entry imports have loaded, before any case.
  It puts the library in app state: signals holding undefined, strings, objects and doubles, and
  one effect run and disposed. Without it, V8 keeps shared fields Smi-only, and the columns that
  never store anything else get optimized code no app runs (chrome TurboFan reads/writes
  ×1.15–1.19 in their favour). The store suite's is `suites/store/prelude.ts`. It must be a call,
  not a bare `import "…"`: Bun 1.4.4 drops a module imported only for its effects when it sits in
  a package with a `name` and `"sideEffects": false`, as stage1 is (still so in Bun 1.4.5). Early
  bundles had no prelude for that reason; a test pins the behaviour.

  Validated 2026-11-26 by two store runs of 30 rounds each on read4 and write_nosub, one with
  `--no-prelude`. The control column `signals-undef`, a research variant, is `signals` plus one
  `signal(undefined)` made at load. Ratios to `signals`, read4 / write_nosub:

  | engine        | `--no-prelude`              | prelude                   |
  | ------------- | --------------------------- | ------------------------- |
  | chrome        | 1.15\* ±0.9% / 1.12\* ±1.0% | 1.01 ±0.5% / 1.01 ±0.9%   |
  | chrome-maglev | 1.04\* ±0.9% / 1.06\* ±1.5% | 1.000 ±0.3% / 1.000 ±0.5% |
  | node          | 0.999 ±1.2% / 1.23\* ±1.5%  | 0.99 ±0.9% / 0.98 ±2.2%   |
  | bun           | 1.01 ±2.1% / 0.99 ±1.9%     | 1.01 ±1.5% / 0.998 ±1.8%  |

  The prelude's A/A twins read 0.97–1.02, so every gap closes. An earlier probe without the prelude,
  in an older harness, read chrome 1.166 / 1.151 and node 0.999 / 1.227. The prelude also moves the
  base itself: with it, `signals` write_nosub runs 1.5× slower on chrome, 1.8× on node and 2.3× on
  chrome-maglev (bun 0.8×), far more than `signal(undefined)` alone costs. Compare records only at
  the same prelude setting.

- **Hosts.** Every host process, browser, container client and check launch gets one fixed
  environment (config.ts `HOST_ENV`; a container's browser gets it less PATH and HOME, which the
  image sets): PATH and HOME passed on, `LANG=C.UTF-8`, `TZ=UTC`, the tool's own
  `STAGE1_BENCH_LOCK` (in tree accounting also the marker that finds a killed command's leftovers)
  and `DBUS_SESSION_BUS_ADDRESS=disabled:`. bun and node hosts also run in
  cwd `/`. Nothing else from the session reaches an engine: no NODE_OPTIONS, no BUN_*, no session
  ids. Two inputs still come from the session or the user: PATH is the session's (the same in
  every run so far; a session with another PATH changes the hosts' environment and its size, which
  the record's `hostEnv` shows, and re-runs the version gate), and HOME lets every bun host read
  the global `~/.bunfig.toml` (`[install]` only for the records so far). Bun read bunfig.toml and
  .env from its cwd: started in the stage1 tree, every bun host ran with the tree's
  `[run] noOrphans`. The record keeps `hostEnv` and `hostCwd`.
- Hosts load nothing before the bundle. A static `node:fs` import in the host changed results with
  identical bundles (one JSC case 5×, one V8 case 15%). The bun host now imports no module first;
  bun:jsc loads at the first heap read. The node host imports nothing either: node:v8 alone pulled
  in 25 internal modules (streams included), and the lazy `performance` global 11. Tests check both
  against what the engine loads to run the bundle itself.
- **Package.** `package.json` declares only the minifiers (above), at exact
  versions. Everything else the tool, its tests and its lint load (@playwright/test, typescript,
  oxlint, oxlint-tsgolint, @maxmilton/oxlint-config, oxfmt, @types/bun) is the root's install:
  Bun's and tsc's module resolution and `bun run`'s PATH walk up to the root's node_modules, and
  oxlint.jsonc extends `../node_modules/…`. So their versions are the root's by construction (the
  same Playwright runs the same browser builds from ~/.cache/ms-playwright), at the cost of
  undeclared dependencies: install the root first. Without it lint stops at `oxfmt: command not
  found`, the tests cannot find @playwright/test, and `tsc` (whichever one is on PATH) fails
  without @types/bun. In a git worktree inside the main tree whose root is not installed, the
  walk-up reaches the main tree's node_modules: oxfmt, tsc and @types/bun are then the main tree's
  without a word, lint stops at oxlint.jsonc's `../node_modules/…` extends (not found), and a test
  fails when the main tree's Playwright is not the version the worktree's root pins. Bun reads no
  bunfig.toml above its cwd, so `bunfig.toml` repeats the root's `[install]` (isolated linker,
  7-day minimum release age). Bun blocks @swc/core's postinstall (a check of the
  native binding); the binding itself arrives as the optional dependency @swc/core-linux-x64-gnu.
  `bun.lock` is committed, `node_modules/` ignored.
- Lint: `cd bench && bun run -b lint`, i.e. `oxfmt --check` (the root .oxfmtrc.jsonc, found
  upward), `oxlint -c oxlint.jsonc` (the root .oxlintrc.jsonc's settings on the root's config
  package; not named .oxlintrc.jsonc, because the root's `oxlint` would load it as a nested config
  and register oxclippy twice) and `tsc --noEmit` with bench/tsconfig.json (the root's options
  plus `paths` for `stage1/src/*`: bench/package.json hides the root package.json's self-reference
  from tsc and Bun). The root tsconfig.json leaves bench/ out; the root's `oxlint` and
  `oxfmt --check` still cover it with the root configs.
- Tests: `cd bench && flock ~/.cache/stage1-bench.lock bun test tool` (under the lock: `bun test` is
  benchmark-like load, and some tests start bun and node hosts). The root bunfig.toml ignores
  `bench/**`, so the library's `bun test` never runs them; from `bench/` Bun reads no root
  bunfig.toml, so they run without the library's DOM preload.

## Not in the tool yet (read before writing a suite)

- **diag for Firefox and WebKit.** `diag` runs on bun, node and Chromium arms only, and says so for
  these: neither browser's JIT logs or traces are wired in.
- **Old Chromium (connected TVs).** Future work. TV browsers run about Chromium M63–M120, too old
  at the low end for Playwright and CDP: likely a served page that posts its results back, bundles
  down-levelled (e.g. to ES2017), and the version gate deciding which arms each version supports.
- An idle check for timing outside the tool: make sure `bench.ts env` shows a quiet machine
  (psi10, load) and that no other benchmark-like process runs (rule 2's list, e.g.
  `pgrep -af 'bench-bun|bench-node|bun test|playwright test|ms-playwright'`), then take the lock,
  then check again; if the machine is busy then, release the lock before waiting (idle, lock,
  idle).
- A report that suits suites whose base cannot run some cases: such rows show `-` for every other
  column. `report --base=<column>` re-bases the whole record; the JSON's `summary` has every
  column's own per-op median. Per-group geomeans and mean-based ratios are not shown either.
