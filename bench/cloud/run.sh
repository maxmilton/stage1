#!/usr/bin/env bash
# The cloud kit's runner (bench/cloud/README.md). From the checkout it sits in, on a small machine
# (a Claude Code cloud session, a CI runner, a small VM): the runtimes at the repo's pins (node from
# npm where nodejs.org is blocked), the packages, Playwright's Chromium (else the newest Chrome
# already here; where it aborts at launch in its ProcessSingleton, Chrome's headless shell at the
# pin), then bench/tool's env, engines, a smoke run and plan, and one timed run of the suite's
# columns (store: signals against klass; selftest: base against up2, up5, up10, and down5; with the
# base's A/A twin) that fills the given minutes (--validate: two or four, back to back); last, a
# tarball of the records and logs under bench/records/. Writes only under the
# checkout, ~/.cache/stage1-bench and Playwright's browser cache, besides the installers' temporary files and
# what bun and the browsers keep under $HOME themselves (bun's caches, Chrome's ~/.config entry,
# fontconfig's and dconf's caches); pushes nothing; prints no environment values. As root with systemd as PID 1 and no user manager,
# starts user@0.service (stopped at exit, with the runtime directory's unit when that was down).
# Where `systemd-run --user --scope` still fails (a container without a user manager), the tool runs
# with BENCH_ACCOUNTING=tree: the run's CPU read from its process tree, without a memory cap
# (bench/METHODOLOGY.md "Tree accounting").
#
# Usage: bench/cloud/run.sh [--minutes=N] [--name=NAME] [--seed=N] [--suite=NAME] [--engines=LIST]
#                           [--cases=RE] [--validate[=ab|ba|abba]] [--dry-run]
#   --minutes  the timed run's budget, 1-20 (default 20), filled with as many rounds as fit (the
#              tool stops at a count where `*` peaks); when the tool refuses for fewer than
#              6 rounds, the first smaller engine set it names whose 6 rounds (at its s per round,
#              plus 30 s) fit the time left runs in that time
#   --name     the records' name (default cloud-<UTC yyyymmdd-hhmm>)
#   --seed     the column orders' seed (default: the tool's random one)
#   --suite    the suite of the smoke run, plan, and timed runs, with its columns: store (signals
#              klass, the default) or selftest (base up2 up5 up10 down5: known answers); records
#              under bench/records/<suite>/
#   --engines  the engines of the smoke run, plan and timed run, comma-separated (default
#              bun,node,chrome,chrome-maglev); without a Chrome that launches, or when the smoke
#              run fails with them, the chrome engines are left out (none left: bun,node)
#   --cases    the cases' regex (JavaScript) for the smoke run, plan and timed run (default
#              ^(?!mem): every case but the mem group's, whose bytes are the same on every
#              machine: take them from a local run; selftest has no mem cases)
#   --validate timed runs back to back, each of --minutes: a, the control (bun, node, chrome, and
#              chrome-maglev on every case, mem too), and b, the profile (chrome,chrome-maglev
#              without mem; bun,node where the chrome engines are left out; selftest has no mem
#              cases, so there the two differ in engines only, and without the chrome engines they
#              are the same run), in the given order: ab (the default) or ba, as records
#              <name>-a and <name>-b, or abba, as <name>-a1, <name>-b1, <name>-b2, and <name>-a2;
#              the smoke run takes a's engines and cases, and no smaller engine set replaces a
#              refused run (store's a needs about 6 minutes for its 6 rounds). Not with --engines
#              or --cases
#   --dry-run  print the steps and exit
# Exit codes:
#   0  the timed run finished (the last line names its engines and record; --validate: each)
#   1  the timed run (--validate: any of them) ended in an error: refused even with a smaller engine
#      set, stopped busy, a judged engine's problem, or a judged engine with too few clean rounds
#      (under 6 with a clean case: no `*` possible; or a median case under 6: none on half its
#      cases or more); its .txt record and the log say which
#   2  usage
#   3  the tool cannot run here: a missing tool, bun/node off the pins, or (without a systemd
#      user scope) no subreaper or no other process's CPU clock for tree accounting
#   4  setup failed: bun install (10 min at most), Playwright's pin unreadable, or the smoke run
#      (when it fails with the chrome engines, it runs once more with bun and node only)
#   Every exit after the start (1, 3, 4 included, and a SIGTERM's) writes the tarball; the log's
#   last line is "run.sh ends: …". Each download takes at most about twice its time limit (a retry
#   only within it): 93 min for bun, node (nodejs.org, then npm) and Chrome for Testing's two zips
#   at worst, besides Playwright's own downloads (15 min each), the installs (10 min each), the
#   launch checks (30 s each), the lock's waits and the timed run.
set -uo pipefail

