#!/usr/bin/env bash
#
# check-markers.sh — fail on slop markers in ADDED lines only (ratchet by construction).
#
# Usage:
#   bash check-markers.sh --staged          # pre-commit: lines added in the index
#   bash check-markers.sh --base <ref>      # CI: lines added since merge-base with <ref>;
#                                           # also fails if the suppression count rises
#
# Flags (any language):
#   - TODO/FIXME/XXX/HACK without a ticket: TODO(#123) or TODO(ABC-123) pass
#   - debug leftovers: dbg!(  console.log(  debugger;  breakpoint()  pdb.set_trace
#   - focused/skipped tests: .only(  fit(  fdescribe(  #[ignore] without reason,
#     bare @pytest.mark.skip / pytest.skip(), t.Skip() / t.SkipNow()
#   - suppressions without a reason: #[allow(..)]/#![allow(..)]/#[expect(..)] without reason =
#     (attributes wrapped over several lines are read as one),
#     eslint-disable without " -- why", @ts-ignore (use @ts-expect-error -- why),
#     "# noqa" / "# type: ignore" without a code, //nolint without "// why"
# Exit 1 with path:line: rule — text for each hit.
# SUPPRESSIONS_MAX: a ceiling for the whole tree, checked instead of the rise since <ref>.
# MARKERS_EXCLUDE: extended regex of paths to skip (default: this script itself).

set -euo pipefail

# Fixed diff format whatever the user's git config (external diff, noprefix, renames).
diff_base=(git diff -U0 --no-color --no-ext-diff --no-textconv --no-renames
  --src-prefix=a/ --dst-prefix=b/ --diff-filter=AM)

case "${1:-}" in
  --staged) diff_cmd=("${diff_base[@]}" --cached) ;;
  --base)
    [ -n "${2:-}" ] || { echo "usage: $0 --staged | --base <ref>" >&2; exit 2; }
    mb=$(git merge-base "$2" HEAD)
    diff_cmd=("${diff_base[@]}" "$mb" HEAD) ;;
  *) echo "usage: $0 --staged | --base <ref>" >&2; exit 2 ;;
esac

suppr='biome-ignore|oxlint-disable|#!?\[(allow|expect)\(|eslint-disable|@ts-ignore|@ts-expect-error|# *noqa|# *type: *ignore|//nolint'

exclude="${MARKERS_EXCLUDE:-(^|/)check-markers\.sh$}"

if [ -n "${SUPPRESSIONS_MAX:-}" ]; then
  count=$(git grep -hIE "$suppr" -- src test plugin/hooks | wc -l)
  if [ "$count" -gt "$SUPPRESSIONS_MAX" ]; then
    echo "$count suppressions, the ceiling is $SUPPRESSIONS_MAX" >&2
    exit 1
  fi
fi

"${diff_cmd[@]}" | SUPPR="$suppr" MODE="$1" EXCL="$exclude" awk '
  BEGIN { suppr = ENVIRON["SUPPR"]; mode = ENVIRON["MODE"]; ceiling = ENVIRON["SUPPRESSIONS_MAX"]; excl = ENVIRON["EXCL"] }
  /^diff --git / { hdr = 1; next }
  hdr && /^\+\+\+ / { file = substr($0, 7); next }
  hdr { if ($0 !~ /^@@/) next }
  function flush() {
    if (pend != "" && pend !~ /reason *=/) { printf "%s:%d: suppression without reason — %s\n", pfile, pline, pend; bad = 1 }
    pend = ""
  }
  !/^\+/ { flush() }
  /^@@/ {
    hdr = 0; split($3, a, ","); line = substr(a[1], 2) + 0; next
  }
  /^-/ && file ~ excl { next }
  /^\+/ && file ~ excl { line++; next }
  /^-/ { if ($0 ~ suppr) removed++; next }
  /^\+/ && pend != "" {
    t = substr($0, 2); sub(/^[ \t]+/, "", t); pend = pend " " t
    if (t ~ /\)\]/) flush()
    line++; next
  }
  /^\+/ {
    t = substr($0, 2); hit = ""
    if (t ~ suppr) added++
    if (t ~ /#!?\[(allow|expect)\(/ && t !~ /\)\]/) { pend = t; pline = line; pfile = file; line++; next }
    if (t ~ /(^|[^A-Za-z])(TODO|FIXME|XXX|HACK)([^A-Za-z]|$)/ &&
        t !~ /(TODO|FIXME|XXX|HACK)\((#[0-9]+|[A-Z][A-Z0-9]+-[0-9]+)\)/) hit = "marker without ticket"
    else if (t ~ /dbg!\(|console\.log\(|(^|[^A-Za-z_])debugger;|breakpoint\(\)|pdb\.set_trace/) hit = "debug leftover"
    else if (t ~ /(^|[^A-Za-z_.])(it|describe|test|context)\.only\(|(^|[^A-Za-z_.])(fit|fdescribe)\(/) hit = "focused test"
    else if (t ~ /#\[ignore\]/) hit = "ignored test without reason"
    else if (t ~ /pytest\.mark\.skip(\(\))? *$|pytest\.skip\(\)/) hit = "skipped test without reason"
    else if (t ~ /t\.Skip(Now)?\(\)/) hit = "skipped test without reason"
    else if (t ~ /#!?\[(allow|expect)\(/ && t !~ /reason *=/) hit = "suppression without reason"
    else if (t ~ /eslint-disable/ && t !~ / -- [^ ]/) hit = "suppression without reason"
    else if (t ~ /@ts-ignore/) hit = "use @ts-expect-error -- reason"
    else if (t ~ /@ts-expect-error/ && t !~ /@ts-expect-error *(--)? *[^ ]/) hit = "suppression without reason"
    else if (t ~ /# *noqa *$|# *noqa[^:]/) hit = "noqa without code"
    else if (t ~ /# *type: *ignore *$|# *type: *ignore[^\[]/) hit = "type: ignore without code"
    else if (t ~ /\/\/nolint/ && t !~ /\/\/nolint[^ ]* *\/\/ *[^ ]/) hit = "nolint without reason"
    if (hit != "") { printf "%s:%d: %s — %s\n", file, line, hit, t; bad = 1 }
    line++; next
  }
  END {
    flush()
    if (mode == "--base" && ceiling == "" && added - removed > 0) {
      printf "suppression count rose by %d (added %d, removed %d)\n", added - removed, added, removed
      bad = 1
    }
    exit bad
  }'
