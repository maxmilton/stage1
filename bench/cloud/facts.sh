#!/usr/bin/env bash
# What this machine offers bench/tool (bench/METHODOLOGY.md "Small machines"), read without root in
# 1-2 min: OS, virtualization, CPUs, the clocksource, cgroups and the user manager's controllers,
# whether the tool can take its scope (systemd-run --user --scope), else what its tree accounting
# needs (a subreaper, another process's CPU clock), PSI, memory and /dev/shm, disk, what Chrome
# meets at start (thread limits, $HOME/.config, the sandbox: AF_UNIX socket(), socketpair(), ptrace
# of a child), runtimes against the repo's pins, the hosts the install needs (and node's package on
# npm), Playwright's Chromium and its headless shell, whether its browsers directory is writable and
# the newest local Chrome, and 60 s of load from others in the tool's own 100-ms windows (with
# steal). Prints a short report; writes it to facts.txt and as flat JSON to facts.json. Changes
# nothing else (two transient scopes run `true`; a python3 and a bun make themselves subreapers; a
# python3 traces a child of its own, then kills it; a probe file in each directory checked for
# writing, removed at once). Prints no environment values: a fixed list of variables by name only.
# Usage: bench/cloud/facts.sh [--out=DIR]   (default: bench/records/ of its checkout, else .)
set -uo pipefail
export LC_ALL=C

KIT=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=lib.sh
. "$KIT/lib.sh"
ROOT=""
[ -f "$KIT/../tool/bench.ts" ] && ROOT=$(cd "$KIT/../.." && pwd)
OUT=${ROOT:+$ROOT/bench/records}
OUT=${OUT:-$PWD}
for arg in "$@"; do
  case $arg in
    --out=*) OUT=${arg#--out=} ;;
    -h | --help) sed -n '2,/^[^#]/s/^# \{0,1\}//p' "$0"; exit 0 ;;
    *) echo "unknown argument: $arg (--out=DIR)" >&2; exit 2 ;;
  esac
done

KEYS=() VALS=()
# put KEY VALUE: a string field; num KEY VALUE: a number or a raw JSON array
put() { KEYS+=("$1"); VALS+=("s$2"); }
num() { KEYS+=("$1"); VALS+=("n$2"); }
REPORT=""
say() { printf '%s\n' "$*"; REPORT+="$*"$'\n'; }
first() { [ -r "$1" ] && head -n1 "$1" 2>/dev/null || printf -- '-'; }
has() { command -v "$1" >/dev/null 2>&1; }
yn() { if "$@" >/dev/null 2>&1; then printf yes; else printf no; fi; }

# ── system ──
put when "$(date -u +%FT%TZ)"
# shellcheck source=/dev/null
os=$(. /etc/os-release 2>/dev/null && printf '%s' "${PRETTY_NAME:-?}")
put os "${os:-?}"
put kernel "$(uname -r)"
put arch "$(uname -m)"
put uid "$(id -u)"
say "facts $(date -u +%FT%TZ): ${os:-?}, kernel $(uname -r), $(uname -m), uid $(id -u)"

virt=$(systemd-detect-virt 2>/dev/null) || virt=${virt:-none}
has systemd-detect-virt || virt="(no systemd-detect-virt)"
hyper=$(grep -c -w hypervisor /proc/cpuinfo 2>/dev/null)
markers=""
[ -e /run/.containerenv ] && markers+=" /run/.containerenv"
[ -e /.dockerenv ] && markers+=" /.dockerenv"
pid1=$(first /proc/1/comm)
put virt "$virt"
num cpuinfo_hypervisor "${hyper:-0}"
put container_markers "${markers# }"
put pid1 "$pid1"
put dmi "$(first /sys/class/dmi/id/sys_vendor) / $(first /sys/class/dmi/id/product_name)"
say "virtualization: $virt; cpuinfo hypervisor flag on ${hyper:-0} CPUs; container markers:${markers:- none}; PID 1: $pid1; DMI: $(first /sys/class/dmi/id/sys_vendor) / $(first /sys/class/dmi/id/product_name)"

