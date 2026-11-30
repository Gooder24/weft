import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from '../api/main.ts';
import { bearer, json } from '../lib/http.ts';
import { parse, record, Reports, typingService, UNITS } from './index.ts';

// No appservice registrations: every account of the fake server is a person.
const empty = mkdtempSync(join(tmpdir(), 'weft-typing-'));
process.env.APPSERVICE_DIR = empty;
const PEOPLE: Record<string, string> = { owner: '@owner:weft.test', anna: '@anna:weft.test', boris: '@boris:weft.test' };
const hs = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  routes: {
    '/_matrix/client/v3/account/whoami': (req) => {
      const user = PEOPLE[bearer(req)];
      return user ? json({ user_id: user }) : json({ errcode: 'M_UNKNOWN_TOKEN', error: 'nope' }, 401);
    },
  },
});
const reports = new Reports(300);
const server = serve(typingService({ hs: `http://127.0.0.1:${hs.port}`, owner: PEOPLE.owner!, port: 0, reports, follow: false }));
afterAll(() => {
  server.stop(true);
  hs.stop(true);
  rmSync(empty, { recursive: true, force: true });
});

const line = (user: string, room: string, rest = 'typing=true') => `INF Sent typing event portal_mxid="${room}" user_id="${user}" ${rest}`;
const ask = async (token: string, room = '!r:weft.test') => {
  const res = await fetch(`http://127.0.0.1:${server.port}/_typing/wait?room=${encodeURIComponent(room)}`, { headers: { Authorization: `Bearer ${token}` } });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

test('parse: sent, failed, colour codes, quotes, not about typing', () => {
  expect(parse(line('@anna:weft.test', '!a:weft.test'))).toEqual({ user: '@anna:weft.test', room: '!a:weft.test', typing: true, error: null });
  expect(parse(`\x1b[32mINF\x1b[0m Sent typing event portal_mxid=!a:weft.test user_id=@anna:weft.test typing=false`)?.typing).toBe(false);
  expect(parse('ERR Failed to bridge Matrix typing event error="rate \\"limited\\"" portal_mxid="!a:x" user_id="@b:x"')).toEqual({ user: '@b:x', room: '!a:x', typing: null, error: 'rate "limited"' });
  expect(parse('ERR Failed to bridge Matrix typing event portal_mxid="!a:x" user_id="@b:x"')?.error).toBe('failed');
  expect(parse('INF Sent message portal_mxid="!a:x" user_id="@b:x"')).toBeNull();
  expect(parse('INF Sent typing event portal_mxid="a:x" user_id="@b:x"')).toBeNull();
});

test('record: journald JSON, a message kept as bytes, the unit names the network', () => {
  const r = new Reports(10);
  const msg = line('@anna:weft.test', '!j:weft.test');
  record(JSON.stringify({ MESSAGE: [...new TextEncoder().encode(`\x1b[1m${msg}`)], _SYSTEMD_USER_UNIT: 'matrix-spike-whatsapp-guests.service' }), r);
  expect(r.last.get('@anna:weft.test\n!j:weft.test')?.net).toBe('whatsapp');
  record('not json', r);
  record(JSON.stringify({ MESSAGE: 7 }), r);
  expect(r.last.size).toBe(1);
  expect(UNITS['matrix-spike-instagram-guests']).toBe('instagram');
});

test('a person hears about their own typing only, as it arrives', async () => {
  setTimeout(() => reports.add('@anna:weft.test', '!r:weft.test', true, null, 'whatsapp'), 50);
  expect(await ask('anna')).toEqual({ status: 200, body: { state: 'shown', net: 'whatsapp' } });
  expect(await ask('owner')).toEqual({ status: 200, body: { state: 'unknown' } });
  expect(await ask('boris')).toEqual({ status: 200, body: { state: 'unknown' } });
  expect((await ask('nope')).status).toBe(401);
  expect((await ask('anna', 'r:weft.test')).status).toBe(400);
  expect((await fetch(`http://127.0.0.1:${server.port}/other`)).status).toBe(404);
});

test('a failure counts only after the question, a success up to 2 s before it', async () => {
  reports.add('@owner:weft.test', '!f:weft.test', null, 'refused', 'messenger', performance.now() - 100);
  expect((await ask('owner', '!f:weft.test')).body).toEqual({ state: 'unknown' });
  setTimeout(() => reports.add('@owner:weft.test', '!f:weft.test', null, 'x'.repeat(400), 'messenger'), 30);
  const failed = (await ask('owner', '!f:weft.test')).body;
  expect([failed.state, failed.net, String(failed.error).length]).toEqual(['failed', 'messenger', 300]);
  reports.add('@owner:weft.test', '!s:weft.test', true, null, 'instagram', performance.now() - 1_000);
  expect((await ask('owner', '!s:weft.test')).body).toEqual({ state: 'shown', net: 'instagram' });
});
