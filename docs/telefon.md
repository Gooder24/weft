# Weft na iPhone

1. V telefóne zapni Tailscale (v jeho nastaveniach aj „VPN On Demand“, aby sa zapínal sám).
2. V Safari otvor `https://<meno asusu v Tailscale>:8453/`, napríklad `https://asus.example.ts.net:8453/`.
3. Zdieľať → Pridať na plochu → Pridať. Otvor ikonu: Weft sa prihlási sám.

## How it stands on asus

- `tailscale serve` answers on port 8453 with a certificate iOS trusts; only the tailnet reaches it (never Funnel).
  `/` goes to Caddy's site `http://127.0.0.1:8081` (the app, Matrix and every bridge, as on 8443, compressed),
  `/_phone` straight to weft-api's `phonelogin` (127.0.0.1:29342) under a secret path (`PHONE_LOGIN_SECRET` in
  `weft.env`), so nothing else on asus can ask there:

      sudo tailscale serve --bg --https=8453 http://127.0.0.1:8081
      sudo tailscale serve --bg --https=8453 --set-path=/_phone http://127.0.0.1:29342/$PHONE_LOGIN_SECRET

- Who is signed in without a password: the devices whose Tailscale addresses (IPv4 and IPv6) are in `PHONE_LOGIN_IPS`
  in `~/.config/weft/weft.env`. `tailscale serve` writes the caller's address itself. Everyone else gets the usual form.
  A lost phone: remove it in Tailscale's admin console and from that line, restart `matrix-spike-weft-api`, and end its
  session („Weft v telefóne“).
- iOS keeps the storage of an app on the home screen apart from Safari's, so it signs in on its own.
- Checks: `bun test server/phonelogin`, `features/iphone-na-ploche`, and a real iOS in `tests/iphone/run.ts`
  (`.github/workflows/iphone.yml`, GitHub's Mac with an iPhone SE simulator).