# ── CPUs ──
lsc() { lscpu 2>/dev/null | sed -n "s/^$1:[[:space:]]*//p" | head -n1; }
model=$(lsc 'Model name')
[ -n "$model" ] || model=$(sed -n 's/^model name[[:space:]]*: //p' /proc/cpuinfo | head -n1)
threads=$(grep -c '^cpu[0-9]' /proc/stat)
# the tool reads /sys's list, else /proc/stat's per-CPU lines (machine.ts onlineOf)
sys_online=$(first /sys/devices/system/cpu/online)
allowed=$(sed -n 's/^Cpus_allowed_list:[[:space:]]*//p' /proc/self/status)
count=0
IFS=, read -r -a ranges <<<"$allowed"
for r in "${ranges[@]}"; do
  if [[ $r == *-* ]]; then count=$((count + ${r#*-} - ${r%-*} + 1)); else count=$((count + 1)); fi
done
# the tool's loud threshold, milli-cores: min(1, cpus / 8) (config.ts busyMaxFor); clean: half
bm=$((count * 1000 / 8))
[ "$bm" -gt 1000 ] && bm=1000
cm=$((bm / 2))
mc3() { printf '%d.%03d' $(($1 / 1000)) $(($1 % 1000)); }
quota=""
cg=$(sed -n 's/^0:://p' /proc/self/cgroup)
p=$cg
while [ -n "$p" ]; do
  q=$(first "/sys/fs/cgroup$p/cpu.max")
  [ "$q" != - ] && [ "${q%% *}" != max ] && quota+=" $p=$q"
  [ "$p" = / ] && break
  p=$(dirname "$p")
done
avx2=$(yn grep -q -w avx2 /proc/cpuinfo)
clocksource=$(first /sys/devices/system/clocksource/clocksource0/current_clocksource)
put cpu_model "${model:-?}"
num cpus_online "$threads"
put cpus_online_sys "$sys_online"
put threads_per_core "$(lsc 'Thread(s) per core')"
put cores_per_socket "$(lsc 'Core(s) per socket')"
put sockets "$(lsc 'Socket(s)')"
put cpus_allowed "$allowed"
num cpus_allowed_count "$count"
put cpu_quota "${quota# }"
put avx2 "$avx2"
num busy_max_mc "$bm"
num clean_max_mc "$cm"
put clocksource "$clocksource"
say "CPU: ${model:-?}; $threads online (/proc/stat; /sys/devices/system/cpu/online: $([ "$sys_online" = - ] && printf 'unreadable' || printf '%s' "$sys_online")), $(lsc 'Thread(s) per core') threads/core, $(lsc 'Core(s) per socket') cores/socket, $(lsc 'Socket(s)') sockets; allowed $allowed ($count); quota:${quota:- none}; avx2 $avx2; clocksource $clocksource; the tool's loud threshold here: $(mc3 "$bm") cores, clean: $(mc3 "$cm")"

# ── cgroups, the user manager, the tool's scope ──
fs=$(stat -fc %T /sys/fs/cgroup 2>/dev/null || printf '?')
uid=$(id -u)
mgr=/sys/fs/cgroup/user.slice/user-$uid.slice/user@$uid.service
ctl=$(first "$mgr/cgroup.controllers")
deleg=""
for c in cpu cpuset memory pids; do
  [[ " $ctl " == *" $c "* ]] && deleg+=" $c"
done
put cgroup_fs "$fs"
put cgroup_root_controllers "$(first /sys/fs/cgroup/cgroup.controllers)"
# what user@.service would delegate, also when no manager runs (root in a VM often has none)
unit=$(timeout 10 systemctl show -p DelegateControllers --value "user@$uid.service" 2>/dev/null)
load_state=$(timeout 10 systemctl show -p LoadState --value "user@$uid.service" 2>/dev/null)
put user_manager_cgroup "$([ -d "$mgr" ] && printf present || printf absent)"
put user_manager_controllers "${deleg# }"
put user_unit_load_state "${load_state:--}"
put user_unit_delegates "${unit:--}"
say "cgroup: $fs; root controllers: $(first /sys/fs/cgroup/cgroup.controllers); user manager cgroup $([ -d "$mgr" ] && printf 'present, delegates:%s' "${deleg:- none of cpu cpuset memory pids}" || printf absent); user@$uid.service ${load_state:--}, delegates: ${unit:--}"

# systemctl/systemd-run need the manager's runtime dir; a root shell often lacks it
rt=${XDG_RUNTIME_DIR:-}
[ -z "$rt" ] && [ -d "/run/user/$uid" ] && rt=/run/user/$uid
state=$(XDG_RUNTIME_DIR=$rt timeout 10 systemctl --user is-system-running 2>&1 | head -n1)
has systemctl || state="(no systemctl)"
scope_try() {
  local err
  if ! has systemd-run; then printf 'no systemd-run'; return; fi
  if err=$(XDG_RUNTIME_DIR=$rt timeout 15 systemd-run --user --scope -q "$@" true 2>&1); then
    printf ok
  else
    printf 'fails: %s' "$(printf '%s' "$err" | head -n1 | cut -c1-120)"
  fi
}
scope=$(scope_try)
scope_props=$(scope_try -p MemoryMax=1G -p MemorySwapMax=0)
put user_manager_state "$state"
put systemd_run_scope "$scope"
put systemd_run_scope_memory "$scope_props"
say "user manager: $state; systemd-run --user --scope: $scope; with MemoryMax/MemorySwapMax: $scope_props"
if [ "$scope" != ok ] && [ "$uid" = 0 ] && [ "$pid1" = systemd ]; then
  put scope_hint "root with systemd as PID 1: run.sh starts user@0.service"
  say "  root with systemd as PID 1: run.sh starts user@0.service and retries"
fi
# without a scope, run.sh sets BENCH_ACCOUNTING=tree: the run becomes its descendants' subreaper
# (prctl) and reads each one's CPU clock (here pid 1's: another process's), as tree.ts does; python3
# says why one fails (errno)
tree_try() {
  local out
  has python3 || { printf 'unchecked (no python3); unchecked'; return; }
  out=$(python3 -I -c 'import ctypes, os, time
libc = ctypes.CDLL(None, use_errno=True)
one, zero = ctypes.c_ulong(1), ctypes.c_ulong(0)
sub = "ok" if libc.prctl(36, one, zero, zero, zero) == 0 else "fails: " + os.strerror(ctypes.get_errno())
try:
    time.clock_gettime(-8 * 1 - 6)  # MAKE_PROCESS_CPUCLOCK(1, CPUCLOCK_SCHED)
    clock = "ok"
except OSError as error:
    clock = "fails: " + str(error.strerror)
print(sub + "; " + clock)' 2>&1 | tail -n1 | cut -c1-160)
  # a traceback's last line is its error: no field of its own
  case $out in
    *"; "*) printf '%s' "$out" ;;
    *) printf 'unchecked (python3: %s); unchecked' "$out" ;;
  esac
}
# the same through the tool's own path: tree.ts (bun:ffi, libc.so.6) with the bun on PATH
tree_bun() {
  has bun && [ -n "$ROOT" ] || { printf 'unchecked (no bun, or no checkout)'; return; }
  # shellcheck disable=SC2016 # JavaScript
  (cd / && TREE_TS=$ROOT/bench/tool/tree.ts timeout 60 bun -e '
    try {
      const { clockUs, subreaper } = await import(process.env.TREE_TS);
      subreaper();
      console.log(clockUs(1) === undefined ? "fails: the CPU clock of pid 1 is unreadable" : "ok");
    } catch (error) {
      console.log(`fails: ${error?.message ?? error}`);
    }' 2>&1) | tail -n1 | cut -c1-160
}
tree=$(tree_try)
tree_ts=$(tree_bun)
zombies=$(cat /proc/[0-9]*/status 2>/dev/null | grep -c '^State:[[:space:]]*Z')
put tree_subreaper "${tree%%; *}"
put tree_cpu_clock "${tree#*; }"
put tree_ts "$tree_ts"
num zombies "$zombies"
say "tree accounting (without a scope): subreaper ${tree%%; *}; another process's CPU clock ${tree#*; }; both through tree.ts (bun $(bun --version 2>/dev/null || printf none)) $tree_ts; zombies now $zombies"

psi=$(sed -n 's/^some avg10=\([0-9.]*\) .*/\1/p' /proc/pressure/cpu 2>/dev/null)
put psi_cpu_some_avg10 "${psi:-unavailable}"
put psi_cgroup "$(yn test -r "/sys/fs/cgroup$cg/cpu.pressure")"
say "PSI: cpu some avg10 ${psi:-unavailable}; in this cgroup: $(yn test -r "/sys/fs/cgroup$cg/cpu.pressure")"

# ── memory and disk ──
mem() { sed -n "s/^$1:[[:space:]]*\([0-9]*\) kB/\1/p" /proc/meminfo; }
mtot=$(($(mem MemTotal) / 1024)) mav=$(($(mem MemAvailable) / 1024)) swp=$(($(mem SwapTotal) / 1024))
memmax=$(first "/sys/fs/cgroup$cg/memory.max")
shm=$(df -Pk /dev/shm 2>/dev/null | awk 'NR == 2 { printf "%d", $2 / 1024 }')
num mem_total_mb "$mtot"
num mem_available_mb "$mav"
num swap_mb "$swp"
put cgroup_memory_max "$memmax"
put dev_shm_mb "${shm:--}"
disk() {
  local d=$1
  while [ ! -e "$d" ]; do d=$(dirname "$d"); done
  df -Pk "$d" 2>/dev/null | awk 'NR == 2 { printf "%.1f", $4 / 1048576 }'
}
cache=${XDG_CACHE_HOME:-$HOME/.cache}
here=${ROOT:-$PWD}
put disk_free_gb_checkout "$(disk "$here")"
put disk_free_gb_cache "$(disk "$cache")"
say "memory: ${mtot} MB, ${mav} MB available, swap ${swp} MB, cgroup memory.max $memmax, /dev/shm ${shm:--} MB; disk free: $(disk "$here") GB at the checkout, $(disk "$cache") GB at the cache"

# ── what a browser needs at launch: threads (RLIMIT_NPROC binds a non-root user: Chrome aborted at
# 64 in a container), and a writable $HOME/.config (Chrome keeps its crash database there; without
# it Chrome 159 died at launch in a container: one cause that fits a Codex task's crash) ──
nproc_max=$(ulimit -u)
threads_now=$(find /proc -maxdepth 3 -path '/proc/[0-9]*/task/[0-9]*' -user "$uid" 2>/dev/null | wc -l)
pids_max=$(first "/sys/fs/cgroup$cg/pids.max")
config_w=$(writable "$HOME/.config")
put ulimit_nproc "$nproc_max"
num threads_of_uid "$threads_now"
put cgroup_pids_max "$pids_max"
put home_config_writable "$config_w"
say "limits: ulimit -u $nproc_max$([ "$uid" = 0 ] && printf ' (root: usually exempt)') with $threads_now threads of uid $uid now, cgroup pids.max $pids_max; \$HOME/.config writable: $config_w"

# ── the sandbox, as Chrome meets it at start: full Chrome's ProcessSingleton opens an AF_UNIX
# socket() first (denied, it aborts: a Codex task's Chrome 159; run.sh then runs Chrome's headless
# shell), bun's and node's spawns need socketpair(), and crashpad ptrace()s its client (harmless
# when denied); python3 says why one fails (errno) ──
sandbox_try() {
  has python3 || { printf 'unchecked (no python3); unchecked; unchecked'; return; }
  python3 -I -c 'import ctypes, os, signal, socket, time
def probe(step):
    try:
        step()
        return "ok"
    except OSError as error:
        return "fails: " + str(error.strerror or error)
def unix():
    socket.socket(socket.AF_UNIX, socket.SOCK_STREAM).close()
def pair():
    for end in socket.socketpair(socket.AF_UNIX, socket.SOCK_STREAM):
        end.close()
def ptrace():
    libc = ctypes.CDLL(None, use_errno=True)
    child = os.fork()
    if child == 0:
        time.sleep(10)
        os._exit(0)
    try:
        if libc.ptrace(0x4206, child, None, None) != 0:  # PTRACE_SEIZE: the child keeps running
            raise OSError(ctypes.get_errno(), os.strerror(ctypes.get_errno()))
    finally:
        os.kill(child, signal.SIGKILL)
        os.waitpid(child, 0)
print("; ".join(probe(step) for step in (unix, pair, ptrace)))' 2>&1 | tail -n1 | cut -c1-200
}
sandbox=$(sandbox_try)
IFS=';' read -r sb_unix sb_pair sb_ptrace <<<"$sandbox"
[ -n "$sb_ptrace" ] || { sb_unix="unchecked (python3: $sandbox)" sb_pair=unchecked sb_ptrace=unchecked; }
yama=$(first /proc/sys/kernel/yama/ptrace_scope)
put sandbox_unix_socket "${sb_unix# }"
put sandbox_socketpair "${sb_pair# }"
put sandbox_ptrace_child "${sb_ptrace# }"
put yama_ptrace_scope "$yama"
say "sandbox: AF_UNIX socket() ${sb_unix# } (full Chrome's ProcessSingleton); socketpair() ${sb_pair# } (bun's and node's spawns); ptrace of a child ${sb_ptrace# } (Chrome's crashpad; Yama ptrace_scope $yama)"

# ── runtimes and tools ──
pin_bun=$(first "${ROOT:-/nonexistent}/.bun-version")
pin_node=$(first "${ROOT:-/nonexistent}/.github/.node-version")
[ "$pin_node" = - ] || pin_node=v$pin_node
bun_v=$(bun --version 2>/dev/null || printf none)
node_v=$(node --version 2>/dev/null || printf none)
match() { if [ "$2" = - ]; then printf 'no pin here'; elif [ "$1" = "$2" ]; then printf 'at pin'; else printf 'pin %s' "$2"; fi; }
put bun "$bun_v"
put bun_pin "$pin_bun"
put node "$node_v"
put node_pin "$pin_node"
# run.sh's own copies at the pins (its downloads, or an environment's setup script)
cached=$HOME/.cache/stage1-bench/runtimes
case $(uname -m) in x86_64) node_arch=x64 ;; aarch64) node_arch=arm64 ;; *) node_arch=$(uname -m) ;; esac
rt_bun=$( [ "$("$cached/bun-$pin_bun/bin/bun" --version 2>/dev/null)" = "$pin_bun" ] && printf yes || printf no)
rt_node=$( [ "$("$cached/node-$pin_node-linux-$node_arch/bin/node" --version 2>/dev/null)" = "$pin_node" ] && printf yes || printf no)
missing=""
for t in git flock timeout curl tar unzip python3 sha256sum sha512sum base64; do has "$t" || missing+=" $t"; done
put tools_missing "${missing# }"
put runtimes_cached "bun $rt_bun, node $rt_node"
chrome_v=$(timeout 10 /usr/bin/google-chrome --version 2>/dev/null || printf none)
put usr_bin_google_chrome "$chrome_v"
say "bun $bun_v ($(match "$bun_v" "$pin_bun")); node $node_v ($(match "$node_v" "$pin_node")); at the pins in run.sh's cache: bun $rt_bun, node $rt_node; tools missing:${missing:- none}; /usr/bin/google-chrome: $chrome_v"

