#!/bin/sh
# Runs test files in parallel, one process each. Every file uses its own database.
# Needs TEST_DATABASE_URL (see docker-compose.dev.yml) so the server is shared.
: "${TEST_DATABASE_URL:=postgres://decisions:decisions@127.0.0.1:5439/decisions}"
export TEST_DATABASE_URL
if [ $# -eq 0 ]; then set -- test/*.test.ts test/*.test.tsx; fi
out=$(mktemp -d)
# shellcheck disable=SC2016 # the inner shell expands these, not this one
for f in "$@"; do [ -e "$f" ] && echo "$f"; done |
  xargs -P 4 -I{} sh -c 'n=$(basename "$1"); bun test --timeout 20000 "./$1" >"$2/$n.log" 2>&1 && echo "ok   $1 $(grep -E "^ *[0-9]+ pass" "$2/$n.log")" || { echo "FAIL $1"; cat "$2/$n.log"; touch "$2/failed"; }' _ {} "$out"
bun scripts/drop-test-dbs.ts
status=0; [ -e "$out/failed" ] && status=1
rm -rf "$out"; exit $status
