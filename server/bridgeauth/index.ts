// Caddy's forward_auth for the bridges whose provisioning API takes only a shared secret (legacy mautrix-discord):
// this service says who the Matrix token belongs to, then Caddy swaps in the secret and that account's user_id.
//
//   GET /_bridges/auth          the owner only (Karchi's bridges)        200 {} with X-Weft-User: <user id>
//   GET /_bridges/auth-guest    any other account of this server         (the guests' bridges, Caddy's site for them)
//                               anyone else                              401 {"errcode": "M_UNKNOWN_TOKEN", ...}
//
// The token comes as Authorization: Bearer, or for a browser websocket, which cannot set headers, as a subprotocol
// "mxtoken.<token>". It replaces setup.py (asus ~/matrix-spike/setup/, kept for the way back), whose Telegram key
// form had no caller left: Weft never asked for it and Caddy no longer routed it.
import type { Service } from '../api/service.ts';
import { env, envInt } from '../lib/config.ts';
import { pyStrip } from '../lib/py.ts';

type Whoami = (token: string) => Promise<string | null>;

const reply = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

/** The token of a forward_auth request: a websocket's "mxtoken." subprotocol wins over the Authorization header. */
export function tokenOf(req: Request) {
  const header = req.headers.get('authorization') ?? '';
  let token = pyStrip(header.startsWith('Bearer ') ? header.slice(7) : header);
  for (const part of (req.headers.get('sec-websocket-protocol') ?? '').split(',')) {
    const p = pyStrip(part);
    if (p.startsWith('mxtoken.')) token = p.slice('mxtoken.'.length);
  }
  return token;
}

export function bridgeAuth(opts: { owner: string; port: number; whoami: Whoami }): Service {
  const server = opts.owner.slice(opts.owner.indexOf(':') + 1);
  return {
    name: 'bridgeauth',
    port: opts.port,
    async fetch(req) {
      const path = new URL(req.url).pathname;
      if (req.method !== 'GET' || (path !== '/_bridges/auth' && path !== '/_bridges/auth-guest')) {
        return reply(404, { errcode: 'M_NOT_FOUND' });
      }
      const token = tokenOf(req);
      const who = token ? await opts.whoami(token) : null;
      const allowed = path === '/_bridges/auth-guest' ? who !== opts.owner && !!who?.endsWith(':' + server) : who === opts.owner;
      if (who && allowed) return reply(200, {}, { 'X-Weft-User': who });
      return reply(401, { errcode: 'M_UNKNOWN_TOKEN', error: 'Not an account of this server' });
    },
  };
}

/** Who the homeserver says the token is, or null for any refusal or failure (never cached: a logout counts at once). */
export const whoamiAt = (hs: string): Whoami => async (token) => {
  try {
    const res = await fetch(`${hs}/_matrix/client/v3/account/whoami`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) return null;
    const data: unknown = await res.json();
    const user = typeof data === 'object' && data !== null ? (data as { user_id?: unknown }).user_id : undefined;
    return typeof user === 'string' ? user : null;
  } catch {
    return null;
  }
};

export default function bridgeauth(): Service {
  return bridgeAuth({
    owner: env('ADMIN_MXID'), // the owner's Matrix ID, ~/.config/weft/weft.env
    port: envInt('BRIDGEAUTH_PORT', 29399),
    whoami: whoamiAt(env('BRIDGEAUTH_HS', 'http://127.0.0.1:8008')),
  });
}