# ── network: which of these variables are set (names only), then HEAD of each host the install needs ──
set_vars=""
for v in HTTPS_PROXY https_proxy HTTP_PROXY http_proxy NO_PROXY no_proxy NODE_EXTRA_CA_CERTS SSL_CERT_FILE \
  CLAUDE_CODE_REMOTE CHROMIUM CHROME_PATH PLAYWRIGHT_BROWSERS_PATH XDG_CACHE_HOME; do
  [ -n "${!v:-}" ] && set_vars+=" $v"
done
put vars_set "${set_vars# }"
# reach <url>: HEAD's outcome
reach() {
  local out rc code
  out=$(curl -sS -I --max-time 6 "$1" 2>&1)
  rc=$?
  code=$(printf '%s\n' "$out" | grep -i '^HTTP/' | tail -n1 | cut -d' ' -f2)
  if printf '%s' "$out" | grep -qi '^x-deny-reason: *host_not_allowed'; then printf 'blocked (403 host_not_allowed)'
  elif [ "$rc" = 0 ]; then printf 'ok (HTTP %s)' "${code:-?}"
  elif printf '%s' "$out" | grep -q 'CONNECT tunnel failed, response 403'; then printf 'blocked (proxy CONNECT 403)'
  else
    case $rc in
      6) printf 'no DNS' ;; 7) printf 'refused' ;; 28) printf 'timeout' ;;
      35 | 60) printf 'TLS failed (curl %s)' "$rc" ;; *) printf 'failed (curl %s)' "$rc" ;;
    esac
  fi
}
line="network (variables set:${set_vars:- none}):"
for h in registry.npmjs.org nodejs.org cdn.playwright.dev storage.googleapis.com github.com; do
  r=$(if has curl; then reach "https://$h/"; else printf 'no curl'; fi)
  put "reach_$h" "$r"
  line+=" $h $r;"
