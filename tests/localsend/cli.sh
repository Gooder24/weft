#!/usr/bin/env bash
# The board against the official LocalSend CLI (github.com/localsend/localsend releases), pinned by version and hash.
# Everything runs in a new user and network namespace with dummy interfaces only: no port opens on this machine's
# networks. Usage: tests/localsend/cli.sh runs the Tauri shell's board (desktop/board, `cargo test` built here first);
# BOARD=js runs the Electron shell's desktop/localsend.js instead, and NODE=<electron> on Electron's own TLS (BoringSSL).
set -eu
VERSION=1.19.0
SHA256=9076909a259288ae6458a04a4e032f4b6b0c9073cb446a106448aa393fe5f5a2
HERE=$(cd "$(dirname "$0")" && pwd)
D=$(mktemp -d)
trap 'rm -rf "$D"' EXIT
curl -sSL -m 120 -o "$D/cli.tgz" "https://github.com/localsend/localsend/releases/download/v$VERSION/LocalSend-CLI-$VERSION-linux-x86-64.tar.gz"
echo "$SHA256  $D/cli.tgz" | sha256sum -c --quiet
mkdir "$D/x" && tar -xzf "$D/cli.tgz" -C "$D/x" localsend-cli
if [ "${BOARD:-rust}" = js ]; then
  RUN='ELECTRON_RUN_AS_NODE=1 "${NODE:-node}" "$0"'
  ARG="$HERE/cli.cjs"
else
  ARG=$(cd "$HERE/../../desktop" && cargo test -p weft-board --test cli --no-run --message-format=json 2>/dev/null |
    jq -r 'select(.reason == "compiler-artifact" and .target.name == "cli" and .executable != null) | .executable' | tail -1)
  [ -x "$ARG" ] || { echo "the board's test did not build"; exit 1; }
  RUN='LOCALSEND_CLI_DIR="$D" "$0" --exact localsend_cli_both_ways --nocapture --test-threads 1'
fi
D="$D" RUN="$RUN" timeout 170 unshare -rn sh -c '
  ip link set lo up && ip link add d0 type dummy && ip addr add 10.77.0.1/24 dev d0 &&
  ip link set d0 multicast on && ip link set d0 up && ip route add 224.0.0.0/4 dev d0 &&
  ip link add d1 type dummy && ip addr add 100.110.0.1/24 dev d1 && ip link set d1 multicast on && ip link set d1 up &&
  ip link add d2 type dummy && ip addr add 100.101.0.1/32 dev d2 && ip link set d2 multicast on && ip link set d2 up &&
  eval "$RUN"' "$ARG"
