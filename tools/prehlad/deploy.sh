#!/usr/bin/env bash
# Puts weft.dvoriste.xyz/prehlad/ live (Caddy on asus passes it to hp; the name's `/` is server/landing): builds the page from siete.ts, copies it with the server (server.rs) to hp (unit weft-prehlad,
# 127.0.0.1 and Tailscale :8100) and installs the collector on asus (weft-prehlad-zber.timer, every 10 minutes),
# which also fills in the single page (prehlad.html) and copies it to x270's „~/osobné/Weft prehľad/Prehľad sietí.html“.
# Run on asus from the repo root: tools/prehlad/deploy.sh. Way back: `systemctl --user disable --now weft-prehlad`
# on hp and `systemctl --user disable --now weft-prehlad-zber.timer` on asus (the copy on x270 then only ages; delete
# its folder there by hand).
set -euo pipefail
cd "$(dirname "$0")"
bun build.ts
BIN=$(mktemp)
trap 'rm -f "$BIN"' EXIT
rustc --edition 2021 -O -C target-cpu=x86-64 -C strip=symbols -C lto=yes -C codegen-units=1 -C panic=abort server.rs -o "$BIN"
HP_IP=$(ssh hp 'tailscale ip -4 | head -1')

ssh hp 'set -eu; mkdir -p ~/weft-prehlad/data ~/.config/systemd/user'
rsync -a --delete dist/ hp:weft-prehlad/dist.new/
rsync -a server.rs hp:weft-prehlad/
rsync -a "$BIN" hp:weft-prehlad/weft-prehlad-server.new
ssh hp "HP_IP='$HP_IP' bash -s" <<'REMOTE'
set -euE
UNIT="$HOME/.config/systemd/user/weft-prehlad.service"
UNIT_BAK="$HOME/.config/systemd/user/weft-prehlad.service.bak"
DIR="$HOME/weft-prehlad"
HAD_BIN=0
if [ -f "$DIR/weft-prehlad-server" ]; then
  cp -a "$DIR/weft-prehlad-server" "$DIR/weft-prehlad-server.prev.tmp"
  mv -f "$DIR/weft-prehlad-server.prev.tmp" "$DIR/weft-prehlad-server.prev"
  HAD_BIN=1
fi
HAD_DIST=0
if [ -d "$DIR/dist" ]; then
  rm -rf "$DIR/dist.prev"
  cp -a "$DIR/dist" "$DIR/dist.prev"
  HAD_DIST=1
fi
HAD_UNIT=0
if [ -f "$UNIT" ]; then
  cp -a "$UNIT" "$UNIT_BAK"
  HAD_UNIT=1
fi
TMP=$(mktemp)
cleanup() { rm -f "$TMP"; }
trap cleanup EXIT

rollback() {
  trap - ERR
  echo "weft-prehlad: nasadenie alebo overenie zlyhalo, vraciam predošlú verziu" >&2
  if [ "$HAD_BIN" = 1 ]; then
    if [ -f "$DIR/weft-prehlad-server.prev" ]; then
      cp -a "$DIR/weft-prehlad-server.prev" "$DIR/weft-prehlad-server.restore"
      mv -f "$DIR/weft-prehlad-server.restore" "$DIR/weft-prehlad-server"
    fi
  else
    rm -f "$DIR/weft-prehlad-server"
  fi
  if [ "$HAD_DIST" = 1 ] && [ -d "$DIR/dist.prev" ]; then
    rm -rf "$DIR/dist.failed"
    [ -d "$DIR/dist" ] && mv "$DIR/dist" "$DIR/dist.failed"
    mv "$DIR/dist.prev" "$DIR/dist"
    rm -rf "$DIR/dist.failed"
  fi
  if [ "$HAD_UNIT" = 1 ] && [ -f "$UNIT_BAK" ]; then
    cp -a "$UNIT_BAK" "$UNIT"
  fi
  systemctl --user daemon-reload || true
  systemctl --user restart weft-prehlad || true
  systemctl --user is-active --quiet weft-prehlad || echo "weft-prehlad: varovanie, obnovená služba nebeží" >&2
  exit 1
}
trap rollback ERR

chmod 755 "$DIR/weft-prehlad-server.new"
mv -f "$DIR/weft-prehlad-server.new" "$DIR/weft-prehlad-server"
if [ -d "$DIR/dist" ]; then
  rm -rf "$DIR/dist.old"
  mv "$DIR/dist" "$DIR/dist.old"
fi
mv "$DIR/dist.new" "$DIR/dist"
rm -rf "$DIR/dist.old"
cat > "$UNIT" <<EOF
[Unit]
Description=weft.dvoriste.xyz: prehľad sietí Weftu (zdroj tools/prehlad v repe weft, dáta posiela asus)
After=network-online.target

[Service]
WorkingDirectory=%h/weft-prehlad
Environment=PORT=8100
Environment=HOSTS=127.0.0.1,$HP_IP
ExecStart=%h/weft-prehlad/weft-prehlad-server
Restart=always
RestartSec=5
MemoryMax=32M

[Install]
WantedBy=default.target
EOF

systemctl --user daemon-reload
systemctl --user enable weft-prehlad >/dev/null 2>&1 || true
systemctl --user restart weft-prehlad

check_http() {
  local url="$1" kind="$2" code
  code=$(curl -sS --max-time 5 -o "$TMP" -w '%{http_code}' "$url" || echo 000)
  [ "$code" = "200" ] || return 1
  if [ "$kind" = "html" ]; then
    grep -qi '</html>' "$TMP"
  else
    "$HOME/.local/bin/node" -e 'JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8"))' "$TMP"
  fi
}

ok=0
for i in 1 2 3 4 5 6 7 8 9 10; do
  if systemctl --user is-active --quiet weft-prehlad \
    && check_http "http://127.0.0.1:8100/" html \
    && check_http "http://$HP_IP:8100/" html \
    && check_http "http://127.0.0.1:8100/stav.json" json; then
    ok=1; break
  fi
  sleep 0.5
done
[ "$ok" = 1 ] || rollback
trap - ERR
REMOTE

DEST=~/.local/share/weft-prehlad
mkdir -p "$DEST" ~/.config/systemd/user
mkdir -p "$DEST/znacky"
cp zber.ts siete.ts platformy.ts metody.ts metody-data.json typy.ts weby.ts tos.ts bany.ts bany-data.json "$DEST/"
cp znacky/o-sebe.json "$DEST/znacky/"
bun build.ts --jeden "$DEST/prehlad.html"
cat > ~/.config/systemd/user/weft-prehlad-zber.service <<EOF
[Unit]
Description=Zber stavu pre weft.dvoriste.xyz (mosty, účty, Beeper, trh) a kópia na hp a x270

[Service]
Type=oneshot
ExecStart=$HOME/.bun/bin/bun $DEST/zber.ts
TimeoutStartSec=180
MemoryMax=200M
EOF
cat > ~/.config/systemd/user/weft-prehlad-zber.timer <<EOF
[Unit]
Description=Zber stavu pre weft.dvoriste.xyz každých 10 minút

[Timer]
OnBootSec=2min
OnUnitActiveSec=10min

[Install]
WantedBy=timers.target
EOF
systemctl --user daemon-reload
systemctl --user enable --now weft-prehlad-zber.timer
systemctl --user start weft-prehlad-zber.service
echo "hotovo: http://$HP_IP:8100/ a https://weft.dvoriste.xyz/prehlad/"