KIT=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=lib.sh
. "$KIT/lib.sh"
ROOT=$(cd "$KIT/../.." && pwd)
cd "$ROOT" || exit 2
T=bench/tool/bench.ts
LOCK=$HOME/.cache/stage1-bench.lock
RT=$HOME/.cache/stage1-bench/runtimes
BUN_CACHE=$HOME/.cache/stage1-bench/bun-install
PWDIR=${PLAYWRIGHT_BROWSERS_PATH:-${XDG_CACHE_HOME:-$HOME/.cache}/ms-playwright}

usage() { sed -n '/^# Usage:/,/^[^#]/s/^# \{0,1\}//p' "$0"; }
bad() { echo "run.sh: $1" >&2; usage >&2; exit 2; }
# The cloud profile's engines and cases (cloud/README.md "The cloud profile"): every case but the
# mem group's, mem4 and mem16, the store suite's only names that start "mem" (suites/store/groups.ts;
# selftest has none)
ENGINES_ALL=bun,node,chrome,chrome-maglev NO_MEM='^(?!mem)'
MINUTES=20 NAME=cloud-$(date -u +%Y%m%d-%H%M) SEED="" DRY=0 ENGINES="" CASES="" VALIDATE="" SUITE=store
for arg; do
  case $arg in
    --minutes=*) MINUTES=${arg#*=} ;;
    --name=*) NAME=${arg#*=} ;;
    --seed=*) SEED=${arg#*=} ;;
    --suite=*) SUITE=${arg#*=} ;;
    --engines=*)
      ENGINES=${arg#*=}
      [[ $ENGINES =~ ^[a-z][a-z-]*(,[a-z][a-z-]*)*$ ]] || bad "--engines: engine names, comma-separated (e.g. chrome,chrome-maglev)" ;;
    --cases=*) CASES=${arg#*=} && [ -n "$CASES" ] || bad "--cases: a regex" ;;
    --validate) VALIDATE=ab ;;
    --validate=*)
      VALIDATE=${arg#*=}
      [[ $VALIDATE =~ ^(ab|ba|abba)$ ]] || bad "--validate: ab, ba, or abba, the order of the control (a) and the profile (b)" ;;
    --dry-run) DRY=1 ;;
    -h | --help) usage; exit 0 ;;
    *) bad "unknown argument: $arg" ;;
  esac
done
if ! [[ $MINUTES =~ ^[0-9]+$ ]] || ((10#$MINUTES < 1 || 10#$MINUTES > 20)); then
  bad "--minutes: 1-20 (the tool's longest run)"
fi
MINUTES=$((10#$MINUTES))
[[ $NAME =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$ ]] || bad "--name: letters, digits, . _ - (up to 64)"
if [ -n "$SEED" ] && ! { [[ $SEED =~ ^[0-9]{1,10}$ ]] && ((10#$SEED < 2 ** 32)); }; then
  bad "--seed: an integer 0 to 2^32 - 1"
fi
if [ -n "$VALIDATE" ] && [ -n "$ENGINES$CASES" ]; then
  bad "--validate sets each timed run's engines and cases: not with --engines or --cases"
fi
# The suite's columns, the base first (a timed run adds its A/A twin)
case $SUITE in
  store) COLUMNS=(signals klass) ;;
  selftest) COLUMNS=(base up2 up5 up10 down5) ;;
  *) bad "--suite: store or selftest" ;;
esac
[ -f "$T" ] || bad "no $T: run.sh runs from bench/cloud/ of a stage1 checkout"
OUT=bench/records/$NAME REC=bench/records/$SUITE
# --validate's timed runs in their order (a: the control, b: the profile), and every timed run's name
case $VALIDATE in
  ab) RUNS=(a b) ;;
  ba) RUNS=(b a) ;;
  abba) RUNS=(a1 b1 b2 a2) ;;
  *) RUNS=() ;;
esac
if [ -n "$VALIDATE" ]; then TIMED=("${RUNS[@]/#/$NAME-}"); else TIMED=("$NAME"); fi
for t in "${TIMED[@]}"; do
  if [ -e "$OUT" ] || [ -e "$REC/$t.json" ]; then bad "$OUT or its records exist: another --name"; fi
done
# ENGINES and CASES: the smoke run's and plan's, and the timed run's (--validate: a's; PROFILE and
# PROFILE_CASES b's)
if [ -n "$VALIDATE" ]; then
  ENGINES=$ENGINES_ALL CASES=. PROFILE=chrome,chrome-maglev PROFILE_CASES=$NO_MEM