done
say "${line%;}"
# run.sh's node where nodejs.org is blocked: its bin/node from npm (cloud/lib.sh npm_node)
npm_pkg=node-linux-$node_arch@${pin_node#v}
npm_reach=$(if has curl; then reach "https://registry.npmjs.org/${npm_pkg/@//}"; else printf 'no curl'; fi)
npm_pinned=$(node_sha256 "$pin_node" "$node_arch" >/dev/null && printf yes || printf no)
put npm_node "$npm_reach"
put npm_node_sha256_pinned "$npm_pinned"
say "  npm $npm_pkg (run.sh's node when nodejs.org is blocked): $npm_reach; its bin/node's sha256 pinned in the kit: $npm_pinned"

# ── Playwright's Chromium at the client's pin (the tool launches channel "chromium") ──
pwdir=${PLAYWRIGHT_BROWSERS_PATH:-$cache/ms-playwright}
pw_pin=$(sed -n 's/.*"@playwright\/test": *"\([^"]*\)".*/\1/p' "${ROOT:-/nonexistent}/package.json" 2>/dev/null)
bj=""
for f in "${ROOT:-/nonexistent}"/node_modules/.bun/playwright-core@"$pw_pin"/node_modules/playwright-core/browsers.json \
  "${ROOT:-/nonexistent}"/node_modules/playwright-core/browsers.json; do
  [ -r "$f" ] && bj=$f && break
done
if [ -n "$bj" ]; then
  rev=$(sed -n '/"name": "chromium"/,/}/s/.*"revision": "\([^"]*\)".*/\1/p' "$bj")
  ver=$(sed -n '/"name": "chromium"/,/}/s/.*"browserVersion": "\([^"]*\)".*/\1/p' "$bj")
  exe=$pwdir/chromium-$rev/chrome-linux64/chrome
  have=$( { [ -x "$exe" ] && [ -e "$pwdir/chromium-$rev/INSTALLATION_COMPLETE" ] && printf installed; } || printf missing)
  shell=$pwdir/chromium_headless_shell-$rev
  shell_have=$( { [ -x "$shell/chrome-headless-shell-linux64/chrome-headless-shell" ] && [ -e "$shell/INSTALLATION_COMPLETE" ] && printf installed; } || printf missing)
  pw="Playwright $pw_pin pins chromium $rev ($ver): $have, its headless shell (run.sh's where full Chrome aborts at launch): $shell_have"
else
  present=$(for d in "$pwdir"/chromium-[0-9]*; do [ -e "$d" ] && printf '%s ' "${d##*/}"; done)
  present=${present% }
  pw="Playwright ${pw_pin:-?} not installed here (no browsers.json); chromium dirs present: ${present:-none}"
fi
pw_w=$(writable "$pwdir")
# without Playwright's build, run.sh launches the newest of these (cloud/lib.sh newest_chrome)
locals=()
for d in "$pwdir"/chromium-[0-9]*; do
  [ -e "$d/INSTALLATION_COMPLETE" ] && locals+=("$d"/chrome-linux*/chrome)
done
newest=$(newest_chrome "${locals[@]}" "${CHROME_PATH:-}" /usr/bin/google-chrome || printf none)
put playwright_chromium "$pw"
put browsers_dir_writable "$pw_w"
put newest_local_chrome "$newest"
say "$pw; browsers directory${PLAYWRIGHT_BROWSERS_PATH:+ (PLAYWRIGHT_BROWSERS_PATH)} writable: $pw_w; newest local Chrome (run.sh's fallback): ${newest:-none}"

# ── 60 s of 100-ms windows: cores busy outside this script (as lock.ts reads them), and steal ──
# read -t on a pipe nobody writes sleeps without a fork; this shell's own ticks are subtracted
exec {sfd}<> <(:)
load1=$(cut -d' ' -f1 /proc/loadavg)
sample() {
  local u n s i w q sq st rest f
  read -r _ u n s i w q sq st rest </proc/stat
  B=$((u + n + s + q + sq + st)) T=$((u + n + s + q + sq + st + i + w)) S=$st
  read -r -a f <"/proc/$BASHPID/stat"
  O=$((f[13] + f[14]))
}
hist=(0 0 0 0 0 0 0) over25=0 over50=0 over100=0 overbm=0 overcm=0 streak=0 longest=0 smax=0 windows=0
series=""
sample
B0=$B T0=$T S0=$S O0=$O pB=$B pT=$T pS=$S pO=$O
end=$((${EPOCHREALTIME/./} + 60000000))
while [ "${EPOCHREALTIME/./}" -lt "$end" ]; do
  read -r -t 0.1 -u "$sfd" _
  sample
  dT=$((T - pT))
  if [ "$dT" -gt 0 ]; then
    mc=$(((B - pB - (O - pO)) * threads * 1000 / dT))
    [ "$mc" -lt 0 ] && mc=0
    sm=$(((S - pS) * threads * 1000 / dT))
    [ "$sm" -gt "$smax" ] && smax=$sm
    series+="$mc,"
    windows=$((windows + 1))
    if [ "$mc" -eq 0 ]; then b=0; elif [ "$mc" -le 100 ]; then b=1; elif [ "$mc" -le 250 ]; then b=2
    elif [ "$mc" -le 500 ]; then b=3; elif [ "$mc" -le 1000 ]; then b=4; elif [ "$mc" -le 2000 ]; then b=5; else b=6; fi
    hist[b]=$((hist[b] + 1))
    [ "$mc" -gt 250 ] && over25=$((over25 + 1))
    [ "$mc" -gt 500 ] && over50=$((over50 + 1))
    [ "$mc" -gt 1000 ] && over100=$((over100 + 1))
    [ "$mc" -gt "$cm" ] && overcm=$((overcm + 1))
    if [ "$mc" -gt "$bm" ]; then
      overbm=$((overbm + 1)) streak=$((streak + 1))
      [ "$streak" -gt "$longest" ] && longest=$streak
    else
      streak=0
    fi
  fi
  pB=$B pT=$T pS=$S pO=$O
done
exec {sfd}<&-
dT=$((T - T0))
steal_pct=$(((S - S0) * 10000 / (dT > 0 ? dT : 1)))
mean=$(((B - B0 - (O - O0)) * threads * 1000 / (dT > 0 ? dT : 1)))
w=$((windows > 0 ? windows : 1))
pct() { printf '%d.%d%%' $(($1 * 100 / w)) $(($1 * 1000 / w % 10)); }
num windows "$windows"
num busy_hist "[$(IFS=,; printf '%s' "${hist[*]}")]"
put busy_hist_bins "0, <=0.1, <=0.25, <=0.5, <=1, <=2, >2 cores"
num busy_series_mc "[${series%,}]"
num over_025 "$over25"
num over_050 "$over50"
num over_100 "$over100"
num over_busy_max "$overbm"
num over_clean_max "$overcm"
num longest_loud_windows "$longest"
num steal_pct_x100 "$steal_pct"
num steal_window_max_mc "$smax"
num mean_busy_mc "$mean"
put loadavg1_start "$load1"
put loadavg1_end "$(cut -d' ' -f1 /proc/loadavg)"
say "load from others, $windows windows of 100 ms over 60 s (cores: 0 / ≤0.1 / ≤0.25 / ≤0.5 / ≤1 / ≤2 / >2): ${hist[*]}"
say "  mean $((mean / 1000)).$(printf '%03d' $((mean % 1000))) cores; over 0.25: $(pct "$over25"), over 0.5: $(pct "$over50"), over 1: $(pct "$over100"); over the tool's loud threshold here: $(pct "$overbm"), longest run $longest windows; over its clean threshold: $(pct "$overcm")"
say "  steal $((steal_pct / 100)).$(printf '%02d' $((steal_pct % 100)))% of CPU time (max $((smax / 1000)).$(printf '%03d' $((smax % 1000))) cores in a window); loadavg1 $load1 -> $(cut -d' ' -f1 /proc/loadavg)"

# ── JSON ──
esc() { local s=${1//\\/\\\\}; s=${s//\"/\\\"}; s=${s//[[:cntrl:]]/ }; printf '%s' "$s"; }
mkdir -p "$OUT" || exit 1
{
  printf '{'
  for k in "${!KEYS[@]}"; do
    [ "$k" -gt 0 ] && printf ','
    v=${VALS[k]}
    if [ "${v:0:1}" = n ]; then printf '\n  "%s": %s' "${KEYS[k]}" "${v:1}"
    else printf '\n  "%s": "%s"' "${KEYS[k]}" "$(esc "${v:1}")"; fi
  done
  printf '\n}\n'
} >"$OUT/facts.json"
printf '%s' "$REPORT" >"$OUT/facts.txt"
echo "written: $OUT/facts.txt, $OUT/facts.json"
