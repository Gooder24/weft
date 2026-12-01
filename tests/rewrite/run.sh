#!/usr/bin/env bash
# Usage: tests/rewrite/run.sh [behave|noop-mutations]   Real data on asus: both checks by default.
# Builds the client (tools/build-app.ts --flat) and appends the window.__dbg hook the checks read, opens a tunnel to
# asus's Weft, and runs each check with a login of its own inside tools/browser-slot (so an OOM kill there cannot take
# the tunnel or the logout with it). Exits non-zero if any check fails. The trap logs out the test devices left on asus.
set -u
cd "$(dirname "$0")/../.."
PORT=18095
CHECKS=${*:-behave noop-mutations}
for c in $CHECKS; do
  case $c in behave | noop-mutations) ;; *) echo "usage: tests/rewrite/run.sh [behave|noop-mutations]" >&2; exit 2 ;; esac
done
if ss -H -ltn "sport = :$PORT" | grep -q .; then echo "FAIL: port $PORT is taken"; exit 1; fi
WORK=$(mktemp -d)
STAGE=$WORK/app
TUNNEL=
trap '[ -n "$TUNNEL" ] && kill "$TUNNEL" 2>/dev/null; rm -rf "$WORK"; ssh asus "bun run -" < tests/bench/cleanup-devices.ts' EXIT

bun tools/build-app.ts --flat "$STAGE" >/dev/null || { echo "FAIL: the client does not build"; exit 1; }
echo "window.__dbg = { render, select, togglePanel, sideLast: () => sideLast, sideRange, sideItems, S, hover: (v) => { hoverMsg = v; } };" >> "$STAGE/app.js"

ssh -o ExitOnForwardFailure=yes -N -L 127.0.0.1:$PORT:127.0.0.1:8080 asus & TUNNEL=$!
for _ in $(seq 20); do curl -s -o /dev/null "http://127.0.0.1:$PORT/" && break; sleep 0.5; done
kill -0 "$TUNNEL" 2>/dev/null || { echo "FAIL: no tunnel to asus"; exit 1; }

fail=0
for check in $CHECKS; do
  echo "== $check"
  LOGIN_TOKEN=$(ssh asus 'bun ~/matrix-spike/api/server/homeserver/mint-login-token.ts' | tail -1) \
    BASE=http://127.0.0.1:$PORT STAGE=$STAGE BROWSER_SLOT_MEM=${BROWSER_SLOT_MEM:-2000M} \
    timeout 900 tools/browser-slot bun tests/rewrite/$check.ts || fail=1
done
exit $fail
