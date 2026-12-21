#!/usr/bin/env bash
# Runs every check. Serve the site first (see README), or set SITE_URL.
# Browser tests need google-chrome; set ACTIONLINT if actionlint is not on the PATH.
set -u
cd "$(dirname "$0")/.."
fail=0
step() { echo "== $1"; shift; "$@" || fail=1; }
step "sync-blocks" python3 tools/sync-blocks.py --check
step "sync-code" python3 tools/sync-code.py --check
step "templates" node tests/templates.mjs
for t in smoke drag remove edge toast; do
  step "browser: $t" timeout 120 node "tests/browser/$t.mjs"
done
[ "$fail" = 0 ] && echo "ALL CHECKS PASS" || { echo "SOME CHECKS FAILED"; exit 1; }
