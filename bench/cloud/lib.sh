# shellcheck shell=bash
# What run.sh sources (bench/cloud/README.md), apart so that bench/tool/cloud.test.ts can run it:
# the tarball's secret filter and the fallback engine set a refusal names.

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
