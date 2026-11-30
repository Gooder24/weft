// The relay against a real, throwaway Tuwunel and a real Chromium: Karchi asks in one chat, Anna answers, and the
// picture of it lands as a draft for the friend's chat (and, with send, on the send-later list). Nothing reaches a
// real account.
//   TUWUNEL=~/matrix-spike/bin/tuwunel bun server/relay/tuwunel-check.ts
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decode } from './png.ts';
import { relayService } from './index.ts';

const TUWUNEL = (process.env.TUWUNEL ?? 'tuwunel').replace(/^~/, process.env.HOME ?? '');
const base = mkdtempSync(join(tmpdir(), 'weft-relay-check-'));
const free = () => {
  const s = Bun.serve({ port: 0, fetch: () => new Response() });
  const p = s.port;
  s.stop(true);
  return p;
};
const port = free();
const hs = `http://127.0.0.1:${port}`;
const reg = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('hex');
let failed = 0;
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`);
  if (!ok) failed++;
};
const until = async <T>(what: string, get: () => Promise<T | null | undefined | false>, ms = 60_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await get().catch(() => null);
    if (v) return v;
    await Bun.sleep(250);
  }
  throw new Error(`timed out: ${what}`);
};
writeFileSync(join(base, 'tuwunel.toml'), ['[global]', 'server_name = "weft.test"', `database_path = "${join(base, 'db')}"`, 'address = ["127.0.0.1"]',
  `port = ${port}`, 'allow_registration = true', `registration_token = "${reg}"`, 'allow_federation = false', 'log = "warn"', ''].join('\n'));
const tuwunel = Bun.spawn([TUWUNEL, '-c', join(base, 'tuwunel.toml')], { stdout: 'ignore', stderr: 'ignore' });
const service = { stop: () => {} };
try {
  await until('homeserver', async () => (await fetch(`${hs}/_matrix/client/versions`)).ok);
  const register = async (username: string) => {
    const post = (body: unknown) => fetch(`${hs}/_matrix/client/v3/register`, { method: 'POST', body: JSON.stringify(body) }).then((r) => r.json()) as Promise<Record<string, string>>;
    const first = await post({ username, password: 'pw-test-only' });
    return (await post({ username, password: 'pw-test-only', auth: { type: 'm.login.registration_token', token: reg, session: first.session } })).access_token!;
  };
  const call = async (token: string, method: string, path: string, body?: unknown) => {
    const res = await fetch(`${hs}/_matrix/client/v3${path}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return (await res.json()) as Record<string, unknown>;
  };
  const me = await register('karchi');
  const anna = await register('anna');
  await call(anna, 'PUT', '/profile/@anna:weft.test/displayname', { displayname: 'Anna Nováková' });
  const room = String((await call(me, 'POST', '/createRoom', { preset: 'private_chat', invite: ['@anna:weft.test'], is_direct: true })).room_id);
  await call(anna, 'POST', `/join/${encodeURIComponent(room)}`, {});
  const friend = String((await call(me, 'POST', '/createRoom', { preset: 'private_chat' })).room_id);
  let txn = 0;
  const say = (token: string, body: string) => call(token, 'PUT', `/rooms/${encodeURIComponent(room)}/send/m.room.message/t${txn++}`, { msgtype: 'm.text', body });
  const data = (type: string) => call(me, 'GET', `/user/${encodeURIComponent('@karchi:weft.test')}/account_data/${type}`);

  await say(me, 'Ako dopadol test?');
  const from = Date.now() - 60_000;
  await call(me, 'PUT', `/user/${encodeURIComponent('@karchi:weft.test')}/account_data/sk.karchi.relay`, { items: [
    { id: 'draft', room, to_room: friend, from_ts: from, at: from, note: 'pozri', status: 'waiting' },
    { id: 'send', room, to_room: friend, from_ts: from, at: from, note: 'hotovo', send: true, who: true, status: 'waiting' },
  ] });
  writeFileSync(join(base, 'token'), me, { mode: 0o600 });
  const relay = relayService({
    hs, tokenFile: join(base, 'token'), mint: '/nonexistent', settle: 2000, appDir: join(import.meta.dir, '..', '..', 'app'),
    draw: { chromium: '/usr/bin/chromium', scope: false, slot: process.env.BROWSER_SLOT ? null : join(process.env.XDG_RUNTIME_DIR ?? '/tmp', 'browser-slot.lock') },
  });
  service.stop = () => relay.stop?.();
  void relay.start!();
  await Bun.sleep(1500);
  await say(anna, 'Dobre, mám jednotku!');
  await say(anna, 'A ty?');
  const items = await until('captured', async () => {
    const list = (await data('sk.karchi.relay')).items as Record<string, unknown>[];
    return list.every((it) => it.status === 'captured') && list;
  }, 120_000);
  check(items.length === 2, 'both items captured');
  type Draft = { id: string; room: string; body: string; files: { url: string; name: string; mimetype: string; w: number; h: number }[] };
  const drafts = (await data('sk.karchi.drafts')).items as Draft[];
  check(drafts.length === 1 && drafts[0]?.id === 'relay-draft' && drafts[0].room === friend && drafts[0].body === 'pozri', 'the draft waits for the friend\'s chat');
  const file = drafts[0]?.files?.[0];
  check(file?.name === 'odpoved.png' && file?.mimetype === 'image/png', 'hidden: the picture names nobody');
  const mxc = /^mxc:\/\/([^/]+)\/(.+)$/.exec(String(file?.url));
  const res = await fetch(`${hs}/_matrix/client/v1/media/download/${mxc?.[1]}/${mxc?.[2]}`, { headers: { Authorization: `Bearer ${me}` } });
  const img = decode(new Uint8Array(await res.arrayBuffer()));
  check(img.width === 840 && img.width === file?.w && img.height === file?.h && img.height > 200, `the uploaded picture is a PNG of ${img.width}×${img.height}`);
  const later = (await data('sk.karchi.sendlater')).items as { id: string; content: { body: string } }[];
  check(later.map((x) => x.id).join() === 'relay-send-0,relay-send-1' && later[0]?.content.body === 'odpoved-anna-novakova.png' && later[1]?.content.body === 'hotovo',
    'with send: picture and note wait for send later, the picture named after Anna');
  check(items.find((it) => it.id === 'draft')?.reply_events instanceof Array && (items.find((it) => it.id === 'draft')!.reply_events as unknown[]).length === 2, 'both of her messages are the answer');
  const sent = (await call(me, 'GET', `/rooms/${encodeURIComponent(friend)}/messages?dir=b&limit=10`)).chunk as Record<string, unknown>[];
  check(!sent.some((ev) => ev.type === 'm.room.message'), 'nothing was sent to the friend\'s chat');
  const receipts = (await call(anna, 'GET', `/rooms/${encodeURIComponent(room)}/messages?dir=b&limit=20`)).chunk as Record<string, unknown>[];
  check(receipts.filter((ev) => ev.type === 'm.room.message').length === 3, 'no message from the relay in the watched chat');
} catch (e) {
  console.log(`FAIL ${e instanceof Error ? e.message : e}`);
  failed++;
} finally {
  service.stop();
  tuwunel.kill();
  await tuwunel.exited;
  rmSync(base, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