else
  ENGINES=${ENGINES:-$ENGINES_ALL} CASES=${CASES:-$NO_MEM} PROFILE="" PROFILE_CASES=""
fi
# The chrome engines left out of every engine list (lib.sh no_chrome)
drop_chrome() {
  ENGINES=$(no_chrome "$ENGINES")
  [ -z "$PROFILE" ] || PROFILE=$(no_chrome "$PROFILE")
}
CPU=$(cpu_model)

# Each sets CMD to a step's command line
cmd_env() { CMD=(bun "$T" env); }
cmd_engines() {
  local list
  IFS=, read -ra list <<<"$ENGINES"
  CMD=(bun "$T" engines "${list[@]}")
}
# $1: name
cmd_smoke() { CMD=(bun "$T" run "$SUITE" "${COLUMNS[@]}" --mode=smoke "--engines=$ENGINES" "--cases=$CASES" "--name=$1"); }
# $1: engines, $2: cases
cmd_plan() { CMD=(bun "$T" plan "$SUITE" "${COLUMNS[@]}" "--engines=$1" "--cases=$2" --target=geo:2% "--budget=${MINUTES}m"); }
# $1: engines, $2: cases, $3: budget, $4: name. --rounds above any count that fits: the budget
# sets the rounds
cmd_confirm() {
  CMD=(bun "$T" run "$SUITE" "${COLUMNS[@]}" --mode=confirm "--engines=$1" "--cases=$2" --rounds=999 "--budget=$3" "--name=$4" ${SEED:+"--seed=$SEED"})
}
# shown <cmd_…> <args…>: that command line as text (lib.sh words)
shown() {
  "$@"
  words "${CMD[@]}"
}
# arm <a|b|a1|b1|b2|a2>: that timed run's (or plan's) engines, cases, name, and part into ARM_*
arm() {
  if [ "${1:0:1}" = a ]; then ARM_ENGINES=$ENGINES ARM_CASES=$CASES ARM_WHAT=control
  else ARM_ENGINES=$PROFILE ARM_CASES=$PROFILE_CASES ARM_WHAT=profile; fi
  ARM_NAME=$NAME-$1
}

if [ "$DRY" = 1 ]; then
  if [ -n "$VALIDATE" ]; then
    plan_step="the plans of the control and the profile:"
    timed_step="the $([ "${#RUNS[@]}" = 4 ] && echo four || echo two) timed runs, $VALIDATE (no smaller engine set replaces a refused one):"
    for x in a b; do
      arm "$x"
      plan_step+="
    $x, the $ARM_WHAT: $(shown cmd_plan "$ARM_ENGINES" "$ARM_CASES")"
    done
    for x in "${RUNS[@]}"; do
      arm "$x"
      timed_step+="
    $x, the $ARM_WHAT: $(shown cmd_confirm "$ARM_ENGINES" "$ARM_CASES" "${MINUTES}m" "$ARM_NAME")"
    done
    packed="$SUITE/$NAME-{$(IFS=,; echo "${RUNS[*]}"),smoke,smoke2}.*"
  else
    plan_step=$(shown cmd_plan "$ENGINES" "$CASES")
    timed_step="$(shown cmd_confirm "$ENGINES" "$CASES" "${MINUTES}m" "$NAME")
    refused with smaller engine sets: the first whose 6 rounds fit the time left, in that time
    (--budget=<seconds left> --name=$NAME-fallback)"
    packed="$SUITE/$NAME{,-smoke,-smoke2,-fallback}.*"
  fi
  cat <<EOF
run.sh --dry-run: name $NAME, suite $SUITE (${COLUMNS[*]}), timed budget $MINUTES min${VALIDATE:+ per run}, CPU $CPU, from $ROOT
 1. tools: git flock timeout curl tar sha256sum sha512sum base64
 2. scope: systemd-run --user --scope -q true; when it fails as root with systemd as PID 1:
    systemctl start user@0.service (stopped again at the end, with user-runtime-dir@0.service when
    that was down), XDG_RUNTIME_DIR=/run/user/0, retry; when it still fails, BENCH_ACCOUNTING=tree
    for every step below (the tool reads the run's CPU from its process tree, without a memory cap)
 3. pins: bun $(cat .bun-version) (.bun-version), node v$(cat .github/.node-version) (.github/.node-version); one off its pin
    is installed into $RT (bun from registry.npmjs.org against its sha512; node from
    nodejs.org against its SHASUMS256.txt, else its bin/node from registry.npmjs.org's
    node-linux-<arch> against the registry's sha512 and the kit's sha256), put first on PATH, and
    both are checked again, and --cases compiled as the tool does; tree accounting:
    the pinned bun checks its subreaper and another process's CPU clock (bench/tool/tree.ts)
 4. packages, under the shared lock: bun install --frozen-lockfile (the root, then bench/), its
    package cache in $BUN_CACHE
 5. With a Chromium engine selected, Chromium at Playwright's pin in $PWDIR: present (or
    CHROMIUM set: no more of this step), else Playwright's download when cdn.playwright.dev
    answers, else the same Chrome for Testing build from storage.googleapis.com (unpacked by
    unzip, else python3); else the newest Chrome here (a complete chromium-* in $PWDIR,
    CHROME_PATH, /usr/bin/google-chrome) through CHROMIUM, not Playwright's build (compare only
    with records of that build); with none, the chrome engines are left out of every later step (none
    left: bun,node). Then a headless launch of it (--dump-dom about:blank); when that aborts in Chrome's
    ProcessSingleton (an AF_UNIX socket() denied), Chrome's headless shell at the pin
    (chromium_headless_shell-<revision>, from the same sources), launched the same way, through
    CHROMIUM (compare only with records of that build)
 6. $(shown cmd_env)
 7. $(shown cmd_engines)
 8. $(shown cmd_smoke "$NAME-smoke"); when it fails with the chrome engines, once more without them
    (--name=$NAME-smoke2), and so every later step
 9. $plan_step
