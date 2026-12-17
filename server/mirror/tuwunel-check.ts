// The group mirror against a real, throwaway Tuwunel: a group with Peter and Zuzka, a copy with Jano, and the service
// reading both as Karchi's own device, also over a restart and a burst larger than one sync; a second group with its whole
// history (the homeserver's and a made-up archive's); a message removed there while the service was down and much else was
// written; how far Jano read, by his real receipts, shown as Karchi's reaction in the group; who of the group read what, by
// their real receipts, told to Jano by /videli and Karchi's reactions in the copy. Nothing reaches a real account.
//   TUWUNEL=~/matrix-spike/bin/tuwunel bun server/mirror/tuwunel-check.ts [live|history|down|eye|readers]   (all at once without a word)
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MIRROR, MIRROR_STATE, type MirrorItem, type MirrorState } from '../../app/src/mirror-text.ts';
import { mirrorService } from './index.ts';

const PART = process.argv[2];
if (!PART) {
  const codes = await Promise.all(['live', 'history', 'down', 'eye', 'readers'].map((part) => Bun.spawn([process.execPath, import.meta.path, part], { stdout: 'inherit', stderr: 'inherit' }).exited));
  process.exit(codes.some(Boolean) ? 1 : 0);
}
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
const began = Date.now();
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what} (${Math.round((Date.now() - began) / 1000)} s)`);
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
let archive: ReturnType<typeof Bun.serve> | undefined;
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
  // An archive that holds what the homeserver does not: two messages from 2025 and a photo.
  const OLD = [{ id: 'a3', ts: Date.parse('2025-10-05T08:30:00Z'), sender: 'Peter Malý', me: false, body: '[Fotka] náš stan', files: [{ id: 7, name: 'stan.png', kind: 'image', mime: 'image/png', size: 4, here: true }] },
    { id: 'a2', ts: Date.parse('2025-10-04T18:05:00Z'), sender: 'Ja', me: true, body: 'ja beriem stan' }, { id: 'a1', ts: Date.parse('2025-10-04T18:00:00Z'), sender: 'Zuzana Poláková', me: false, body: 'kto berie stan?' }];
  archive = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (r) => {
    const u = new URL(r.url);
    if (u.pathname === '/_archive/media/7') return new Response(new Uint8Array([1, 2, 3, 4]), { headers: { 'Content-Type': 'image/png' } });
    if (!u.pathname.endsWith('/messages') || u.searchParams.get('stored') !== '1') return Response.json({ messages: [] });
    const before = Number(u.searchParams.get('before')), id = u.searchParams.get('id') || '';
    return Response.json({ messages: decodeURIComponent(u.pathname).includes(old) ? OLD.filter((m) => m.ts < before || (id && m.ts === before && m.id < id)) : [] });
  } });
  const old = await make('Stará partia', [[peter, 'peter'], [zuzka, 'zuzka']]), oldCopy = await make('Stará partia', [[jano, 'jano']]);
  const start = () => { const s = mirrorService({ base: hs, dir, mint: '/nonexistent', gap: 0, reacts: 500, eye: 600, readers: 600, archive: `http://127.0.0.1:${archive!.port}`, pastGap: PART === 'down' ? 2500 : 400 }); service.stop = () => s.stop?.(); return s.start!(); };
  const item: MirrorItem = { id: 'one', room: group, to_room: copy, kind: 'group', net: 'messenger', to_net: 'whatsapp', name: 'Výlet na Kriváň', people: [{ id: '@jano:weft.test', name: 'Jano Horský' }], write: true, sign: true, announce: true, at: Date.now(), status: 'on' };
  const save = (patch: Partial<MirrorItem> = {}) => call(me, 'PUT', `${account}/${MIRROR}`, { items: [Object.assign(item, patch)] });
  let running: Promise<void> | undefined;
  // Saving again what is saved ends the service's wait for something new, so it stops at once.
  const halt = async () => { service.stop(); await call(me, 'PUT', `${account}/${MIRROR}`, await call(me, 'GET', `${account}/${MIRROR}`)); await running; };
  if (PART === 'live') {
    await say(peter, group, 'toto je spred kópie');
    running = start();
    check(!!await until('state', state), 'the service says it is here before anything is copied');
    // Said in the same moment as the copy began: the sync that brings the copy did not watch the group yet.
    const first = say(peter, group, 'ideme v piatok?');
    await save({ at: Date.now() });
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
    await halt();
    for (let i = 0; i < 130; i++) await say(i % 2 ? peter : zuzka, group, `https://priklad.test/${i}`);
    running = start();
    const all = await until('burst', async () => { const b = (await bodies(jano, copy)).filter((x) => x.includes('priklad.test')); return b.length >= 130 && b; }, 120_000);
    await Bun.sleep(1500);
    const after = (await bodies(jano, copy)).filter((x) => x.includes('priklad.test'));
    check(after.length === 130 && new Set(after).size === 130 && after.every((b, i) => b.endsWith(`/${i}`)), `after an outage all ${all.length} come once and in order`);
    await halt();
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
  } else if (PART === 'down') {
    const ids: string[] = [];
    for (let i = 0; i < 40; i++) ids.push(await say(peter, old, `stará ${i}.`));
    running = start();
    await until('state', state);
    await call(me, 'PUT', `${account}/${MIRROR}`, { items: [{ ...item, id: 'two', room: old, to_room: oldCopy, name: 'Stará partia', announce: false, at: Date.now(), history: { files: true } }] });
    await until('the first two', async () => (await bodies(jano, oldCopy)).some((b) => b.includes('náš stan')));
    await halt();
    const told = async () => (await bodies(jano, oldCopy)).join('\n');
    check(!(await told()).includes('stará 0.'), 'the service stopped in the middle of the history');
    await call(peter, 'PUT', `/rooms/${encodeURIComponent(old)}/redact/${encodeURIComponent(ids[0]!)}/r1`, {});
    await say(peter, old, '* opravená 1.', { 'm.new_content': { msgtype: 'm.text', body: 'opravená 1.' }, 'm.relates_to': { rel_type: 'm.replace', event_id: ids[1] } });
    for (let i = 0; i < 130; i++) await say(i % 2 ? peter : zuzka, old, `šum ${i}`);
    running = start();
    await until('whole history', async () => (await told()).includes('To boli všetky'));
    const all = await told();
    check(!all.includes('stará 0.') && !all.includes('stará 1.') && all.includes('opravená 1.') && all.includes('stará 2.') && all.includes('stará 39.'), 'what was removed and rewritten meanwhile goes as it is there now');
  } else if (PART === 'eye') {
    running = start();
    await until('state', state);
    await save({ at: Date.now(), seen: true });
    const signs = async () => (await seen(peter, group)).filter((e) => e.type === 'm.reaction' && e.sender === '@karchi:weft.test' && e.content['m.relates_to']).map((e) => e.content['m.relates_to'] as Record<string, string>);
    const text = new Map<string, string>();
    for (const t of ['prvá', 'druhá', 'tretia']) text.set(await say(peter, group, t), t);
    await until('copied', async () => (await bodies(jano, copy)).includes('Peter: tretia'));
    const read = async (body: string) => call(jano, 'POST', `/rooms/${encodeURIComponent(copy)}/receipt/m.read/${encodeURIComponent((await seen(jano, copy)).find((e) => e.content.body === body)!.event_id)}`, {});
    const at = (body: string, sign: string) => until(`${sign} at ${body}`, async () => { const all = await signs(); return all.length === 1 && text.get(all[0]!.event_id!) === body && all[0]!.key === sign; }, 20_000);
    check((await signs()).length === 0, 'nothing read, no eye');
    await read('Peter: druhá'); await at('druhá', '👁️');
    check(true, 'his read receipt puts the eye on the newest message he read');
    await read('Peter: tretia'); await at('tretia', '👁️');
    check(true, 'and it moves on, off the one before');
    check((await bodies(zuzka, group)).filter((b) => b.startsWith('👁️ na správe = Jano')).length === 1, 'the group is told once what the eye is');
    await say(jano, copy, '/znak 🦊'); await at('tretia', '🦊');
    check(!(await bodies(zuzka, group)).some((b) => b.includes('/znak')) && (await bodies(jano, copy)).includes('Tvoj znak v skupine je odteraz 🦊.'), 'he picks another sign in the copy, the group never reads that');
    // Read while the service was away: its next sync still knows.
    await halt();
    text.set(await say(zuzka, group, 'štvrtá'), 'štvrtá');
    running = start();
    await until('copied after', async () => (await bodies(jano, copy)).includes('Zuzana: štvrtá'));
    await halt(); await read('Zuzana: štvrtá'); running = start();
    await at('štvrtá', '🦊');
    check(true, 'what he read while the service was down counts too');
    await save({ seen: false });
    await until('taken back', async () => (await signs()).length === 0, 20_000);
    check(true, 'turned off, the reaction is gone');
  } else if (PART === 'readers') {
    running = start();
    await until('state', state);
    await save({ at: Date.now(), readers: true, announce: false });
    await until('told', async () => (await bodies(zuzka, group)).some((b) => b.includes('kto z vás ktorú správu má prečítanú')));
    await until('how', async () => (await bodies(jano, copy)).some((b) => b.includes('/videli')));
    check((await bodies(zuzka, group)).filter((b) => b.includes('kto z vás ktorú')).length === 1, 'the group is told once that Jano sees who read what');
    const ids = new Map<string, string>();
    for (const t of ['prvá', 'druhá']) ids.set(t, await say(peter, group, t));
    await until('copied', async () => (await bodies(jano, copy)).includes('Peter: druhá'));
    const copyOf = async (body: string) => (await seen(jano, copy)).find((e) => e.content.body === body)!.event_id;
    const receipt = (token: string, event: string) => call(token, 'POST', `/rooms/${encodeURIComponent(group)}/receipt/m.read/${encodeURIComponent(event)}`, {});
    await receipt(zuzka, ids.get('druhá')!);
    const answers = async () => (await bodies(jano, copy)).filter((b) => b.startsWith('Videli:'));
    await say(jano, copy, '/videli', { 'm.relates_to': { 'm.in_reply_to': { event_id: await copyOf('Peter: prvá') } } });
    const answer = await until('answer', async () => (await answers())[0]);
    check(answer === 'Videli: 🦉 Zuzana', `/videli names who read it, by her real receipt: ${JSON.stringify(answer)}`);
    const keys = async () => {
      const all = await seen(jano, copy);
      return all.filter((e) => e.type === 'm.reaction' && e.sender === '@karchi:weft.test' && !e.unsigned?.redacted_because).map((e) => {
        const r = e.content['m.relates_to'] as Record<string, string>;
        return `${all.find((x) => x.event_id === r.event_id)?.content.body} ${r.key}`;
      }).sort().join(' | ');
    };
    await say(jano, copy, '/reakcie zap');
    await until('reactions', async () => (await keys()) === 'Peter: druhá 🦉 | Peter: prvá 🦉', 20_000).catch(async () => { throw new Error(`reactions: ${await keys()}`); });
    check(true, 'with reactions on, her sign stands on what she read');
    const mine = await say(jano, copy, 'beriem stan');
    await until('written', async () => (await bodies(peter, group)).includes('Jano: beriem stan'));
    const there = (await seen(peter, group)).find((e) => e.content.body === 'Jano: beriem stan')!.event_id;
    await receipt(peter, there);
    await receipt(zuzka, there);
    await Bun.sleep(1500);
    check(!(await seen(jano, copy)).some((e) => e.type === 'm.reaction' && (e.content['m.relates_to'] as Record<string, string>).event_id === mine), 'his own message gets no reaction');
    await receipt(peter, ids.get('druhá')!);
    check(!(await bodies(zuzka, group)).some((b) => /\/videli|\/reakcie|Videli:/.test(b)), 'nothing of the commands reaches the group');
    await save({ readers: false });
    await until('gone', async () => (await keys()) === '', 20_000);
    await until('said', async () => (await bodies(jano, copy)).includes('Kto zo skupiny čo má prečítané, tu už nevidno.'));
    check(true, 'turned off, the reactions go and Jano is told');
  } else {
    running = start();
    await until('state', state);
    // A group with its whole history: stopped in the middle, with something new said meanwhile.
    for (let i = 0; i < 60; i++) await say(i % 2 ? peter : zuzka, old, `stará správa ${i}`);
    const up = await (await fetch(`${hs}/_matrix/media/v3/upload?filename=chata.png`, { method: 'POST', headers: { Authorization: `Bearer ${zuzka}`, 'Content-Type': 'image/png' }, body: new Uint8Array([5, 6, 7]) })).json() as { content_uri: string };
    await put(zuzka, old, 'm.room.message', { msgtype: 'm.image', body: 'chata.png', url: up.content_uri, info: { mimetype: 'image/png', size: 3 } });
    const typo = await say(peter, old, 'posledna stara');
    await say(peter, old, '* posledná stará', { 'm.new_content': { msgtype: 'm.text', body: 'posledná stará' }, 'm.relates_to': { rel_type: 'm.replace', event_id: typo } });
    const two: MirrorItem = { ...item, id: 'two', room: old, to_room: oldCopy, name: 'Stará partia', announce: false, at: Date.now(), history: { files: true } };
    await call(me, 'PUT', `${account}/${MIRROR}`, { items: [two] });
    await until('history began', async () => (await bodies(jano, oldCopy)).some((b) => b.includes('kto berie stan?')));
    await halt();
    await say(zuzka, old, 'nová počas histórie');
    running = start();
    await until('new one meanwhile', async () => (await bodies(jano, oldCopy)).includes('Zuzana: nová počas histórie'));
    check(!(await bodies(jano, oldCopy)).some((b) => b.startsWith('To boli všetky')), 'what is new does not wait for the history');
    await until('whole history', async () => (await bodies(jano, oldCopy)).some((b) => b.startsWith('To boli všetky')));
    const past = (await bodies(jano, oldCopy)).filter((b) => !b.startsWith('Ahoj,') && !b.startsWith('Zuzana: nová') && !b.startsWith('To boli'));
    const told = past.join('\n');
    check(past[0] === 'História · sobota 4. 10. 2025\n20:00 Zuzana: kto berie stan?\n20:05 Adam: ja beriem stan', `the oldest come first, under their day: ${JSON.stringify(past[0])}`);
    check(past[1] === '5. 10. 2025 10:30 Peter: náš stan', `the archive's photo comes with its time: ${JSON.stringify(past[1])}`);
    const photo = (await seen(jano, oldCopy)).filter((e) => e.content.msgtype === 'm.image');
    const bytes = async (e: Ev) => new Uint8Array(await (await fetch(`${hs}/_matrix/client/v1/media/download/${String(e.content.url).slice(6)}`, { headers: { Authorization: `Bearer ${jano}` } })).arrayBuffer());
    check(photo.length === 2 && (await bytes(photo[0]!)).join() === '1,2,3,4' && (await bytes(photo[1]!)).join() === '5,6,7', 'both photos open in the copy');
    const order = [...told.matchAll(/stará správa (\d+)$/gm)].map((x) => Number(x[1]));
    check(order.length === 60 && order.every((n, i) => n === i), `each old message once and in order, also over the restart (${order.length})`);
    check(told.includes('posledná stará') && !told.includes('posledna stara'), `a rewritten one goes as it reads now: ${JSON.stringify(told.split('\n').slice(-4))}`);
    check(!(await bodies(peter, old)).some((b) => b.includes('História')), 'nothing of it comes into the group');
  }
} catch (e) {
  console.log(`FAIL ${e instanceof Error ? e.message : e}`);
  failed++;
} finally {
  service.stop();
  archive?.stop(true);
  tuwunel.kill();
  await tuwunel.exited;
  rmSync(base, { recursive: true, force: true });
}
console.log(`${PART}: ${failed ? `${failed} failed` : 'all passed'}`);
process.exit(failed ? 1 : 0);
