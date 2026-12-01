#!/usr/bin/env bash
# Real data on asus: tests/bench/run.sh [bench.ts options], e.g. --window chromium:/usr/bin/chromium --label app --cpu 1,4
# Opens a tunnel to asus's Weft, mints a login, runs tests/bench/bench.ts inside tools/browser-slot (so an OOM kill
# there cannot take the tunnel or the logout with it) into tests/bench/out/bench.csv, and logs out what it left.
set -u
cd "$(dirname "$0")/../.."
PORT=18094
if ss -H -ltn "sport = :$PORT" | grep -q .; then echo "FAIL: port $PORT is taken"; exit 1; fi
ssh -o ExitOnForwardFailure=yes -N -L 127.0.0.1:$PORT:127.0.0.1:8080 asus & TUNNEL=$!
trap 'kill $TUNNEL 2>/dev/null; ssh asus "bun run -" < tests/bench/cleanup-devices.ts' EXIT
for _ in $(seq 20); do curl -s -o /dev/null "http://127.0.0.1:$PORT/" && break; sleep 0.5; done
LOGIN_TOKEN=$(ssh asus 'bun ~/matrix-spike/api/server/homeserver/mint-login-token.ts' | tail -1) BROWSER_SLOT_MEM=${BROWSER_SLOT_MEM:-2000M} \
  timeout 1800 tools/browser-slot bun tests/bench/bench.ts --server "http://127.0.0.1:$PORT" --csv tests/bench/out/bench.csv "$@"
