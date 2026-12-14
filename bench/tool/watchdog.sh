#!/bin/bash
# Memory watchdog for an agent session (bench/README.md). The watchdog excludes the session
# process (ROOT) and itself from its targets. It exits when ROOT does.
#
#   bench/tool/watchdog.sh [ROOT]   (in the background; ROOT: the nearest ancestor named in
#                                    WATCHDOG_AGENTS, default "claude codex")
#
# The watchdog watches ROOT's descendants. WATCHDOG_MATCH adds processes whose command lines
# match an extended regex anywhere in the visible process table, including other sessions.
# - Kernel layer: set oom_score_adj to 1000 where permitted to increase the chance that the
#   kernel's OOM killer selects a watched process.
# - Watchdog layer, every second: SIGKILL watched processes over WATCHDOG_PER_MB of RSS. If none
#   were killed, SIGKILL the largest watched process when MemAvailable is below WATCHDOG_LOW_MB
#   or total watched RSS exceeds WATCHDOG_TOTAL_MB. Defaults: 15%, 12% and 45% of MemTotal
#   (at least 2048, 1024 and 3072 MB).
# Each pass runs one ps and one awk; /proc reads and writes are shell builtins. Log: WATCHDOG_LOG
# (default ~/.cache/stage1-bench/watchdog.log). WATCHDOG_DRY=1 logs kills instead of making them
# and leaves oom_score_adj alone; WATCHDOG_ONCE=1 runs one pass.
set -u
LOG=${WATCHDOG_LOG:-$HOME/.cache/stage1-bench/watchdog.log}
mkdir -p -- "$(dirname -- "$LOG")" || exit 1
total_mb=
while read -r k v _; do [ "$k" = MemTotal: ] && { total_mb=$((v / 1024)); break; }; done < /proc/meminfo
pct() { local v=$((total_mb * $1 / 100)); echo $((v > $2 ? v : $2)); }
PER=${WATCHDOG_PER_MB:-$(pct 15 2048)}
LOW=${WATCHDOG_LOW_MB:-$(pct 12 1024)}
TOTAL=${WATCHDOG_TOTAL_MB:-$(pct 45 3072)}
log() { echo "$(date -Is) $*" >> "$LOG"; }
ROOT=${1:-}
if [ -z "$ROOT" ]; then
  p=$PPID
  while [ -n "$p" ] && [ "$p" -gt 1 ]; do
    comm=$(ps -o comm= -p "$p")
    for name in ${WATCHDOG_AGENTS:-claude codex}; do [ "$comm" = "$name" ] && ROOT=$p; done
    [ -n "$ROOT" ] && break
    p=$(ps -o ppid= -p "$p" | tr -d ' ')
  done
fi
if [ -z "$ROOT" ] || [ ! -d "/proc/$ROOT" ]; then
  log "watchdog: no session process (pass ROOT, or set WATCHDOG_AGENTS)"
  echo "watchdog: no session process (pass ROOT, or set WATCHDOG_AGENTS)" >&2
  exit 2
fi
kill9() { # pid rssMB why
  local a=() cmd action=KILL
  mapfile -d '' -t a 2> /dev/null < "/proc/$1/cmdline"
  cmd="${a[*]}"
  if [ "${WATCHDOG_DRY:-}" = 1 ]; then
    action="DRY would KILL"
  else
    kill -9 "$1" 2> /dev/null || return 1
  fi
  log "$action $3 rss=${2}MB pid=$1 cmd=${cmd:0:160}" || exit 1
}
log "watchdog start pid $$ root $ROOT: per ${PER} MB, low ${LOW} MB, total ${TOTAL} MB${WATCHDOG_MATCH:+, match ${WATCHDOG_MATCH}}" || exit 1
while true; do
  [ -d "/proc/$ROOT" ] || { log "watchdog: session $ROOT ended"; exit 0; }
  avail=
  while read -r k v _; do [ "$k" = MemAvailable: ] && { avail=$((v / 1024)); break; }; done < /proc/meminfo
  mapfile -t procs < <(ps -eo pid=,ppid=,rss=,args= | awk -v root="$ROOT" -v self="$$" -v pat="${WATCHDOG_MATCH:-}" '
    { pid = $1; pp[pid] = $2; rss[pid] = $3; $1 = $2 = $3 = ""; args[pid] = $0 }
    END {
      for (p in pp) {
        if (p == root || p == self || args[p] ~ /watchdog\.sh/) continue
        hit = (pat != "" && args[p] ~ pat); q = pp[p]; n = 0
        while (!hit && q > 1 && n < 64) { if (q == root) hit = 1; q = pp[q]; n++ }
        if (hit) printf "%d %d\n", p, int(rss[p] / 1024)
      }
    }')
  total=0 best='' bestrss=0 killed=0
  for line in "${procs[@]}"; do
    pid=${line% *} rss=${line#* }
    total=$((total + rss))
    adj=
    read -r adj 2> /dev/null < "/proc/$pid/oom_score_adj"
    if [ -n "$adj" ] && [ "$adj" != 1000 ] && [ "${WATCHDOG_DRY:-}" != 1 ]; then
      echo 1000 2> /dev/null > "/proc/$pid/oom_score_adj"
    fi
    if [ "$rss" -gt "$PER" ]; then
      kill9 "$pid" "$rss" "over-${PER}MB" && killed=1
      continue
    fi
    if [ "$rss" -gt "$bestrss" ]; then best=$pid bestrss=$rss; fi
  done
  # After a per-process kill, check pressure again with the next memory sample.
  if [ "$killed" = 0 ] && [ -n "$best" ] && { [ "${avail:-$LOW}" -lt "$LOW" ] || [ "$total" -gt "$TOTAL" ]; }; then
    kill9 "$best" "$bestrss" "largest(avail=${avail}MB,total=${total}MB)"
  fi
  if [ "${WATCHDOG_ONCE:-}" = 1 ]; then
    log "pass: ${#procs[@]} watched, ${total} MB in all, largest ${bestrss} MB (pid ${best:-none}), available ${avail} MB"
    exit 0
  fi
  sleep 1
done
