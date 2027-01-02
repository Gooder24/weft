// Signs Karchi's own phone in to Weft without a password (Karchi, 2027-01-02: „uzamknúť iba na to“, the VPN).
//
//   GET  /_phone/login   204 when this device may ask, else 403
//   POST /_phone/login   {"login_token": "…"}, one-time, valid 120 s; only from Weft's own page
//
// Who asks is the Tailscale address `tailscale serve` writes into X-Forwarded-For (it replaces whatever the caller
// sent), and a Tailscale address is proved by the device's key. Only the addresses in PHONE_LOGIN_IPS (weft.env) get a
// token. Anything else on asus could write that header too (the CI jobs reach 127.0.0.1), so the service listens under a
// secret path only `tailscale serve` is told: /_phone there is /<PHONE_LOGIN_SECRET> here (docs/telefon.md).
import type { Service } from '../api/service.ts';
import { logger } from '../api/service.ts';
import { mintLoginToken } from '../homeserver/mint-login-token.ts';
import { env, envInt } from '../lib/config.ts';
import { fail, json } from '../lib/http.ts';
import { Limit } from '../lib/users.ts';

export function phoneLogin(opts: { ips: string[]; secret: string; port: number; mint: () => Promise<string> }): Service {
  if (opts.secret.length < 32) throw new Error('PHONE_LOGIN_SECRET is too short');
  const allowed = new Set(opts.ips);
  const limit = new Limit(5, 600);
  const log = logger('phonelogin');
  return {
    name: 'phonelogin',
    port: opts.port,
    async fetch(req) {
      if (new URL(req.url).pathname !== `/${opts.secret}/login`) return fail(404, 'not found');
      const from = req.headers.get('x-forwarded-for') ?? '';
      if (!allowed.has(from)) return fail(403, 'not this device');
      if (req.method === 'GET') return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
      if (req.method !== 'POST') return fail(405, 'POST only');
      // another page open on the phone may not ask in its name
      const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host');
      if (!host || req.headers.get('origin') !== `https://${host}`) return fail(403, 'not from Weft');
      if (!limit.take(from)) return fail(429, 'too many');
      const token = await opts.mint();
      log.info('a login token for', from);
      return json({ login_token: token });
    },
  };
}

export default function phonelogin(): Service {
  return phoneLogin({ ips: env('PHONE_LOGIN_IPS').split(/[\s,]+/).filter(Boolean), secret: env('PHONE_LOGIN_SECRET'), port: envInt('PHONE_LOGIN_PORT', 29342), mint: mintLoginToken });
}
