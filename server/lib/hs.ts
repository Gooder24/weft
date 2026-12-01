// The homeserver as the services that log in with a device of their own use it (send later, the relay): one call
// with Matrix's errors, an appservice token acting as someone, raw bytes for media, and the one-time login.
//
//   const call = homeserver('http://127.0.0.1:8008');
//   const me = await tokenLogin(call, { tokenFile, mint, device: 'Weft: odoslať neskôr' });
//   await call('GET', `/_matrix/client/v3/user/${q(me.user)}/account_data/${KEY}`, undefined, me.token);
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** The minter beside this copy (server/homeserver/mint-login-token.ts). */
export const MINT = join(import.meta.dir, '..', 'homeserver', 'mint-login-token.ts');

/** The command that runs a minter: Bun for ours, python3 for the old mint-login-token.py (the way back). */
export const mintCommand = (path: string) => (path.endsWith('.py') ? ['python3', path] : [process.execPath, path]);

type Json = Record<string, unknown>;
const isRecord = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Python's urllib.parse.quote(s, safe=""): also ! ' ( ) * are escaped, so ids and paths come out the same. */
export const q = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export class HttpError extends Error {
  constructor(readonly status: number, readonly body: Json) {
    super(`${status} ${String(body.errcode ?? '')}`);
  }
}

/** A token, or an appservice token acting as one person: every request then carries ?user_id= (the homeserver checks it). */
export type Token = string | { token: string; user: string };

export type Call = (method: string, path: string, body?: unknown, token?: Token, timeoutMs?: number) => Promise<unknown>;

/** A request with a raw body and answer (media), or an HttpError. */
export type Raw = (method: string, path: string, token: Token, opts?: { data?: Uint8Array; type?: string; timeoutMs?: number }) =>
  Promise<{ body: Uint8Array; type: string }>;

function request(base: string, method: string, path: string, token: Token | undefined, body: BodyInit | undefined, type: string, timeoutMs: number) {
  const bearerToken = typeof token === 'string' ? token : token?.token;
  if (token && typeof token !== 'string') path += `${path.includes('?') ? '&' : '?'}user_id=${q(token.user)}`;
  return fetch(base + path, {
    method,
    body,
    headers: { 'Content-Type': type, ...(bearerToken ? { Authorization: `Bearer ${bearerToken}` } : {}) },
    signal: AbortSignal.timeout(timeoutMs),
  });
}

async function refused(res: Response): Promise<never> {
  let data: unknown = {};
  try {
    data = JSON.parse(await res.text());
  } catch {
    data = {};
  }
  throw new HttpError(res.status, isRecord(data) ? data : {});
}

export function homeserver(base: string): Call {
  return async (method, path, body, token, timeoutMs = 60_000) => {
    const res = await request(base, method, path, token, body === undefined ? undefined : JSON.stringify(body), 'application/json', timeoutMs);
    if (!res.ok) return refused(res);
    const text = await res.text();
    return text ? JSON.parse(text) : {};
  };
}

export function homeserverRaw(base: string): Raw {
  return async (method, path, token, opts = {}) => {
    const res = await request(base, method, path, token, opts.data?.slice(), opts.type ?? 'application/json', opts.timeoutMs ?? 60_000);
    if (!res.ok) return refused(res);
    return { body: new Uint8Array(await res.arrayBuffer()), type: res.headers.get('content-type') ?? '' };
  };
}

/** The service's own device: the token kept in `tokenFile` while the homeserver takes it, else a new login with a
 *  one-time token from the minter at `mint` (MINT), kept 0600. */
export async function tokenLogin(call: Call, opts: { tokenFile: string; mint: string; device: string }) {
  if (existsSync(opts.tokenFile)) {
    const token = readFileSync(opts.tokenFile, 'utf8').trim();
    try {
      const who = await call('GET', '/_matrix/client/v3/account/whoami', undefined, token);
      return { token, user: String(isRecord(who) ? who.user_id : '') };
    } catch (e) {
      if (!(e instanceof HttpError) || e.status !== 401) throw e;
    }
  }
  const mint = Bun.spawnSync(mintCommand(opts.mint), { stderr: 'inherit' });
  if (mint.exitCode !== 0) throw new Error(`${opts.mint} exited ${mint.exitCode}`);
  const r = await call('POST', '/_matrix/client/v3/login', {
    type: 'm.login.token', token: mint.stdout.toString().trim(), initial_device_display_name: opts.device,
  });
  const got = isRecord(r) ? r : {};
  writeFileSync(opts.tokenFile, String(got.access_token), { mode: 0o600 });
  return { token: String(got.access_token), user: String(got.user_id) };
}
