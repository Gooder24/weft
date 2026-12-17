// The group mirror against a real, throwaway Tuwunel: a group with Peter and Zuzka, a copy with Jano, and the service
// reading both as Karchi's own device, also over a restart and a burst larger than one sync. Nothing reaches a real
// account.
//   TUWUNEL=~/matrix-spike/bin/tuwunel bun server/mirror/tuwunel-check.ts
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MIRROR, MIRROR_STATE, type MirrorItem, type MirrorState } from '../../app/src/mirror-text.ts';
import { mirrorService } from './index.ts';

const TUWUNEL = (process.env.TUWUNEL ?? 'tuwunel').replace(/^~/, process.env.HOME ?? '');
const base = mkdtempSync(join(tmpdir(), 'weft-mirror-check-'));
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
  const me = await register('karchi'), peter = await register('peter'), zuzka = await register('zuzka'), jano = await register('jano');
  for (const [token, id, displayname] of [[me, 'karchi', 'Adam Vrba'], [peter, 'peter', 'Peter Malý'], [zuzka, 'zuzka', 'Zuzana Poláková'], [jano, 'jano', 'Jano Horský']] as const) {
    await call(token, 'PUT', `/profile/@${id}:weft.test/displayname`, { displayname });
  }
  const make = async (name: string, guests: [string, string][]) => {
    const room = String((await call(me, 'POST', '/createRoom', { preset: 'private_chat', name, invite: guests.map(([, id]) => `@${id}:weft.test`) })).room_id);
    for (const [token] of guests) await call(token, 'POST', `/join/${encodeURIComponent(room)}`, {});
    return room;
  };
  const group = await make('Výlet na Kriváň', [[peter, 'peter'], [zuzka, 'zuzka']]);
  const copy = await make('Výlet na Kriváň', [[jano, 'jano']]);
  let txn = 0;
  const put = async (token: string, room: string, type: string, content: unknown) => String((await call(token, 'PUT', `/rooms/${encodeURIComponent(room)}/send/${type}/t${txn++}`, content)).event_id);
  const say = (token: string, room: string, body: string, more: object = {}) => put(token, room, 'm.room.message', { msgtype: 'm.text', body, ...more });
  type Ev = { event_id: string; type: string; sender: string; content: Record<string, unknown>; unsigned?: Record<string, unknown> };
  const seen = async (token: string, room: string) => ((await call(token, 'GET', `/rooms/${encodeURIComponent(room)}/messages?dir=b&limit=400`)).chunk as Ev[]).reverse();
  const bodies = async (token: string, room: string) => (await seen(token, room)).filter((e) => e.type === 'm.room.message' && !(e.content['m.relates_to'] as Record<string, unknown> | undefined)?.rel_type).map((e) => String(e.content.body));
  const account = `/user/${encodeURIComponent('@karchi:weft.test')}/account_data`;
  const state = async () => ((await call(me, 'GET', `${account}/${MIRROR_STATE}`)).items as Record<string, MirrorState> | undefined);

  const dir = join(base, 'mirror');
  mkdirSync(dir);
  writeFileSync(join(dir, 'token'), me, { mode: 0o600 });
  const start = () => { const s = mirrorService({ base: hs, dir, mint: '/nonexistent', gap: 0, reacts: 500 }); service.stop = () => s.stop?.(); return s.start!(); };
  await say(peter, group, 'toto je spred kópie');
  let running = start();
  check(!!await until('state', state), 'the service says it is here before anything is copied');
  const item: MirrorItem = { id: 'one', room: group, to_room: copy, kind: 'group', net: 'messenger', to_net: 'whatsapp', name: 'Výlet na Kriváň', people: [{ id: '@jano:weft.test', name: 'Jano Horský' }], write: true, sign: true, announce: true, at: Date.now(), status: 'on' };
  const save = (patch: Partial<MirrorItem> = {}) => call(me, 'PUT', `${account}/${MIRROR}`, { items: [Object.assign(item, patch)] });
  // Said in the same moment as the copy began: the sync that brings the copy did not watch the group yet.
  const first = say(peter, group, 'ideme v piatok?');
  await save();
  await first;
  await until('first copy', async () => (await bodies(jano, copy)).includes('Peter: ideme v piatok?'));
  const start1 = await bodies(jano, copy);
  check(start1[0]!.includes('toto je skupina Výlet na Kriváň z Messengera') && start1[0]!.includes('Adam, Peter, Zuzana'), 'Jano first reads what the group is');
  check(!start1.some((b) => b.includes('spred kópie')), 'nothing from before the copy');
  check((await bodies(peter, group)).some((b) => b.startsWith('Jano tu nemá účet')), 'the group was told who reads it too');
  const q1 = (await seen(peter, group)).find((e) => e.content.body === 'ideme v piatok?')!.event_id;
  await say(zuzka, group, 'ja áno', { 'm.relates_to': { 'm.in_reply_to': { event_id: q1 } } });
  await until('answer', async () => (await bodies(jano, copy)).includes('Zuzana: ja áno'));
  const copies = await seen(jano, copy);
  const c1 = copies.find((e) => e.content.body === 'Peter: ideme v piatok?')!;
  check(((copies.find((e) => e.content.body === 'Zuzana: ja áno')!.content['m.relates_to'] as Record<string, Record<string, string>>)['m.in_reply_to']!).event_id === c1.event_id, 'her answer answers Peter\'s copy');
  const mine = await say(jano, copy, 'beriem gril');
  await until('written', async () => (await bodies(peter, group)).includes('Jano: beriem gril'));
  check((await seen(peter, group)).find((e) => e.content.body === 'Jano: beriem gril')!.sender === '@karchi:weft.test', 'what Jano writes comes into the group through Karchi with his name');
  const there = (await seen(peter, group)).find((e) => e.content.body === 'Jano: beriem gril')!.event_id;
  await put(zuzka, group, 'm.reaction', { 'm.relates_to': { rel_type: 'm.annotation', event_id: there, key: '❤️' } });
  await until('reactions', async () => (await seen(jano, copy)).some((e) => e.content.body === '❤️ Zuzana' && ((e.content['m.relates_to'] as Record<string, Record<string, string>>)['m.in_reply_to'])?.event_id === mine));
  check(true, 'a reaction to his message comes as a line under it');
  await say(me, copy, 'Peter je nahnevaný');
  const held = await say(jano, copy, 'prečo?');
  await until('held', async () => (await bodies(jano, copy)).some((b) => b.startsWith('Toto ostalo medzi nami')));
  check(!(await bodies(peter, group)).some((b) => b.includes('prečo')) && (await state())?.one?.held[0]?.event === held, 'an answer to Karchi\'s own words stays out of the group');
  await put(jano, copy, 'm.reaction', { 'm.relates_to': { rel_type: 'm.annotation', event_id: held, key: '👍' } });
  await until('freed', async () => (await bodies(peter, group)).includes('Jano: prečo?'));
  check(true, 'and goes after his 👍');
  await call(peter, 'PUT', `/rooms/${encodeURIComponent(group)}/redact/${encodeURIComponent(q1)}/r1`, {});
  await until('removed', async () => !!(await seen(jano, copy)).find((e) => e.event_id === c1.event_id)?.unsigned?.redacted_because || !(await bodies(jano, copy)).includes('Peter: ideme v piatok?'));
  check(true, 'a message removed in the group is removed from the copy');

  // The service is down while the group writes more than one sync brings.
  service.stop();
  await running;
  for (let i = 0; i < 130; i++) await say(i % 2 ? peter : zuzka, group, `https://priklad.test/${i}`);
  running = start();
  const all = await until('burst', async () => { const b = (await bodies(jano, copy)).filter((x) => x.includes('priklad.test')); return b.length >= 130 && b; }, 120_000);
  await Bun.sleep(1500);
  const after = (await bodies(jano, copy)).filter((x) => x.includes('priklad.test'));
  check(after.length === 130 && new Set(after).size === 130 && after.every((b, i) => b.endsWith(`/${i}`)), `after an outage all ${all.length} come once and in order`);
  service.stop();
  await running;
  running = start();
  await say(peter, group, 'po reštarte');
  await until('restart', async () => (await bodies(jano, copy)).includes('Peter: po reštarte'));
  check((await bodies(jano, copy)).filter((b) => b.startsWith('Ahoj,')).length === 1, 'a restart repeats nothing');
  await save({ status: 'ended' });
  await until('ended', async () => (await bodies(jano, copy)).includes('Skupina sa sem už neprenáša.'));
  await say(peter, group, 'po konci');
  await say(jano, copy, 'haló');
  await Bun.sleep(1500);
  check(!(await bodies(jano, copy)).some((b) => b.includes('po konci')) && !(await bodies(peter, group)).some((b) => b.includes('haló')), 'ended: nothing goes either way');
  const receipts = (await call(me, 'GET', `/sync?timeout=0&filter=${encodeURIComponent(JSON.stringify({ room: { rooms: [group], timeline: { limit: 1 } } }))}`)) as { rooms?: { join?: Record<string, { ephemeral?: { events?: { content: Record<string, Record<string, Record<string, unknown>>> }[] } }> } };
  const read = (receipts.rooms?.join?.[group]?.ephemeral?.events || []).some((e) => Object.values(e.content).some((x) => x['m.read']?.['@karchi:weft.test']));
  check(!read, 'the service never says Karchi read the group');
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
