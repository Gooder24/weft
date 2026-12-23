#!/usr/bin/env bash
# Puts weft.dvoriste.xyz/prehlad/ live (Caddy on asus passes it to hp; the name's `/` is server/landing): builds the page from siete.ts, copies it with server.ts to hp (unit weft-prehlad,
# 127.0.0.1 and Tailscale :8100) and installs the collector on asus (weft-prehlad-zber.timer, every 10 minutes),
# which also fills in the single page (prehlad.html) and copies it to x270's „~/osobné/Weft prehľad/Prehľad sietí.html“.
# Run on asus from the repo root: tools/prehlad/deploy.sh. Way back: `systemctl --user disable --now weft-prehlad`
# on hp and `systemctl --user disable --now weft-prehlad-zber.timer` on asus (the copy on x270 then only ages; delete
# its folder there by hand).
set -euo pipefail
cd "$(dirname "$0")"
bun build.ts
HP_IP=$(ssh hp 'tailscale ip -4 | head -1')

ssh hp 'mkdir -p ~/weft-prehlad/data ~/.config/systemd/user'
rsync -a --delete dist/ hp:weft-prehlad/dist/
rsync -a server.ts hp:weft-prehlad/server.ts
ssh hp "cat > ~/.config/systemd/user/weft-prehlad.service" <<EOF
[Unit]
Description=weft.dvoriste.xyz: prehľad sietí Weftu (zdroj tools/prehlad v repe weft, dáta posiela asus)
After=network-online.target

[Service]
WorkingDirectory=%h/weft-prehlad
Environment=PORT=8100
Environment=HOSTS=127.0.0.1,$HP_IP
ExecStart=%h/.local/bin/node server.ts
Restart=always
RestartSec=5
MemoryMax=80M

[Install]
WantedBy=default.target
EOF
ssh hp 'systemctl --user daemon-reload && systemctl --user enable weft-prehlad >/dev/null 2>&1; systemctl --user restart weft-prehlad'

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
