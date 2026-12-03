# shellcheck shell=bash
# What run.sh (and facts.sh) source (bench/cloud/README.md), apart so that bench/tool/cloud.test.ts
# can run it: the tarball's secret filter, the fallback engine set a refusal names, the engines
# without the chrome engines, a command line as text, the CPU model, the downloads from npm (their
# integrity; node's bin/node against the kit's pin) and of Chrome for Testing, the newest local
# Chrome, a launch of Chrome and the headless shell where full Chrome aborts in it, and whether a
# directory takes a file.

# Values of secret-like variables (and a proxy URL's user info), one per line, that no packed file
# may hold. Only lines of 8 or more characters (an empty one would match every file); a value that
# names an existing path, and "proxy-injected" (a cloud session's GH_TOKEN and GITHUB_TOKEN, a
# placeholder), are none.
secret_values() {
  local n v
  shopt -s nocasematch
  for n in $(compgen -e); do
    v=${!n}
    if [[ $n =~ _proxy$ && $v =~ ://([^@/]+)@ ]]; then v=${BASH_REMATCH[1]}
    elif [[ ! $n =~ TOKEN|SECRET|PASS|KEY|AUTH|CRED ]]; then continue; fi
    [ -e "$v" ] || [ "$v" = proxy-injected ] || printf '%s\n' "$v"
  done | awk 'length >= 8'
  shopt -u nocasematch
}

# The files among "$@" that hold a `secret_values` line, one name per line (values never printed)
secret_files() { grep -lF -f <(secret_values) -- "$@" 2>/dev/null; }

# The tool's refusal on stdin ("…smaller engine sets that fit (…): bun, chrome: 15.0 s, 9 rounds:
# bun 70%, chrome 99%; …"): the first engine set whose 6 rounds, plus 30 s, fit $1 seconds
fallback_set() {
  sed -n 's/.*smaller engine sets that fit ([^)]*): //p' | head -n1 \
    | awk -v left="$1" -F'; ' '{ for (i = 1; i <= NF; i++) { split($i, a, ": "); s = a[2] + 0
        if (s > 0 && 6 * s + 30 <= left) { gsub(/ /, "", a[1]); print a[1]; exit } } }'
}

# no_chrome <engines>: the comma-separated list without its chrome engines (chrome, chrome-*); bun,node
# when none is left
no_chrome() {
  local e list out=()
  IFS=, read -ra list <<<"$1"
  for e in "${list[@]}"; do [[ $e == chrome || $e == chrome-* ]] || out+=("$e"); done
  [ "${#out[@]}" -gt 0 ] || out=(bun node)
  (IFS=,; printf '%s\n' "${out[*]}")
}

# words <word>…: a command line as text, a word with other characters than these in single quotes
# (so bash reads it back as the same words)
words() {
  local w q="'" out=()
  for w; do
    if [[ $w =~ ^[A-Za-z0-9_./:,=%+@-]+$ ]]; then out+=("$w")
    else out+=("'${w//$q/$q\\$q$q}'"); fi
  done
  printf '%s' "${out[*]}"
}

# The CPU model as /proc/cpuinfo names it (its first "model name"); "?" without one
cpu_model() {
  local model
  model=$(awk -F': *' '/^model name/ { print $2; exit }' /proc/cpuinfo 2>/dev/null)
  printf '%s' "${model:-?}"
}

# fetch <seconds> <file> <url>: a download, a retry only within the first attempt's limit (at most
# about twice it in all)
fetch() { curl -fsS --retry 2 --retry-max-time "$1" --max-time "$1" -o "$2" "$3"; }

# A file's sha512 as the npm registry's `integrity` gives it: sha512-<base64>
integrity() { printf 'sha512-%s' "$(printf '%b' "$(sha512sum "$1" | cut -d' ' -f1 | sed 's/../\\x&/g')" | base64 -w0)"; }