10. $timed_step
11. pack bench/records/$NAME.tgz: bench/records/$NAME/ (logs), $packed,
    facts.{txt,json}; a file holding a secret-like variable's value is left out
EOF
  exit 0
fi

mkdir -p "$OUT" "$HOME/.cache" || exit 3
LOG=$ROOT/$OUT/runner.log
log() { printf '%s %s\n' "$(date -u +%TZ)" "$*" | tee -a "$LOG"; }
has() { command -v "$1" >/dev/null 2>&1; }
locked() { flock -w 1200 "$LOCK" "$@"; }
STARTED_MANAGER=0 RUNTIME_DIR_DOWN=0 ENDED=0
# every exit of the script's own: a signal's leaves ENDED at 0
end() { ENDED=1; exit "$1"; }
die() { log "$2"; end "$1"; }

# shellcheck disable=SC2329 # the EXIT trap
pack() {
  local code=$? files=() kept=() hits f how
  trap - EXIT
  # a signal runs this trap with $? at 0, then ends the script by that signal
  if [ "$ENDED" = 1 ]; then how="exit $code"; else how="stopped by a signal"; fi
  if [ "$STARTED_MANAGER" = 1 ]; then
    systemctl stop user@0.service
    [ "$RUNTIME_DIR_DOWN" = 1 ] && systemctl stop user-runtime-dir@0.service
  fi
  cd bench/records || exit "$code"
  for f in facts.txt facts.json "$NAME"/* "$SUITE/$NAME".* "$SUITE/$NAME"-smoke.* "$SUITE/$NAME"-smoke2.* \
    "$SUITE/$NAME"-fallback.* "$SUITE/$NAME"-[ab].* "$SUITE/$NAME"-[ab][12].*; do
    [ -f "$f" ] && files+=("$f")
  done
  # file names, one per line, that hold a value (never printed): left out
  hits=$(secret_files "${files[@]}")
  for f in "${files[@]}"; do
    if grep -qxF -e "$f" <<<"$hits"; then log "left out of the tarball (holds a secret-like variable's value): $f"
    else kept+=("$f"); fi
  done
  if [ "${#kept[@]}" -gt 0 ] && tar -czf "$NAME.tgz" --transform "s,^facts\\.,$NAME/facts.," "${kept[@]}"; then
    log "packed bench/records/$NAME.tgz ($(du -h "$NAME.tgz" | cut -f1))"
  else
    log "no tarball: nothing to pack, or tar failed"
  fi
  log "run.sh ends: $how"
  exit "$code"
}
trap pack EXIT
log "run.sh: name $NAME, suite $SUITE (${COLUMNS[*]}), CPU $CPU, timed budget $MINUTES min${VALIDATE:+ per run (--validate=$VALIDATE)}, engines $ENGINES${PROFILE:+ (b: $PROFILE)}, cases $CASES${PROFILE:+ (b: $PROFILE_CASES)}, commit $(git rev-parse --short HEAD)$(git diff --quiet HEAD -- . 2>/dev/null || printf ' (dirty)')"

# ── 1. tools ──
missing=""
for t in git flock timeout curl tar sha256sum sha512sum base64; do has "$t" || missing+=" $t"; done
[ -z "$missing" ] || die 3 "missing tools:$missing"

# ── 2. the tool's scope: systemd-run --user --scope (lock.ts underLock), else tree accounting ──
scope_ok() { has systemd-run && timeout 20 systemd-run --user --scope -q true >/dev/null 2>&1; }
uid=$(id -u)
if ! scope_ok; then
  if [ -z "${XDG_RUNTIME_DIR:-}" ] && [ -d "/run/user/$uid" ]; then export XDG_RUNTIME_DIR=/run/user/$uid; fi
  if ! scope_ok && [ "$uid" = 0 ] && [ "$(cat /proc/1/comm)" = systemd ] && has systemctl; then
    log "no user manager for root: systemctl start user@0.service"
    systemctl is-active -q user-runtime-dir@0.service || RUNTIME_DIR_DOWN=1
    systemctl start user@0.service && STARTED_MANAGER=1
    export XDG_RUNTIME_DIR=/run/user/0
  fi
  [ -S "${XDG_RUNTIME_DIR:-/nonexistent}/bus" ] && [ -z "${DBUS_SESSION_BUS_ADDRESS:-}" ] \
    && export DBUS_SESSION_BUS_ADDRESS=unix:path=$XDG_RUNTIME_DIR/bus
fi
if scope_ok; then
  log "scope: systemd-run --user --scope works; BENCH_ACCOUNTING=${BENCH_ACCOUNTING:-systemd}"
else
  export BENCH_ACCOUNTING=tree
  log "no systemd user scope (facts.sh shows why): BENCH_ACCOUNTING=tree, the run's CPU read from its process tree, without a memory cap (bench/METHODOLOGY.md \"Tree accounting\")"
fi

# ── 3. runtimes at the repo's pins ──
PIN_BUN=$(cat .bun-version) PIN_NODE=v$(cat .github/.node-version)
case $(uname -m) in x86_64) ARCH=x64 ;; aarch64) ARCH=arm64 ;; *) ARCH=$(uname -m) ;; esac
NPM=https://registry.npmjs.org
install_bun() {
  local pkg=bun-linux-x64 dir=$RT/bun-$PIN_BUN tmp=$RT/.dl why
  [ "$ARCH" = arm64 ] && pkg=bun-linux-aarch64
  [ "$pkg" = bun-linux-x64 ] && ! grep -qw avx2 /proc/cpuinfo && pkg=bun-linux-x64-baseline
  if [ "$("$dir/bin/bun" --version 2>/dev/null)" != "$PIN_BUN" ]; then
    rm -rf "$tmp" && mkdir -p "$tmp" "$dir/bin" || return 1
    why=$(npm_tarball "$NPM" "@oven/$pkg" "$PIN_BUN" "$tmp/bun.tgz") || { log "$why"; return 1; }
    tar -xzf "$tmp/bun.tgz" -C "$tmp" && mv "$tmp/package/bin/bun" "$dir/bin/bun" && chmod +x "$dir/bin/bun" || return 1
    rm -rf "$tmp"
  fi
  PATH=$dir/bin:$PATH
}
# nodejs.org's tarball, checked against its SHASUMS256.txt, unpacked into $RT; a failed download
# logs curl's message
node_dist() {
  local file=$1 tmp=$RT/.dl url=https://nodejs.org/dist/$PIN_NODE want got err
  rm -rf "$tmp" && mkdir -p "$tmp" || return 1
  err=$(fetch 30 "$tmp/SHASUMS256.txt" "$url/SHASUMS256.txt" 2>&1) || { log "$url/SHASUMS256.txt: $err"; return 1; }
  err=$(fetch 300 "$tmp/$file.tar.gz" "$url/$file.tar.gz" 2>&1) || { log "$url/$file.tar.gz: $err"; return 1; }
  want=$(awk -v f="$file.tar.gz" '$2 == f { print $1 }' "$tmp/SHASUMS256.txt")
  got=$(sha256sum "$tmp/$file.tar.gz" | cut -d' ' -f1)
  [ -n "$want" ] && [ "$got" = "$want" ] || { log "$file: sha256 mismatch"; return 1; }
  tar -xzf "$tmp/$file.tar.gz" -C "$RT" || return 1
  rm -rf "$tmp"
}
# nodejs.org first; where it cannot be reached, its bin/node from npm, checked against the kit's pin
install_node() {
  local file=node-$PIN_NODE-linux-$ARCH why
  if [ "$("$RT/$file/bin/node" --version 2>/dev/null)" != "$PIN_NODE" ]; then
    if node_dist "$file"; then
      log "node $PIN_NODE from nodejs.org: the tarball matches its SHASUMS256.txt"
    else
      log "node $PIN_NODE: not from nodejs.org; from npm: node-linux-$ARCH@${PIN_NODE#v}, bin/node checked against the kit's sha256 (cloud/lib.sh node_sha256)"
      why=$(npm_node "$NPM" "${PIN_NODE#v}" "$ARCH" "$(node_sha256 "$PIN_NODE" "$ARCH")" "$RT/$file") \
        || { log "node from npm: $why"; return 1; }
      log "node $PIN_NODE from npm: the registry's integrity and the pinned sha256 of bin/node match"
    fi
  fi
  PATH=$RT/$file/bin:$PATH
}
bun_v() { bun --version 2>/dev/null || printf none; }
node_v() { node --version 2>/dev/null || printf none; }
if [ "$(bun_v)" != "$PIN_BUN" ]; then
  log "bun $(bun_v), pin $PIN_BUN: installing into $RT"
  install_bun || log "bun $PIN_BUN: install failed"
fi
if [ "$(node_v)" != "$PIN_NODE" ]; then
  log "node $(node_v), pin $PIN_NODE: installing into $RT"
  install_node || log "node $PIN_NODE: install failed"
fi
hash -r
[ "$(bun_v)" = "$PIN_BUN" ] && [ "$(node_v)" = "$PIN_NODE" ] \
  || die 3 "runtimes off the pins: bun $(bun_v) (pin $PIN_BUN), node $(node_v) (pin $PIN_NODE)"
log "bun $(bun --revision) ($(command -v bun)), node $(node --version) ($(command -v node))"
# --cases as the tool compiles it: a bad regex would fail the smoke run, which reads as Chromium's
# shellcheck disable=SC2016 # JavaScript
bun -e 'new RegExp(process.argv[1], "u")' -- "$CASES" >/dev/null 2>&1 \
  || die 2 "--cases: not a regex the tool reads (JavaScript, flag u): $CASES"
# tree accounting's own path (tree.ts through bun:ffi), before any install: a subreaper, and another
# process's CPU clock (pid 1's)
if [ "${BENCH_ACCOUNTING:-}" = tree ]; then
  # shellcheck disable=SC2016 # JavaScript
  tree_err=$(cd / && TREE_TS=$ROOT/bench/tool/tree.ts timeout 60 bun -e '
    try {
      const { clockUs, subreaper } = await import(process.env.TREE_TS);
      subreaper();
      if (clockUs(1) === undefined) throw new Error("the CPU clock of pid 1 is unreadable");
    } catch (error) {
      console.log(error?.message ?? String(error));
      process.exit(1);
    }' 2>&1) || die 3 "tree accounting cannot run here: $(tail -n1 <<<"$tree_err")"
  log "tree accounting: subreaper and another process's CPU clock work"
fi

# ── 4. packages: the root's, then bench's (README "Commands") ──
export BUN_INSTALL_CACHE_DIR=$BUN_CACHE
if ! locked timeout 600 bun install --frozen-lockfile >>"$OUT/install.log" 2>&1 \
  || ! (cd bench && locked timeout 600 bun install --frozen-lockfile) >>"$OUT/install.log" 2>&1; then
  die 4 "bun install failed: $OUT/install.log (bun has known problems behind the cloud's proxy)"
fi
unset BUN_INSTALL_CACHE_DIR
log "packages installed"

# ── 5. Chromium at Playwright's pin (the tool launches channel "chromium": hosts/chromium.ts) ──
# shellcheck disable=SC2016 # JavaScript
read -r REV VER CORE < <(cd bench/tool && bun -e '
  const { dirname } = require("node:path");
  let dir = process.cwd();
  for (const name of ["@playwright/test", "playwright", "playwright-core"])
    dir = dirname(Bun.resolveSync(`${name}/package.json`, dir));
  const pin = require(`${dir}/browsers.json`).browsers.find((b) => b.name === "chromium");
  console.log(pin.revision, pin.browserVersion, dir);')
[ -n "${CORE:-}" ] || die 4 "cannot read Playwright's Chromium pin (browsers.json)"
PLAT=linux$([ "$ARCH" = arm64 ] && printf -- -arm64 || printf 64)
EXE=$PWDIR/chromium-$REV/chrome-$PLAT/chrome
# Chrome's headless shell at the same pin, for where full Chrome aborts at launch (below)
SHELL_DIR=$PWDIR/chromium_headless_shell-$REV
SHELL_EXE=$SHELL_DIR/chrome-headless-shell-$PLAT/chrome-headless-shell
# installed as Playwright checks it: the executable and the directory's completion marker
chromium_ok() { [ -x "$EXE" ] && [ -e "$PWDIR/chromium-$REV/INSTALLATION_COMPLETE" ]; }
# shellcheck disable=SC2329 # install_shell's
shell_ok() { [ -x "$SHELL_EXE" ] && [ -e "$SHELL_DIR/INSTALLATION_COMPLETE" ]; }
# Chrome for Testing as Playwright installs it (its CDN redirects to the same files, 2026-11-28)
CFT=https://storage.googleapis.com/chrome-for-testing-public/$VER/linux64
# cdn_ok <zip>: Playwright's CDN answers for it
cdn_ok() { curl -fsSIL --max-time 10 -o /dev/null "https://cdn.playwright.dev/builds/cft/$VER/linux64/$1" 2>/dev/null; }
# cft <zip name> <dir> <executable>: that zip from storage.googleapis.com; on failure, why on stdout
cft() {
  [ "$ARCH" = x64 ] || { echo "no Chrome for Testing build for $ARCH"; return 1; }
  cft_zip "$CFT/$1.zip" "$2" "$1/$3" "$LOCK"
}
# The headless shell for `chrome_pick`, like the full build: Playwright's download (its output to
# chromium.log), else Chrome for Testing's zip; what it did on stdout (chrome_pick's go to the log)
# shellcheck disable=SC2329 # chrome_pick's installer
install_shell() {
  local why
  shell_ok && return
  if cdn_ok chrome-headless-shell-linux64.zip; then
    echo "Chrome's headless shell $VER: Playwright's download"
    locked timeout 900 bun "$CORE/cli.js" install --only-shell --no-remove chromium >>"$OUT/chromium.log" 2>&1 \
      || echo "Playwright's download failed"
  fi
  shell_ok && return
  echo "Chrome's headless shell $VER: Chrome for Testing from storage.googleapis.com"
  why=$(cft chrome-headless-shell-linux64 "$SHELL_DIR" chrome-headless-shell) \
    || { echo "Chrome for Testing failed: $why"; return 1; }
}
OWN_CHROMIUM=${CHROMIUM:-}
if [[ $ENGINES != *chrome* ]]; then
  log "no Chromium engine selected ($ENGINES): no Chromium"
elif [ -n "$OWN_CHROMIUM" ]; then
  log "CHROMIUM is set: the chrome engines launch it, not Playwright's build $VER (compare only with records of the same build)"
elif chromium_ok; then
  log "Chromium $VER (revision $REV) present"
else
  if cdn_ok chrome-linux64.zip; then
    log "Chromium $VER: Playwright's download"
    # --no-remove: no other checkout's browsers deleted as unused
    locked timeout 900 bun "$CORE/cli.js" install --no-shell --no-remove chromium >>"$OUT/chromium.log" 2>&1 || log "Playwright's download failed"
  fi
  if ! chromium_ok; then
    log "Chromium $VER: Chrome for Testing from storage.googleapis.com"
    why=$(cft chrome-linux64 "$PWDIR/chromium-$REV" chrome) || log "Chrome for Testing failed: $why"
  fi
  # else the newest Chrome already here: another complete Playwright build, CHROME_PATH, google-chrome
  local_chromes=()
  for d in "$PWDIR"/chromium-[0-9]*; do
    [ -e "$d/INSTALLATION_COMPLETE" ] && local_chromes+=("$d"/chrome-linux*/chrome)
  done
  if chromium_ok; then log "Chromium: $("$EXE" --version 2>/dev/null)"
  elif read -r LOCAL_VER LOCAL_EXE < <(newest_chrome "${local_chromes[@]}" "${CHROME_PATH:-}" /usr/bin/google-chrome); then
    export CHROMIUM=$LOCAL_EXE
    log "no Chromium $VER (Playwright's pin): the chrome engines launch the newest Chrome here, $LOCAL_EXE ($LOCAL_VER), through CHROMIUM: not Playwright's pinned build: compare only with records of this build"
  else drop_chrome && log "no Chromium: engines $ENGINES${PROFILE:+ (b: $PROFILE)}"; fi
