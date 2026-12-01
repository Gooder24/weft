// Prints a one-time m.login.token for karchi (valid 120 s): the services' own devices log in with it once (hs.ts
// tokenLogin, `weft`), and tests against real data from any machine:
//   ssh asus 'bun ~/matrix-spike/api/server/homeserver/mint-login-token.ts'
// It keeps a long-lived access token in ~/matrix-spike/homeserver/karchi.access_token, so the rate-limited login
// endpoint is hit once; the password is in karchi.password beside it. Log out every test login made with the token.
// The Python one it replaced stays there as mint-login-token.py (a .py `mint` path still runs it).
import { existsSync, openSync, readFileSync, closeSync, writeSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const S = join(homedir(), 'matrix-spike', 'homeserver');
const BASE = 'http://127.0.0.1:8008';
const PW = readFileSync(join(S, 'karchi.password'), 'utf8').trim();
const TOKFILE = join(S, 'karchi.access_token');
const user = { type: 'm.id.user', user: 'karchi' };

type Answer = { access_token?: string; login_token?: string; session?: string; errcode?: string; retry_after_ms?: number };
async function call(method: string, path: string, body: unknown, token?: string): Promise<[number, Answer]> {
  const res = await fetch(BASE + path, {
    method, body: body === null ? undefined : JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  return [res.status, await res.json() as Answer];
}

let tok: string | undefined;
if (existsSync(TOKFILE)) {
  const t = readFileSync(TOKFILE, 'utf8').trim();
  const [st] = await call('GET', '/_matrix/client/v3/account/whoami', null, t);
  if (st === 200) tok = t;
}
if (!tok) {
  for (let i = 0; i < 8 && !tok; i++) {
    const [st, r] = await call('POST', '/_matrix/client/v3/login', { type: 'm.login.password', identifier: user, password: PW, initial_device_display_name: 'token-mint (dell)' });
    if (st === 200) { tok = r.access_token; break; }
    console.error('login:', st, r.errcode, 'retry_after_ms:', r.retry_after_ms);
    await Bun.sleep(Math.min((r.retry_after_ms || 5000) / 1000 + 1, 300) * 1000);
  }
  if (!tok) { console.error('login failed'); process.exit(1); }
  const fd = openSync(TOKFILE, 'w', 0o600); writeSync(fd, tok); closeSync(fd);
}
let [st, r] = await call('POST', '/_matrix/client/v1/login/get_token', {}, tok);
if (st === 401 && r.session) {
  [st, r] = await call('POST', '/_matrix/client/v1/login/get_token', { auth: { type: 'm.login.password', identifier: user, password: PW, session: r.session } }, tok);
}
if (st !== 200 || !r.login_token) { console.error(`get_token: ${st} ${r.errcode ?? ''}`); process.exit(1); }
console.log(r.login_token);