# npm_tarball <registry> <package> <version> <file>: the package's tarball into <file>, checked
# against the registry's sha512 integrity; on failure, why on stdout (curl's message included)
npm_tarball() {
  local meta url want err
  meta=$(curl -fsS --retry 2 --retry-max-time 30 --max-time 30 "$1/$2/$3" 2>&1) \
    || { echo "$2@$3: no metadata from $1: $meta"; return 1; }
  url=$(grep -o '"tarball":"[^"]*"' <<<"$meta" | head -n1 | cut -d'"' -f4)
  want=$(grep -o '"integrity":"sha512-[^"]*"' <<<"$meta" | head -n1 | cut -d'"' -f4)
  [ -n "$url" ] && [ -n "$want" ] || { echo "$2@$3: no tarball or sha512 integrity in its metadata"; return 1; }
  err=$(fetch 300 "$4" "$url" 2>&1) || { echo "$2@$3: download failed: $url: $err"; return 1; }
  [ "$(integrity "$4")" = "$want" ] || { echo "$2@$3: integrity mismatch"; return 1; }
}

# bin/node's sha256 in nodejs.org's own node-<version>-linux-<arch>.tar.gz (checked against its
# SHASUMS256.txt, whose signature is a release key's), for `npm_node`: none for another version
node_sha256() {
  case $1-$2 in
    v26.13.1-x64) echo d931c649850ffa7155b8ceffb400dc916ef325866e509cc52ae36e33e8fbb9a9 ;;
    *) return 1 ;;
  esac
}

# npm_node <registry> <version, no v> <arch> <sha256> <dir>: bin/node of node-linux-<arch>@<version>
# (a republish of nodejs.org's builds) into <dir>/bin/node, the tarball checked against the
# registry's integrity and bin/node against <sha256> (`node_sha256`); on failure, why on stdout
npm_node() {
  local tmp=$5/.npm got
  [ -n "$4" ] || { echo "no pinned sha256 of bin/node for v$2 linux-$3 (cloud/lib.sh node_sha256)"; return 1; }
  rm -rf "$tmp"
  mkdir -p "$tmp" "$5/bin" || { echo "cannot write $5"; return 1; }
  npm_tarball "$1" "node-linux-$3" "$2" "$tmp/node.tgz" || return 1
  tar -xzf "$tmp/node.tgz" -C "$tmp" package/bin/node 2>/dev/null || { echo "node-linux-$3@$2: no package/bin/node"; return 1; }
  got=$(sha256sum "$tmp/package/bin/node" | cut -d' ' -f1)
  [ "$got" = "$4" ] || { echo "node-linux-$3@$2: bin/node sha256 $got, pinned $4"; rm -rf "$tmp"; return 1; }
  chmod +x "$tmp/package/bin/node" && mv "$tmp/package/bin/node" "$5/bin/node" && rm -rf "$tmp"
}

# unpack <zip> <dir>: unzip, else python3 (its zipfile drops the mode bits: set them again)
unpack() {
  if command -v unzip >/dev/null 2>&1; then unzip -q "$1" -d "$2"; return; fi
  command -v python3 >/dev/null 2>&1 || { echo "neither unzip nor python3"; return 1; }
  python3 -I -c 'import os, sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as z:
    for info in z.infolist():
        mode = info.external_attr >> 16
        path = z.extract(info, sys.argv[2])
        if mode & 0o111: os.chmod(path, mode & 0o777)' "$1" "$2"
}

# cft_zip <url> <dir> <executable> <lock>: a Chrome for Testing zip into <dir> as Playwright installs
# a browser (<dir>/<executable>, then its INSTALLATION_COMPLETE marker), unpacked under the shared
# lock <lock> (>> leaves the file as it is) in a temporary directory beside <dir>, removed after; an
# incomplete <dir> (no marker) is replaced. On failure, why on stdout (curl's message included)
cft_zip() {
  local url=$1 dir=$2 exe=$3 tmp err
  tmp=$(dirname "$dir")/.stage1-dl-$(basename "$dir")
  if [ -e "$dir" ]; then
    [ -e "$dir/INSTALLATION_COMPLETE" ] && { echo "$dir is complete but has no $exe"; return 1; }
    rm -rf "$dir"
  fi
  if ! rm -rf "$tmp" || ! mkdir -p "$tmp"; then echo "cannot write $tmp"; return 1; fi
  if ! err=$(fetch 900 "$tmp/chrome.zip" "$url" 2>&1); then
    echo "$url: $err"
    rm -rf "$tmp"
    return 1
  fi
  if ! err=$( (flock -w 1200 9 && unpack "$tmp/chrome.zip" "$tmp/x") 9>>"$4" 2>&1) || [ ! -x "$tmp/x/$exe" ]; then
    echo "$url: no $exe unpacked${err:+: $(tail -n1 <<<"$err")}"
    rm -rf "$tmp"
    return 1
  fi
  mv "$tmp/x" "$dir" && touch "$dir/INSTALLATION_COMPLETE" && rm -rf "$tmp"
}