fi
# A headless launch of that Chrome; where it aborts in its ProcessSingleton (a sandbox that denies
# AF_UNIX socket(), as a Codex task's does), Chrome's headless shell at the pin (lib.sh chrome_pick)
if [ -z "$OWN_CHROMIUM" ] && [[ $ENGINES == *chrome* ]]; then
  chrome_pick "${CHROMIUM:-$EXE}" "$SHELL_EXE" "$ROOT/$OUT" "$LOCK" install_shell | while IFS= read -r line; do log "$line"; done
  if [ "${PIPESTATUS[0]}" = 0 ]; then
    export CHROMIUM=$SHELL_EXE
    log "the chrome engines launch Chrome's headless shell through CHROMIUM: not Playwright's pinned build (Chromium $VER): compare only with records of this build (bench/METHODOLOGY.md \"Chrome's headless shell\")"
  fi
fi

# ── 6-9. the machine, the version gate, a smoke run, the plan ──
step() { # step <file> <what> <command…>: the command's output to $OUT/<file>; its exit code
  local file=$1 what=$2 rc
  shift 2
  log "$what: $(words "$@")"
  "$@" >"$OUT/$file" 2>&1
  rc=$?
  log "$what: exit $rc ($OUT/$file)"
  return "$rc"
}
cmd_env && step env.txt env "${CMD[@]}"
cmd_engines && step engines.txt engines "${CMD[@]}"
cmd_smoke "$NAME-smoke"
if ! step smoke.txt smoke "${CMD[@]}"; then
  [[ $ENGINES == *chrome* ]] || die 4 "the smoke run failed: $OUT/smoke.txt"
  drop_chrome
  log "the smoke run failed: once more with engines $ENGINES${PROFILE:+ (b: $PROFILE)} (a Chromium failure leaves the chrome engines out)"
  cmd_smoke "$NAME-smoke2"
  step smoke2.txt smoke "${CMD[@]}" \
    || die 4 "the smoke run failed, also with engines $ENGINES: $OUT/smoke.txt, $OUT/smoke2.txt"
