#!/bin/bash
set -euo pipefail

fail() {
  local status=$?
  printf '::error::%s\n' "$1"
  exit "$status"
}

pack_dir="$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/stage1-pack.XXXXXX")" \
  || fail "Could not create package verification directory"
trap 'rm -rf -- "${pack_dir:?}"' EXIT
pack_json="$pack_dir/pack.json"

echo "::group::npm pack output (pack.json)"
# TODO: Use bun pm pack when it supports --json; https://github.com/oven-sh/bun/issues/38191
npm pack --ignore-scripts --json | tee "$pack_json" \
  || fail "Package creation failed"
echo "::endgroup::"

name="$(jq -c '.[keys[0]].name' "$pack_json")" \
  || fail "Could not read package name"
[[ "$name" == '"stage1"' ]] \
  || fail "Unexpected package name (expected \"stage1\", got $name)"

LC_ALL=C sort > "$pack_dir/expected-files" <<'EOF'
LICENSE
README.md
dist/index.d.ts
dist/index.d.ts.map
dist/lease.d.ts
dist/lease.d.ts.map
dist/lite.d.ts
dist/lite.d.ts.map
dist/reconcile.d.ts
dist/reconcile.d.ts.map
dist/refs.d.ts
dist/refs.d.ts.map
dist/semilite.d.ts
dist/semilite.d.ts.map
dist/transaction.d.ts
dist/transaction.d.ts.map
dist/ultralite.d.ts
dist/ultralite.d.ts.map
dist/utils.d.ts
dist/utils.d.ts.map
dist/legacy/index.d.ts
dist/legacy/index.d.ts.map
dist/legacy/index.js
dist/legacy/index.js.map
dist/legacy/reconcile/keyed.d.ts
dist/legacy/reconcile/keyed.d.ts.map
dist/legacy/reconcile/keyed.js
dist/legacy/reconcile/keyed.js.map
dist/legacy/reconcile/non-keyed.d.ts
dist/legacy/reconcile/non-keyed.d.ts.map
dist/legacy/reconcile/non-keyed.js
dist/legacy/reconcile/non-keyed.js.map
dist/legacy/reconcile/reuse-lite.d.ts
dist/legacy/reconcile/reuse-lite.d.ts.map
dist/legacy/reconcile/reuse-lite.js
dist/legacy/reconcile/reuse-lite.js.map
dist/legacy/reconcile/reuse-nodes.d.ts
dist/legacy/reconcile/reuse-nodes.d.ts.map
dist/legacy/reconcile/reuse-nodes.js
dist/legacy/reconcile/reuse-nodes.js.map
dist/macro.d.ts
dist/macro.d.ts.map
dist/macro.js
dist/macro.js.map
dist/standalone.d.ts
dist/standalone.d.ts.map
dist/standalone.js
dist/standalone.js.map
dist/standalone.mjs
dist/standalone.mjs.map
dist/types.d.ts
dist/types.d.ts.map
package.json
src/composables/_internal.ts
src/composables/abortable.ts
src/composables/lease-scope.ts
src/composables/lease.ts
src/composables/reloadable.ts
src/composables/task.ts
src/composables/transact.ts
src/composables/transaction.ts
src/composables/when.ts
src/dev.ts
src/events.ts
src/index.ts
src/legacy/events.ts
src/legacy/index.ts
src/legacy/reconcile/keyed.ts
src/legacy/reconcile/non-keyed.ts
src/legacy/reconcile/reuse-lite.ts
src/legacy/reconcile/reuse-nodes.ts
src/legacy/runtime.ts
src/legacy/store.ts
src/legacy/types.ts
src/legacy/utils.ts
src/lite/composables/transaction.ts
src/lite/index.ts
src/lite/reconcile.ts
src/lite/signal.ts
src/macro.ts
src/macro/paths.ts
src/macro/refs.ts
src/macro/structure.ts
src/reconcile.ts
src/runtime.ts
src/semilite/composables/transaction.ts
src/semilite/index.ts
src/semilite/signal.ts
src/signal.ts
src/standalone/index.ts
src/standalone/runtime.ts
src/types.ts
src/ultralite/index.ts
src/ultralite/signal.ts
src/utils.ts
EOF

jq -r '.[keys[0]].files[].path' "$pack_json" | LC_ALL=C sort > "$pack_dir/actual-files" \
  || fail "Could not read packed file paths"
expected_count="$(wc -l < "$pack_dir/expected-files")"
actual_count="$(jq -c '.[keys[0]].entryCount' "$pack_json")" \
  || fail "Could not read packed entry count"

diff -u --label "Expected package files" --label "Actual package files" \
  "$pack_dir/expected-files" "$pack_dir/actual-files" \
  || fail "Package file list differs (expected $expected_count entries, got $actual_count)"
[[ "$actual_count" == "$expected_count" ]] \
  || fail "Unexpected package entry count (expected $expected_count, got $actual_count)"

filename="$(jq -er '.[keys[0]].filename' "$pack_json")" \
  || fail "Package filename missing"
mv -- "$filename" publish.tgz \
  || fail "Could not rename $filename to publish.tgz"