# newest_chrome <executable>…: the newest that answers --version (the first of equal versions), as
# "<version> <executable>"; nothing when none does
newest_chrome() {
  local exe v best="" top=""
  for exe; do
    v=$(timeout 10 "$exe" --version 2>/dev/null | grep -oE '[0-9]+(\.[0-9]+)+' | head -n1)
    [ -n "$v" ] || continue
    if [ -z "$top" ] || { [ "$v" != "$top" ] && [ "$(printf '%s\n' "$top" "$v" | sort -V | tail -n1)" = "$v" ]; }; then
      best=$exe top=$v
    fi
  done
  [ -n "$best" ] && printf '%s %s\n' "$top" "$best"
}

# launch_check <executable> <dir> <lock>: a headless launch that dumps about:blank's DOM (30 s at
# most, under the shared lock <lock>, a fresh profile in a temporary directory under <dir>, removed
# after): nothing on stdout when it does; else why, "exit <code>: " and its stderr's first FATAL
# line (else its last line), and exit 1
launch_check() {
  local tmp rc line
  tmp=$(mktemp -d -p "$2" .stage1-launch.XXXXXX) || { echo "cannot write $2"; return 1; }
  # ulimit -c 0: an abort (the ProcessSingleton's) would dump core, maybe into the working directory
  (ulimit -c 0 && flock -w 1200 9 && timeout -k 5 30 "$1" --headless --no-sandbox --disable-gpu \
    --user-data-dir="$tmp/profile" --dump-dom about:blank 9>&- >"$tmp/out" 2>"$tmp/err") 9>>"$3"
  rc=$?
  if [ "$rc" = 0 ] && grep -q '<html' "$tmp/out"; then rm -rf "$tmp"; return 0; fi
  line=$(grep -m1 ':FATAL:' "$tmp/err" 2>/dev/null || tail -n1 "$tmp/err" 2>/dev/null)
  rm -rf "$tmp"
  printf 'exit %s: %s\n' "$rc" "${line:-no stderr}" | cut -c1-300
  return 1
}

# chrome_pick <executable> <shell> <dir> <lock> <install…>: whether the chrome engines launch Chrome's
# headless shell <shell> instead of <executable>: yes (exit 0) when a launch of <executable>
# (`launch_check`) aborts in Chrome's ProcessSingleton, which every full Chrome on Linux sets up
# first through an AF_UNIX socket() (one a sandbox can deny: a Codex task's), and <shell>, which has
# none, launches once `<install…>` has put it in place (it may find it there); else no (exit 1).
# What it found on stdout, a line per step, for the log
chrome_pick() {
  local exe=$1 shell=$2 dir=$3 lock=$4 why
  shift 4
  if why=$(launch_check "$exe" "$dir" "$lock"); then echo "Chromium launches: $exe"; return 1; fi
  if [[ $why != *process_singleton_posix.cc* ]]; then
    echo "Chromium fails a headless launch (the smoke run shows the tool's): $exe: $why"
    return 1
  fi
  echo "full Chrome aborts at launch in its ProcessSingleton: $exe: $why"
  "$@" || { echo "Chrome's headless shell: not installed"; return 1; }
  if ! why=$(launch_check "$shell" "$dir" "$lock"); then
    echo "Chrome's headless shell fails a launch too: $shell: $why"
    return 1
  fi
  echo "Chrome's headless shell launches: $shell ($(timeout 10 "$shell" --version 2>/dev/null | head -n1 | sed 's/ *$//'))"
}

# writable <path>: "yes" when this user can create a file in it, or in its nearest existing parent,
# else "no" (a probe file, removed at once: a sandbox such as Landlock can refuse what `test -w`
# allows)
writable() {
  local d=$1 f
  while [ ! -e "$d" ]; do d=$(dirname "$d"); done
  if f=$(mktemp -p "$d" .stage1-facts.XXXXXX 2>/dev/null); then rm -f "$f"; printf yes; else printf no; fi
}