fi
if [ -n "$VALIDATE" ]; then
  for x in a b; do
    arm "$x"
    cmd_plan "$ARM_ENGINES" "$ARM_CASES" && step "plan-$x.txt" "plan $x (the $ARM_WHAT)" "${CMD[@]}"
  done
else
  cmd_plan "$ENGINES" "$CASES" && step plan.txt plan "${CMD[@]}"
fi

# ── 10. the timed run (--validate: each, in their order); a refusal's first smaller engine set
# in the time left ──
clock() { printf '%s %s' "$(date +%s)" "$(cut -d' ' -f1 /proc/uptime)"; }
# clock_line <wall0> <up0> <what>: the wall clock since then against the kernel's uptime
clock_line() {
  local wall1 up1 up gap
  read -r wall1 up1 <<<"$(clock)"
  up=$(awk -v a="$2" -v b="$up1" 'BEGIN { printf "%.0f", b - a }')
  gap=$((wall1 - $1 - up))
  log "$3: wall clock $((wall1 - $1)) s, uptime $up s$([ "${gap#-}" -gt 5 ] && printf ' (apart by %s s: the VM may have paused)' "$gap")"
}
if [ -n "$VALIDATE" ]; then
  failed=0 done_text=""
  for x in "${RUNS[@]}"; do
    arm "$x"
    read -r wall0 up0 <<<"$(clock)"
    cmd_confirm "$ARM_ENGINES" "$ARM_CASES" "${MINUTES}m" "$ARM_NAME"
    step "confirm-$x.txt" "confirm $x (the $ARM_WHAT)" "${CMD[@]}"
    rc=$?
    clock_line "$wall0" "$up0" "timed run $x"
    [ "$rc" = 0 ] || failed=1
    done_text+="; $x (the $ARM_WHAT) engines $ARM_ENGINES, exit $rc, record $REC/$ARM_NAME.txt"
  done
  if [ "$failed" = 0 ]; then log "done: order $VALIDATE$done_text"
  else log "a timed run of the validation ended in an error: order $VALIDATE$done_text"; fi
  end "$failed"
fi
read -r wall0 up0 <<<"$(clock)"
cmd_confirm "$ENGINES" "$CASES" "${MINUTES}m" "$NAME"
step confirm.txt confirm "${CMD[@]}"
rc=$?
used=$NAME
if [ "$rc" != 0 ]; then
  left=$((MINUTES * 60 - $(date +%s) + wall0))
  # "…smaller engine sets that fit (…): bun, chrome: 15.0 s, 9 rounds: bun 70%, chrome 99%; …"
  sub=$(fallback_set "$left" <"$OUT/confirm.txt")
  if [[ $sub =~ ^[a-z-]+(,[a-z-]+)*$ ]]; then
    log "refused: the first smaller engine set whose 6 rounds fit the ${left} s left: $sub"
    ENGINES=$sub used=$NAME-fallback
    cmd_confirm "$sub" "$CASES" "${left}s" "$used"
    step fallback.txt fallback "${CMD[@]}"
    rc=$?
  fi
fi
clock_line "$wall0" "$up0" "timed phase"
if [ "$rc" = 0 ]; then
  log "done: engines $ENGINES, record $REC/$used.txt"
  end 0
fi
log "the timed run ended in an error (exit $rc): $REC/$used.txt and $OUT/"
end 1
