// The group mirror against a homeserver in memory: what the person sees, what reaches the group and what never does.
// People and chats are made up.
import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MIRROR, type MirrorItem, announceText, introText, partsOf, pieces, shortNames, styleOf, worthSaying } from '../../app/src/mirror-text.ts';
import { type Call, HttpError } from '../lib/hs.ts';
import { type Event, Mirror, type MirrorOptions } from './index.ts';
import { commandOf } from './readers.ts';

const ME = '@me:weft.test', PETER = '@facebook_1:weft.test', ZUZKA = '@facebook_2:weft.test', JANO = '@whatsapp_9:weft.test';
const GROUP = '!group:weft.test', COPY = '!copy:weft.test';
type Json = Record<string, unknown>;
type Sent = { room: string; type: string; content: Json; id: string };
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function world(over: Partial<MirrorItem> = {}, opts: MirrorOptions = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'mirror-')); dirs.push(dir);
  const w = {
    clock: 1_800_000_000_000, n: 0, sent: [] as Sent[], redacted: [] as string[], txns: new Map<string, string>(), events: new Map<string, Event>(),
    all: [] as (Sent & { at: number })[], down: false, refuse: null as HttpError | null, refuses: null as ((room: string, body: string) => number) | null, lose: false, state: {} as Json, reactions: [] as Sent[], roomState: new Map<string, Json>(), syncs: [] as Json[],
    people: {} as Record<string, Record<string, { display_name: string }>>,
  };
  const people: Record<string, Record<string, { display_name: string }>> = w.people = {
    [GROUP]: { [ME]: { display_name: 'Adam Vrba' }, [PETER]: { display_name: 'Peter Malý' }, [ZUZKA]: { display_name: 'Zuzana Poláková' }, '@messengerbot:weft.test': { display_name: 'bot' } },
    [COPY]: { [ME]: { display_name: 'Adam Vrba' }, [JANO]: { display_name: 'Jano Horský (WA)' } },
  };
  const call: Call = async (method, path, body) => {
    if (w.down) throw new Error('fetch failed');
    const p = decodeURIComponent(path.replace('/_matrix/client/v3', ''));
    const m = /^\/rooms\/([^/]+)\/(send|redact)\/([^/]+)\/(.+)$/.exec(p);
    if (m && method === 'PUT') {
      if (w.refuse) throw w.refuse;
      const no = w.refuses?.(m[1]!, String((body as Json).body ?? ''));
      if (no) throw new HttpError(no, {});
      const had = w.txns.get(p);
      if (had) return { event_id: had };
      const id = `$s${++w.n}`;
      w.txns.set(p, id);
      if (m[2] === 'redact') w.redacted.push(m[3]!);
      else {
        w.all.push({ room: m[1]!, type: m[3]!, content: body as Json, id, at: w.clock });
        (m[3] === 'm.reaction' ? w.reactions : w.sent).push({ room: m[1]!, type: m[3]!, content: body as Json, id });
      }
      if (w.lose) { w.lose = false; throw new Error('the answer was lost'); }
      return { event_id: id };
    }
    if (p.endsWith('/joined_members')) return { joined: people[p.split('/')[2]!] };
    const ev = /\/event\/(.+)$/.exec(p);
    if (ev) { const got = w.events.get(ev[1]!); if (!got) throw new HttpError(404, {}); return got; }
    if (p.includes('/state/m.room.member/@left')) return { displayname: 'Peter Kováč' };
    const st = /^\/rooms\/([^/]+)\/state\/(.+)$/.exec(p);
    if (st && method === 'PUT') { w.roomState.set(`${st[1]}|${st[2]}`, body as Json); return {}; }
    if (st) return w.roomState.get(`${st[1]}|${st[2]}`) ?? {};
    if (p.includes('/account_data/')) { w.state = body as Json; return {}; }
    if (p.startsWith('/sync')) return w.syncs.shift() ?? {};
    if (p.includes('/messages')) return { chunk: p.startsWith(`/rooms/${GROUP}/`) ? [...w.all.filter((x) => x.room === GROUP && x.type === 'm.reaction').map((x) => ({ event_id: x.id, type: x.type, sender: ME, origin_server_ts: x.at, content: w.redacted.includes(x.id) ? {} : x.content })).reverse(), ...[...w.events.values()].reverse()]
      : w.all.filter((x) => p.startsWith(`/rooms/${x.room}/`)).map((x) => ({ event_id: x.id, type: x.type, sender: ME, origin_server_ts: x.at, content: w.redacted.includes(x.id) ? {} : x.content })).reverse() };
    throw new Error(`unexpected ${method} ${p}`);
  };
  const item: MirrorItem = { id: 'one', room: GROUP, to_room: COPY, kind: 'group', net: 'messenger', to_net: 'whatsapp', name: 'Chata', people: [{ id: JANO, name: 'Jano Horský' }], write: true, sign: true, at: w.clock, status: 'on', ...over };
  const open = () => {
    const m = new Mirror(call, { user: ME, token: 't' }, join(dir, 'mirror.db'), { gap: 0, reacts: 0, now: () => w.clock, ...opts });
    m.db.exec('PRAGMA synchronous = OFF'); // no test is a power cut, and a busy disk makes hundreds of waits for it slow
    return m;
  };
  let mirror = open();
  mirror.take({ items: [{ ...item }] });
  const post = (room: string, sender: string, content: Json, type = 'm.room.message', extra: Partial<Event> = {}) => {
    w.clock += 1000;
    const ev: Event = { event_id: `$e${++w.n}`, type, sender, origin_server_ts: w.clock, content, ...extra };
    w.events.set(ev.event_id, ev);
    mirror.ingest(new Map([[room, [ev]]]));
    return ev.event_id;
  };
  const text = (body: string, more: Json = {}): Json => ({ msgtype: 'm.text', body, ...more });
  const answer = (id: string) => ({ 'm.relates_to': { 'm.in_reply_to': { event_id: id } } });
  return { w, item, post, text, answer, get mirror() { return mirror; }, restart: () => { mirror.db.close(); mirror = open(); },
    set: (patch: Partial<MirrorItem>) => { Object.assign(item, patch); mirror.take({ items: [{ ...item }] }); },
    /** Sends what waits and gives the bodies that went into `room` since the last call. */
    go: async (room = COPY) => { await mirror.work(); const out = w.sent.filter((s) => s.room === room).map((s) => String(s.content.body)); w.sent = w.sent.filter((s) => s.room !== room); return out; } };
}

describe('what the person sees', () => {
  test('the first message says what it is, then each message starts with its author', async () => {
    const a = world();
    const [intro] = await a.go();
    expect(intro).toContain('toto je skupina Chata z Messengera');
    expect(intro).toContain('V skupine: Adam, Peter, Zuzana');
    a.post(GROUP, PETER, a.text('ideme v piatok?'));
    a.post(GROUP, PETER, a.text('alebo v sobotu'));
    a.post(GROUP, ME, a.text('som za piatok'));
    await a.mirror.work();
    expect(a.w.sent.map((s) => s.content.formatted_body)).toEqual(['<strong>Peter:</strong> ideme v piatok?', '<strong>Peter:</strong> alebo v sobotu', '<strong>Adam:</strong> som za piatok']);
    expect(await a.go()).toEqual(['Peter: ideme v piatok?', 'Peter: alebo v sobotu', 'Adam: som za piatok']);
  });
  test('an answer is a real answer to the copy, or to their own message', async () => {
    const a = world(); await a.go();
    const q = a.post(GROUP, PETER, a.text('kto berie auto?'));
    await a.mirror.work();
    const copy = a.w.sent.at(-1)!.id;
    a.post(GROUP, ZUZKA, { ...a.text('ja'), ...a.answer(q) });
    await a.mirror.work();
    expect(a.w.sent.at(-1)!.content['m.relates_to']).toEqual({ 'm.in_reply_to': { event_id: copy } });
    const mine = a.post(COPY, JANO, a.text('beriem gril'));
    await a.mirror.work();
    const there = a.w.sent.at(-1)!;
    expect([there.room, there.content.body]).toEqual([GROUP, 'Jano: beriem gril']);
    a.post(GROUP, PETER, { ...a.text('super'), ...a.answer(there.id) });
    await a.mirror.work();
    expect(a.w.sent.at(-1)!.content['m.relates_to']).toEqual({ 'm.in_reply_to': { event_id: mine } });
  });
  test('an answer to something from before the copy quotes it', async () => {
    const a = world(); await a.go();
    a.w.events.set('$old', { event_id: '$old', type: 'm.room.message', sender: PETER, origin_server_ts: 1, content: a.text('Kto berie auto?') });
    a.post(GROUP, ZUZKA, { ...a.text('ja môžem'), ...a.answer('$old') });
    expect(await a.go()).toEqual(['Zuzana:\n> Peter: Kto berie auto?\nja môžem']);
  });
  test('files keep their address; a voice message has its line first', async () => {
    const a = world(); await a.go();
    a.post(GROUP, ZUZKA, { msgtype: 'm.image', body: 'img.jpg', url: 'mxc://weft.test/a', info: {} });
    a.post(GROUP, PETER, { msgtype: 'm.audio', body: 'v.ogg', url: 'mxc://weft.test/b', info: { duration: 42000 }, 'org.matrix.msc3245.voice': {} });
    await a.mirror.work();
    expect(a.w.sent.map((s) => [s.content.msgtype, s.content.body, s.content.url])).toEqual([
      ['m.image', 'Zuzana', 'mxc://weft.test/a'], ['m.text', 'Peter: 🎤 hlasovka 0:42', undefined], ['m.audio', 'v.ogg', 'mxc://weft.test/b']]);
  });
  test('an edit changes the copy, late only what matters is said again, a removal removes it', async () => {
    const a = world(); await a.go();
    const e = a.post(GROUP, PETER, a.text('zraz o 17:00'));
    await a.mirror.work();
    const copy = a.w.sent.at(-1)!.id;
    const edit = (body: string) => a.post(GROUP, PETER, { ...a.text(`* ${body}`), 'm.new_content': a.text(body), 'm.relates_to': { rel_type: 'm.replace', event_id: e } });
    edit('zraz o 17:30');
    await a.mirror.work();
    expect(a.w.sent.at(-1)!.content['m.relates_to']).toEqual({ rel_type: 'm.replace', event_id: copy });
    await a.go();
    a.w.clock += 20 * 60e3;
    edit('zraz o 17:30.');
    expect(await a.go()).toEqual([]);
    edit('zraz o 18:00.');
    expect(await a.go()).toEqual(['Peter: oprava: zraz o 18:00.']);
    a.post(GROUP, PETER, {}, 'm.room.redaction', { redacts: e });
    await a.mirror.work();
    expect(a.w.redacted).toContain(copy);
  });
  test('a message changed or removed while it waits goes out as it ended', async () => {
    const a = world(); await a.go();
    const one = a.post(GROUP, PETER, a.text('piatko')), two = a.post(GROUP, PETER, a.text('omyl'));
    a.post(GROUP, PETER, { ...a.text('* piatok'), 'm.new_content': a.text('piatok'), 'm.relates_to': { rel_type: 'm.replace', event_id: one } });
    a.post(GROUP, PETER, {}, 'm.room.redaction', { redacts: two });
    expect(await a.go()).toEqual(['Peter: piatok']);
  });
  test('many waiting short messages go as one, and an edit rewrites its line', async () => {
    const a = world(); await a.go();
    const ids = ['kto ide autom?', 'ja', 'mám 3 miesta', 'ok', 'ok ok', 'dik'].map((b, i) => a.post(GROUP, i === 1 || i === 2 ? ZUZKA : PETER, a.text(b)));
    expect(await a.go()).toEqual(['Peter: kto ide autom?\nZuzana: ja\nmám 3 miesta\nPeter: ok\nok ok\ndik']);
    a.post(GROUP, ZUZKA, { ...a.text('* 4'), 'm.new_content': a.text('mám 4 miesta'), 'm.relates_to': { rel_type: 'm.replace', event_id: ids[2] } });
    expect((await a.go())[0]).toContain('Zuzana: ja\nmám 4 miesta\nPeter: ok');
  });
  test('reactions: under the words they are on, under their own message as one line', async () => {
    const a = world(); await a.go();
    const copied = a.post(GROUP, PETER, a.text('ahoj'));
    a.post(COPY, JANO, a.text('beriem gril'));
    await a.mirror.work();
    const there = a.w.sent.find((s) => s.room === GROUP)!.id;
    await a.go(); await a.go(GROUP);
    const react = (who: string, id: string, key: string) => a.post(GROUP, who, { 'm.relates_to': { rel_type: 'm.annotation', event_id: id, key } }, 'm.reaction');
    react(ZUZKA, copied, '😂'); react(ZUZKA, there, '❤️'); react(PETER, there, '❤️');
    expect(await a.go()).toEqual(['* Peter: ahoj\n😂 Zuzana', '❤️ Zuzana, Peter']);
    // An edit keeps them; one taken back goes from there too; a photo has them in a line of its own.
    a.post(GROUP, PETER, { ...a.text('* ahojte'), 'm.new_content': a.text('ahojte'), 'm.relates_to': { rel_type: 'm.replace', event_id: copied } });
    expect(await a.go()).toEqual(['* Peter: ahojte\n😂 Zuzana']);
    const photo = a.post(GROUP, PETER, { msgtype: 'm.image', body: 'a.jpg', filename: 'a.jpg', url: 'mxc://weft.test/a' });
    const late = react(ZUZKA, photo, '😮');
    expect(await a.go()).toEqual(['Peter', '😮 Zuzana']);
    a.post(GROUP, ZUZKA, { redacts: late }, 'm.room.redaction');
    expect(await a.go()).toEqual(['* –']);
    a.w.clock += 20 * 60e3; // the copy can no longer change: a late reaction stays in the group
    react(PETER, copied, '😂');
    expect(await a.go()).toEqual([]);
    react(ME, copied, '👍'); // Karchi's own is true there too
    await a.mirror.work();
    expect(a.w.reactions.at(-1)!.room).toBe(COPY);
  });
  test('a new name of the group is the copy’s name too', async () => {
    const a = world(); await a.go();
    a.w.roomState.set(`${GROUP}|m.room.name`, { name: 'Chata 2' });
    a.post(GROUP, PETER, { name: 'Chata 2' }, 'm.room.name', { state_key: '' });
    await a.mirror.work();
    expect(a.w.roomState.get(`${COPY}|m.room.name`)).toEqual({ name: 'Chata 2' });
  });
});

describe('what reaches the group', () => {
  test('nothing without write', async () => {
    const a = world({ write: false }); await a.go();
    a.post(COPY, JANO, a.text('ahojte'));
    expect(await a.go(GROUP)).toEqual([]);
    a.set({ write: true });
    expect(await a.go()).toEqual(['Odteraz môžeš písať aj do skupiny.']);
    a.post(COPY, JANO, a.text('ahojte'));
    expect(await a.go(GROUP)).toEqual(['Jano: ahojte']);
  });
  test('Karchi’s own words in the copy stay there, and the answer waits for a 👍', async () => {
    const a = world(); await a.go();
    a.post(COPY, ME, a.text('Peter je nahnevaný'));
    const why = a.post(COPY, JANO, a.text('prečo?'));
    expect(await a.go(GROUP)).toEqual([]);
    expect(await a.go()).toEqual(['Toto ostalo medzi nami. Ak to patrí skupine, daj na svoju správu 👍.']);
    expect(a.mirror.stateOf(a.item).held.map((h) => h.event)).toEqual([why]);
    a.post(COPY, JANO, { 'm.relates_to': { rel_type: 'm.annotation', event_id: why, key: '👍🏽' } }, 'm.reaction');
    expect(await a.go(GROUP)).toEqual(['Jano: prečo?']);
    a.post(COPY, JANO, a.text('idem')); // they talk to the group again
    expect(await a.go(GROUP)).toEqual(['Jano: idem']);
  });
  test('an answer to a copy goes at once, an answer to Karchi never by itself', async () => {
    const a = world(); await a.go();
    a.post(GROUP, PETER, a.text('kto príde?'));
    await a.mirror.work();
    const copy = a.w.sent.at(-1)!.id;
    const mine = a.post(COPY, ME, a.text('príď'));
    a.post(COPY, JANO, { ...a.text('ja'), ...a.answer(copy) });
    expect(await a.go(GROUP)).toEqual(['Jano: ja']);
    a.w.clock += 60 * 60e3;
    a.post(COPY, JANO, { ...a.text('neviem'), ...a.answer(mine) });
    expect(await a.go(GROUP)).toEqual([]);
  });
  test('write turned off: nothing of theirs goes any more, not even what was on its way', async () => {
    const thumb = (id: string) => ({ 'm.relates_to': { rel_type: 'm.annotation', event_id: id, key: '👍' } });
    const a = world(); await a.go(); await a.go(GROUP);
    // Held for a 👍 that comes after.
    const mine = a.post(COPY, ME, a.text('ako sa máš?'));
    const held = a.post(COPY, JANO, { ...a.text('zle'), ...a.answer(mine) });
    const sent = a.post(COPY, JANO, a.text('som za piatok'));
    a.post(COPY, JANO, thumb(sent), 'm.reaction');
    expect(await a.go(GROUP)).toEqual(['Jano: som za piatok']);
    // Waiting while the server is down.
    a.w.down = true;
    a.post(COPY, JANO, a.text('beriem gril'));
    await a.mirror.work().catch(() => 0);
    a.set({ write: false });
    a.w.down = false;
    a.post(COPY, JANO, thumb(held), 'm.reaction');
    // An edit of what did go, soon and late.
    const edit = (body: string) => a.post(COPY, JANO, { ...a.text(`* ${body}`), 'm.new_content': a.text(body), 'm.relates_to': { rel_type: 'm.replace', event_id: sent } });
    edit('som za sobotu');
    expect(await a.go(GROUP)).toEqual([]);
    a.w.clock += 20 * 60e3;
    edit('som za nedeľu o 8');
    expect(await a.go(GROUP)).toEqual([]);
    a.set({ write: true, status: 'paused' });
    edit('som za utorok o 9');
    expect(await a.go(GROUP)).toEqual([]);
  });
  test('write turned off between two parts of a message stops the second', async () => {
    const a = world({ net: 'messenger' }); await a.go(); await a.go(GROUP);
    a.post(COPY, JANO, { msgtype: 'm.image', body: 'pozri', filename: 'a.jpg', url: 'mxc://weft.test/a' });
    const at = a.mirror as unknown as { send: (...x: unknown[]) => Promise<string> };
    const send = at.send.bind(a.mirror);
    at.send = async (...x) => { const id = await send(...x); a.set({ write: false }); return id; };
    expect(await a.go(GROUP)).toEqual(['Jano: pozri']);
  });
  test('two copies of one group: each reads what the other’s person wrote, under their name', async () => {
    const IVA = '@instagram_3:weft.test', COPY2 = '!copy2:weft.test';
    const a = world();
    a.w.people[COPY2] = { [ME]: { display_name: 'Adam Vrba' }, [IVA]: { display_name: 'Iva Malá' } };
    const two: MirrorItem = { ...a.item, id: 'two', to_room: COPY2, to_net: 'instagram', people: [{ id: IVA, name: 'Iva Malá' }] };
    a.mirror.take({ items: [{ ...a.item }, two] });
    await a.go(); await a.go(COPY2); await a.go(GROUP);
    const back = () => { for (const s of a.w.sent.filter((x) => x.room === GROUP)) a.mirror.ingest(new Map([[GROUP, [{ event_id: s.id, type: s.type, sender: ME, origin_server_ts: ++a.w.clock, content: s.content }]]])); };
    const words = a.post(COPY, JANO, a.text('beriem gril'));
    await a.mirror.work(); back();
    expect(await a.go(GROUP)).toEqual(['Jano: beriem gril']);
    expect(await a.go(COPY2)).toEqual(['Jano: beriem gril']);
    a.post(COPY, JANO, { ...a.text('* beriem stan'), 'm.new_content': a.text('beriem stan'), 'm.relates_to': { rel_type: 'm.replace', event_id: words } });
    await a.mirror.work(); back();
    expect(await a.go(COPY2)).toEqual(['* Jano: beriem stan']);
    await a.go(GROUP);
    a.post(COPY, JANO, { msgtype: 'm.image', body: 'a.jpg', filename: 'a.jpg', url: 'mxc://weft.test/a' });
    await a.mirror.work(); back();
    expect(await a.go(COPY2)).toEqual(['Jano', 'a.jpg']);
    expect((await a.go()).filter((x) => x.includes('Jano'))).toEqual([]); // nobody reads their own words again
  });
  test('somebody else in the copy is never signed as the one picked', async () => {
    const IVA = '@whatsapp_7:weft.test', LID = '@whatsapp_lid-9:weft.test';
    const a = world(); await a.go(); await a.go(GROUP);
    a.w.people[COPY] = { [ME]: { display_name: 'Adam Vrba' }, [LID]: { display_name: '' } };
    a.post(COPY, LID, a.text('to som ja')); // the one picked, under WhatsApp's other id
    expect(await a.go(GROUP)).toEqual(['Jano: to som ja']);
    a.w.people[COPY] = { [ME]: { display_name: 'Adam Vrba' }, [IVA]: { display_name: 'Iva Malá' } };
    a.w.roomState.set(`${COPY}|m.room.member/${JANO}`, { membership: 'leave' });
    a.post(COPY, IVA, a.text('Jano odišiel'));
    expect(await a.go(GROUP)).toEqual(['Niekto: Jano odišiel']);
    a.w.roomState.set(`${COPY}|m.room.member/${IVA}`, { membership: 'join', displayname: 'Iva Malá' });
    a.post(COPY, IVA, a.text('a ja som Iva'));
    expect(await a.go(GROUP)).toEqual(['Iva: a ja som Iva']);
  });
  test('write turned off in the pause between two messages', async () => {
    const a = world(); await a.go(); await a.go(GROUP);
    const inner = a.mirror as unknown as { gap: number; wait: () => Promise<void> };
    a.post(COPY, JANO, a.text('prvá')); a.post(COPY, JANO, a.text('druhá'));
    inner.gap = 1500;
    inner.wait = async () => { a.w.clock += 1500; a.set({ write: false }); };
    expect(await a.go(GROUP)).toEqual(['Jano: prvá']);
  });
  test('reactions leave Messenger’s few edits to the author', async () => {
    const a = world({ net: 'whatsapp', to_net: 'messenger' }); await a.go();
    const said = a.post(GROUP, PETER, a.text('o piatej'));
    await a.go();
    let edits = 0;
    for (const key of ['😀', '😁', '😂', '😃', '😄']) { a.post(GROUP, ZUZKA, { 'm.relates_to': { rel_type: 'm.annotation', event_id: said, key } }, 'm.reaction'); edits += (await a.go()).length; }
    expect(edits).toBe(3);
    a.post(GROUP, PETER, { ...a.text('* o šiestej'), 'm.new_content': a.text('o šiestej'), 'm.relates_to': { rel_type: 'm.replace', event_id: said } });
    expect((await a.go())[0]).toStartWith('* Peter: o šiestej');
  });
  test('a joined message has three reaction edits for all its lines', async () => {
    const a = world({ net: 'whatsapp', to_net: 'messenger' }); await a.go();
    const lines = [...Array(7)].map((_, i) => a.post(GROUP, i % 2 ? PETER : ZUZKA, a.text(`veta ${i}`)));
    expect((await a.go()).length).toBe(1);
    let edits = 0;
    for (const id of lines) { a.post(GROUP, ZUZKA, { 'm.relates_to': { rel_type: 'm.annotation', event_id: id, key: '😀' } }, 'm.reaction'); edits += (await a.go()).length; }
    expect(edits).toBe(3);
  });
  test('paused in the pause between two messages: the next copy stays', async () => {
    const a = world(); await a.go();
    const inner = a.mirror as unknown as { gap: number; wait: () => Promise<void> };
    a.post(GROUP, PETER, a.text('raz')); a.post(GROUP, PETER, a.text('dva'));
    a.w.clock += 5000;
    inner.gap = 1500;
    inner.wait = async () => { a.w.clock += 1500; a.set({ status: 'paused' }); };
    expect(await a.go()).toEqual(['Peter: raz']);
  });
  test('an edit made while writing was off never goes, also once it is on again', async () => {
    const a = world(); await a.go(); await a.go(GROUP);
    const said = a.post(COPY, JANO, a.text('o piatej'));
    await a.go(GROUP);
    const edit = (body: string) => a.post(COPY, JANO, { ...a.text(`* ${body}`), 'm.new_content': a.text(body), 'm.relates_to': { rel_type: 'm.replace', event_id: said } });
    edit('o šiestej'); // still waits when writing goes off
    a.set({ write: false });
    edit('o siedmej');
    a.set({ write: true });
    expect(await a.go(GROUP)).toEqual([]);
    edit('o ôsmej');
    expect(await a.go(GROUP)).toEqual(['* Jano: o ôsmej']);
  });
  test('what the mirror sent is never sent back', async () => {
    const a = world(); await a.go();
    a.post(GROUP, ME, { ...a.text('Jano: ahoj'), [MIRROR]: { item: 'one', kind: 'out' } });
    a.post(COPY, ME, { ...a.text('Peter: ahoj'), [MIRROR]: { item: 'one', kind: 'copy' } });
    expect(await a.go()).toEqual([]);
    expect(await a.go(GROUP)).toEqual([]);
  });
  test('the network’s word: a tick once, a refusal is said to both', async () => {
    const a = world(); await a.go();
    const status = (id: string, s: string) => a.post(GROUP, '@messengerbot:weft.test', { status: s, message: 'not logged in', 'm.relates_to': { rel_type: 'm.reference', event_id: id } }, 'com.beeper.message_send_status');
    const say = async (b: string) => { const id = a.post(COPY, JANO, a.text(b)); await a.mirror.work(); const there = a.w.sent.filter((s) => s.room === GROUP).at(-1)!.id; return [id, there] as const; };
    const [one, there] = await say('jeden');
    status(there, 'SUCCESS'); status((await say('dva'))[1], 'SUCCESS');
    await a.mirror.work();
    expect(a.w.reactions.map((r) => (r.content['m.relates_to'] as Json).event_id)).toEqual([one]);
    await a.go();
    status((await say('tri'))[1], 'FAIL_PERMANENT');
    expect((await a.go())[0]).toContain('neprišlo');
    expect(a.mirror.stateOf(a.item).failed[0]).toMatchObject({ why: 'not logged in', out: true });
  });
  test('somebody who has to take an invitation first gets the first message once they are in', async () => {
    const a = world({ announce: true });
    const jano = a.w.people[COPY]![JANO]!;
    delete a.w.people[COPY]![JANO];
    a.post(GROUP, PETER, a.text('ešte ho tu niet'));
    expect(await a.go()).toEqual([]);
    expect(await a.go(GROUP)).toEqual([]);
    expect(a.mirror.stateOf(a.item).left).toBe(true);
    a.w.people[COPY]![JANO] = jano;
    a.post(COPY, JANO, { membership: 'join' }, 'm.room.member', { state_key: JANO });
    const [intro, ...rest] = await a.go();
    expect(intro).toContain('toto je skupina Chata');
    expect(rest).toEqual([]);
    expect((await a.go(GROUP)).length).toBe(1);
    a.post(GROUP, PETER, a.text('vitaj'));
    expect(await a.go()).toEqual(['Peter: vitaj']);
  });
  test('a one-to-one chat: only an answer to a copy or #', async () => {
    const a = world({ kind: 'dm', to_net: 'messenger', net: 'whatsapp' }); await a.go();
    a.post(GROUP, PETER, a.text('piatok?'));
    await a.mirror.work();
    const copy = a.w.sent.at(-1)!;
    expect(copy.content.body).toBe('Peter (Chata): piatok?');
    expect(copy.content.formatted_body).toBeUndefined();
    await a.go();
    a.post(GROUP, ZUZKA, a.text('áno'));
    expect(await a.go()).toEqual(['Zuzana: áno']);
    a.post(COPY, JANO, a.text('čo robíš večer?'));
    a.post(COPY, JANO, a.text('# beriem gril'));
    a.post(COPY, JANO, { ...a.text('môžem'), ...a.answer(copy.id) });
    expect(await a.go(GROUP)).toEqual(['Jano: beriem gril', 'Jano: môžem']);
    a.post(GROUP, PETER, a.text('ok'));
    expect(await a.go()).toEqual(['Peter (Chata): ok']);
  });
});

describe('once, also when things break', () => {
  test('a restart or a dead server never sends twice', async () => {
    const a = world(); await a.go();
    const ev = a.post(GROUP, PETER, a.text('raz'));
    a.w.down = true;
    await expect(a.mirror.work()).rejects.toThrow();
    await Bun.sleep(1);
    a.w.down = false;
    a.restart();
    a.mirror.ingest(new Map([[GROUP, [a.w.events.get(ev)!]]]));
    expect(await a.go()).toEqual(['Peter: raz']);
    a.restart();
    expect(await a.go()).toEqual([]);
  });
  test('a sent message whose answer was lost is the same request again', async () => {
    const a = world(); await a.go();
    a.post(GROUP, PETER, a.text('raz'));
    await a.mirror.work();
    const row = a.mirror.db.query("SELECT * FROM sent WHERE kind = 'copy'").get() as Json;
    a.mirror.db.query('DELETE FROM sent WHERE id = ?').run(row.id as number);
    a.mirror.db.query("INSERT INTO job (item, kind, src, due, batch, data) VALUES ('one', 'copy', ?, 0, 99, ?)").run(row.src as string, JSON.stringify({ ev: { type: 'm.room.message', sender: PETER, content: a.text('raz') } }));
    a.restart();
    await a.mirror.work();
    expect(a.w.sent.filter((s) => s.content.body === 'Peter: raz').length).toBe(1);
  });
  test('messages of one second, read back after an outage, keep their order', async () => {
    const a = world(); await a.go();
    a.w.syncs.push({ next_batch: 's1' }); await a.mirror.sync(0);
    const at = ++a.w.clock;
    for (let i = 0; i < 8; i++) a.w.events.set(`$b${i}`, { event_id: `$b${i}`, type: 'm.room.message', sender: PETER, origin_server_ts: at, content: a.text(`https://x.test/${i}`) });
    a.w.syncs.push({ next_batch: 's2', rooms: { join: { [GROUP]: { timeline: { limited: true, prev_batch: 'p', events: [a.w.events.get('$b7')] } } } } });
    await a.mirror.sync(0);
    expect(await a.go()).toEqual([...Array(8)].map((_, i) => `Peter: https://x.test/${i}`));
  });
  test('after a long outage the oldest are left out and counted', async () => {
    const a = world(); await a.go();
    for (let i = 0; i < 260; i++) a.post(GROUP, PETER, a.text(`https://x.test/${i}`));
    const out = await a.go();
    expect(out[0]).toBe('Staršie správy chýbajú: 160.');
    expect(out.length).toBe(101);
  });
  test('paused copies nothing and says so once; ended says goodbye', async () => {
    const a = world(); await a.go();
    a.set({ status: 'paused' });
    a.post(GROUP, PETER, a.text('tajné'));
    a.post(COPY, JANO, a.text('haló')); a.post(COPY, JANO, a.text('haló?'));
    expect(await a.go()).toEqual(['Skupina sa teraz neprenáša, toto do nej neprišlo.']);
    a.set({ status: 'on', since: a.w.clock + 1 });
    a.post(GROUP, PETER, a.text('späť'));
    expect(await a.go()).toEqual(['Peter: späť']);
    a.set({ status: 'ended' });
    a.post(GROUP, PETER, a.text('po konci'));
    expect(await a.go()).toEqual(['Skupina sa sem už neprenáša.']);
  });
  test('a message the server refuses is given up, shown, and the next ones go', async () => {
    const a = world(); await a.go();
    a.post(GROUP, PETER, a.text('zlá'));
    a.w.refuse = new HttpError(403, { errcode: 'M_FORBIDDEN', error: 'no' });
    await a.mirror.work();
    a.w.refuse = null;
    a.post(GROUP, PETER, a.text('dobrá'));
    expect(await a.go()).toEqual(['Peter: dobrá']);
    expect(a.mirror.stateOf(a.item).failed.length).toBe(1);
  });
});

describe('words', () => {
  test('names: the shortest that is theirs alone', () => {
    expect([...shortNames([['1', 'Peter Malý (WA)'], ['2', 'Peter Novák'], ['3', 'Zuzana *P*'], ['4', '+421 900 123 456'], ['5', 'Eva Malá'], ['6', 'Eva Mráz']]).values()])
      .toEqual(['Peter M.', 'Peter N.', 'Zuzana', '+421 900 123 456', 'Eva Malá', 'Eva Mráz']);
  });
  test('formatting goes only where the network has it, and nobody is pinged', () => {
    const c = { msgtype: 'm.text', body: 'ahoj @everyone', format: 'org.matrix.custom.html', formatted_body: '<b>ahoj</b> <a href="https://matrix.to/#/@x:y">@Peter</a><img src=x onerror=1>' };
    const wa = partsOf('m.room.message', c, 'Eva', styleOf('whatsapp'))[0]!.content;
    expect(wa.formatted_body).toBe('<strong>Eva:</strong> <b>ahoj</b> @Peter');
    const ig = partsOf('m.room.message', c, 'Eva', styleOf('instagram'))[0]!.content;
    expect(ig.formatted_body).toBeUndefined();
    expect(String(ig.body)).not.toContain('@everyone');
  });
  test('a poll, a place and a shared reel in words', () => {
    const wa = styleOf('whatsapp');
    const poll = { msgtype: 'm.text', body: 'x', 'org.matrix.msc3381.poll.start': { question: { 'org.matrix.msc1767.text': 'Kedy?' }, answers: [{ 'org.matrix.msc1767.text': 'piatok' }, { 'org.matrix.msc1767.text': 'sobota' }] } };
    expect(partsOf('m.room.message', poll, 'Eva', wa)[0]!.content.body).toBe('Eva: 📊 Kedy?\n1. piatok\n2. sobota');
    expect(partsOf('m.room.message', { msgtype: 'm.location', body: 'Chata', geo_uri: 'geo:49.1,19.2' }, 'Eva', wa)[0]!.content.body).toBe('Eva: 📍 Chata\nhttps://maps.google.com/?q=49.1,19.2');
    const reel = { msgtype: 'm.image', body: 'https://www.instagram.com/reel/X/?igsh=1', filename: 'r.jpg', url: 'mxc://a/b', external_url: 'https://www.instagram.com/reel/X/?igsh=1' };
    expect(partsOf('m.room.message', reel, 'Eva', wa)[0]!.content.body).toBe('Eva: https://www.instagram.com/reel/X/');
  });
  test('long text in pieces, typos stay quiet, numbers never', () => {
    expect(pieces('aa bb cc dd', 6).join('|')).toBe('aa bb|cc dd');
    const long = partsOf('m.room.message', { msgtype: 'm.text', body: 'slovo '.repeat(400).trim() }, 'Eva', styleOf('instagram'));
    expect(long.length).toBe(3);
    expect(String(long[1]!.content.body)).toStartWith('Eva (2/3): ');
    expect([worthSaying('piatko', 'piatok'), worthSaying('o 17:00', 'o 18:00'), worthSaying('áno', 'áno, prídem')]).toEqual([false, true, true]);
  });
  test('the first message and what the group is told', () => {
    const item = { kind: 'group' as const, net: 'messenger', to_net: 'whatsapp', name: 'Chata', write: false, sign: true, people: [{ id: 'a', name: 'Jano Horský' }] };
    expect(introText(item, Array.from({ length: 18 }, (_, i) => `č${i}`))).toContain('+ 3');
    expect(introText(item, [])).toContain('písať nedá');
    expect(announceText({ ...item, write: true })).toBe('Jano tu nemá účet, správy z tejto skupiny číta na WhatsAppe. Keď sem napíše, správa sa začína menom („Jano:“).');
  });
});

describe('the whole history', () => {
  const AT = 1_800_000_000_000; // 15. 1. 2027 9:00 in Bratislava
  const day = (d: number, h: number, m = 0) => AT + (d * 24 + h) * 3600e3 + m * 60e3;
  /** A group with old messages on the homeserver and older ones in the archive. */
  function old(over: Partial<MirrorItem> = {}, archive: Json[] = [], files: Record<string, number> = {}) {
    const s = { down: false, refuses: 0, asked: [] as string[], uploads: [] as [string, number][], during: () => {} };
    const past = {
      archive: async (path: string) => {
        s.asked.push(path);
        s.during();
        if (s.down) throw new Error('fetch failed');
        const file = /^\/_archive\/media\/(\d+)$/.exec(path);
        if (file) return new Response(files[file[1]!] === 200 ? 'obr' : '', { status: files[file[1]!] ?? 404 });
        const u = new URL(path, 'http://a');
        if (u.searchParams.has('local')) return Response.json({ messages: [] });
        const before = Number(u.searchParams.get('before')), id = u.searchParams.get('id') ?? '';
        const rows = archive.filter((m) => Number(m.ts) < before || (Number(m.ts) === before && id && String(m.id) < id)).sort((x, y) => Number(y.ts) - Number(x.ts) || (String(x.id) < String(y.id) ? 1 : -1));
        return Response.json({ messages: rows.slice(0, 2) }); // two a page, so the paging is tried
      },
      upload: async (data: Uint8Array, _type: string, name: string) => { if (s.refuses) throw new HttpError(s.refuses, {}); s.uploads.push([name, data.length]); return `mxc://weft.test/up${s.uploads.length}`; },
    };
    const a = world({ history: { files: true }, ...over }, { past, pastGap: 0 });
    let n = 0;
    const was = (at: number, sender: string, content: Json, type = 'm.room.message') => {
      const id = `$o${++n}`;
      a.w.events.set(id, { event_id: id, type, sender, origin_server_ts: at, content });
      return id;
    };
    /** Sends all of the history; what came into the copy meanwhile. */
    const all = async () => { const out: Sent[] = []; for (let i = 0; i < 200; i++) { const did = await a.mirror.past!.step(); await a.mirror.work(); out.push(...a.w.sent.splice(0)); if (!did) return out; } throw new Error('the history does not end'); };
    return { ...a, get mirror() { return a.mirror; }, s, was, all };
  }
  const bodies = (list: Sent[]) => list.map((x) => String(x.content.body));

  test('comes oldest first, a day under its date, each message with its time and author', async () => {
    const a = old({}, [
      { id: 'x1', ts: day(-400, 1), sender: 'Peter Malý', me: false, body: 'kto má stan?' },
      { id: 'x2', ts: day(-400, 1, 5), sender: 'Adam', me: true, body: 'ja' },
      { id: 'x3', ts: day(-399, 1), sender: 'Katka Nová', me: false, body: 'beriem sa tiež' }]);
    const q1 = a.was(day(-2, 0, 41), PETER, a.text('ideme v piatok?'));
    a.was(day(-2, 0, 43), ZUZKA, { ...a.text('ja áno'), ...a.answer(q1) });
    a.was(day(-2, 0, 44), ME, { 'm.relates_to': { rel_type: 'm.annotation', event_id: q1, key: '❤️' } }, 'm.reaction');
    a.was(day(-2, 0, 45), ZUZKA, { ...a.text('* ja áno, aj Jano'), 'm.new_content': a.text('ja áno, aj Jano'), 'm.relates_to': { rel_type: 'm.replace', event_id: '$o2' } });
    const [intro] = await a.go();
    expect(intro).toContain('Postupne prídu aj staršie správy');
    const out = await a.all();
    expect(bodies(out)).toEqual([
      'História · štvrtok 11. 12. 2025\n10:00 Peter: kto má stan?\n10:05 Adam: ja',
      'História · piatok 12. 12. 2025\n10:00 Katka: beriem sa tiež',
      'História · streda 13. 1. 2027\n9:41 Peter: ideme v piatok? (❤️ Adam)\n9:43 Zuzana ↩ „ideme v piatok?“: ja áno, aj Jano',
      'To boli všetky staršie správy.']);
    expect(out[0]!.content.formatted_body).toBe('<strong>História · štvrtok 11. 12. 2025</strong><br>10:00 <strong>Peter:</strong> kto má stan?<br>10:05 <strong>Adam:</strong> ja');
    expect((out[0]!.content[MIRROR] as Json).kind).toBe('history');
    expect(a.mirror.stateOf(a.mirror.items.get('one')!).history).toEqual({ total: 5, left: 0, ready: true });
    expect(await a.all()).toEqual([]);
  });
  test('photos and files come by themselves, the archive\'s put on the homeserver first; the rest is only named', async () => {
    const a = old({}, [
      { id: 'x1', ts: day(-9, 0), sender: 'Peter Malý', me: false, body: '[Fotka] chata', files: [{ id: 7, kind: 'image', mime: 'image/jpeg', here: true }, { id: 8, kind: 'image', mime: 'image/jpeg', here: false }] },
      { id: 'x2', ts: day(-9, 1), sender: 'Peter Malý', me: false, body: '[Súbor]', files: [{ id: 9, name: 'mapa.pdf', kind: 'file', mime: 'application/pdf' }] }], { 7: 200, 9: 404 });
    a.was(day(-1, 0), ZUZKA, { msgtype: 'm.image', body: 'img.jpg', url: 'mxc://weft.test/a', info: {} });
    await a.go();
    const out = await a.all();
    expect(out.map((x) => [x.content.msgtype, x.content.body, x.content.url])).toEqual([
      ['m.image', '6. 1. 2027 9:00 Peter: chata', 'mxc://weft.test/up1'],
      ['m.text', 'História · streda 6. 1. 2027\n9:00 Peter: 📷 fotka', undefined],
      ['m.text', 'História · streda 6. 1. 2027\n10:00 Peter: 📎 súbor mapa.pdf', undefined],
      ['m.image', '14. 1. 2027 9:00 Zuzana', 'mxc://weft.test/a'],
      ['m.text', 'To boli všetky staršie správy.', undefined]]);
  });
  test('without files they are only named', async () => {
    const a = old({ history: { files: false } });
    a.was(day(-1, 0), ZUZKA, { msgtype: 'm.image', body: 'pozri', filename: 'img.jpg', url: 'mxc://weft.test/a', info: {} });
    a.was(day(-1, 1), PETER, a.text('krása'));
    await a.go();
    expect(bodies(await a.all())[0]).toBe('História · štvrtok 14. 1. 2027\n9:00 Zuzana: 📷 fotka pozri\n10:00 Peter: krása');
  });
  test('what is written now goes first and nothing is sent twice over a restart', async () => {
    const a = old();
    for (let i = 0; i < 60; i++) a.was(day(-3, 0, i), PETER, a.text(`stará ${i}`));
    await a.go();
    await a.mirror.past!.step(); // gathered
    await a.mirror.past!.step();
    a.post(GROUP, ZUZKA, a.text('novinka'));
    expect(await a.mirror.past!.step()).toBe(false); // the new one first
    await a.mirror.work();
    a.restart();
    const out = bodies([...a.w.sent.splice(0), ...await a.all()]);
    const lines = out.flatMap((b) => b.split('\n')).filter((l) => l.includes('stará'));
    expect(lines.map((l) => l.split('stará ')[1])).toEqual(Array.from({ length: 60 }, (_, i) => String(i)));
    expect(out[1]).toBe('Zuzana: novinka');
  });
  test('a crash after sending sends the same message again, so the copy has it once', async () => {
    const a = old();
    a.was(day(-3, 0), PETER, a.text('prvá'));
    await a.go();
    await a.mirror.past!.step();
    const rows = a.mirror.db.query('SELECT * FROM past').all() as Record<string, string | number | null>[];
    await a.mirror.past!.step();
    for (const x of rows) a.mirror.db.query('INSERT INTO past VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(...Object.values(x)); // as before the deletion was written
    expect(bodies(await a.all()).filter((b) => b.includes('prvá'))).toHaveLength(1);
  });
  test('removed or rewritten in the group while it waits', async () => {
    const a = old();
    const one = a.was(day(-3, 0), PETER, a.text('heslo je 1234')), two = a.was(day(-3, 1), PETER, a.text('o piatej'));
    await a.go();
    await a.mirror.past!.step();
    a.post(GROUP, PETER, {}, 'm.room.redaction', { redacts: one });
    a.post(GROUP, PETER, { ...a.text('* o šiestej'), 'm.new_content': a.text('o šiestej'), 'm.relates_to': { rel_type: 'm.replace', event_id: two } });
    expect(bodies(await a.all())[0]).toBe('História · utorok 12. 1. 2027\n10:00 Peter: o šiestej');
  });
  test('rewritten or removed in the moment the history begins', async () => {
    const a = old();
    const [one, two, three] = ['heslo je 1234', 'o piatej', 'v stredu'].map((t, i) => a.was(day(-3, i), PETER, a.text(t))) as [string, string, string];
    const rewrite = (to: string, text: string) => ({ ...a.text(`* ${text}`), 'm.new_content': a.text(text), 'm.relates_to': { rel_type: 'm.replace', event_id: to } });
    a.was(AT, PETER, rewrite(two, 'o šiestej')); // the very millisecond the copy began
    await a.go();
    let once = 0;
    a.s.during = () => { // the homeserver is read already, nothing is kept yet
      if (once++) return;
      a.post(GROUP, PETER, {}, 'm.room.redaction', { redacts: one });
      a.post(GROUP, PETER, rewrite(three, 'v piatok'));
    };
    expect(bodies(await a.all())[0]).toBe('História · utorok 12. 1. 2027\n10:00 Peter: o šiestej\n11:00 Peter: v piatok');
  });
  test('waits while it is held, paused or the archive is away; the end of the copy ends it', async () => {
    const a = old();
    a.was(day(-3, 0), PETER, a.text('prvá'));
    await a.go();
    a.set({ history: { files: true, stop: true } });
    expect(await a.all()).toEqual([]);
    a.set({ history: { files: true }, status: 'paused' });
    expect(await a.all()).toEqual([]);
    a.set({ status: 'on' });
    a.s.down = true;
    await expect(a.mirror.past!.step()).rejects.toThrow('fetch failed');
    a.post(GROUP, ZUZKA, a.text('novinka'));
    expect(await a.go()).toEqual(['Zuzana: novinka']); // what is written now goes on
    a.s.down = false;
    expect(await a.mirror.past!.step()).toBe(true);
    a.set({ status: 'ended' });
    expect(bodies(await a.all())).toEqual(['Skupina sa sem už neprenáša.']);
    expect(a.mirror.db.query('SELECT count(*) n FROM past').get()).toEqual({ n: 0 });
  });
  test('rewritten while the copy is paused: it goes as it reads later', async () => {
    const a = old();
    const one = a.was(day(-3, 0), PETER, a.text('o piatej'));
    await a.go();
    await a.mirror.past!.step();
    a.set({ status: 'paused' });
    a.post(GROUP, PETER, { ...a.text('* o šiestej'), 'm.new_content': a.text('o šiestej'), 'm.relates_to': { rel_type: 'm.replace', event_id: one } });
    a.set({ status: 'on' });
    expect(bodies(await a.all())[0]).toBe('História · utorok 12. 1. 2027\n9:00 Peter: o šiestej');
  });
  test('a copy he is no longer in does not hold the history of another one, and goes on once he is back', async () => {
    const a = old();
    a.was(day(-3, 0), PETER, a.text('prvá'));
    const two = '!copy2:weft.test';
    a.w.people[two] = a.w.people[COPY]!;
    a.mirror.take({ items: [{ ...a.item }, { ...a.item, id: 'two', to_room: two }] });
    await a.mirror.work();
    a.w.sent.length = 0;
    let back = false;
    a.w.refuses = (room) => (room === COPY && !back ? 403 : 0);
    const run = async () => { for (let i = 0; i < 20; i++) { await a.mirror.past!.step().catch(() => {}); await a.mirror.work(); a.w.clock += 1000; } };
    await run();
    expect(a.w.sent.map((x) => [x.room, x.content.body])).toEqual([[two, 'História · utorok 12. 1. 2027\n9:00 Peter: prvá'], [two, 'To boli všetky staršie správy.']]);
    back = true;
    a.w.clock += 5 * 60e3;
    await run();
    expect(a.w.sent.slice(2).map((x) => [x.room, x.content.body])).toEqual([[COPY, 'História · utorok 12. 1. 2027\n9:00 Peter: prvá'], [COPY, 'To boli všetky staršie správy.']]);
  });
  test('a refused message takes none of the others with it, and the count says so', async () => {
    const a = old();
    for (let i = 0; i < 5; i++) a.was(day(-3, 0, i), PETER, a.text(`správa ${i}`));
    await a.go();
    a.w.refuses = (_room, body) => (body.includes('správa 3') ? 400 : 0);
    const out = bodies(await a.all()).join('\n');
    expect([...out.matchAll(/správa (\d)/g)].map((x) => x[1])).toEqual(['0', '1', '2', '4']);
    expect(a.mirror.stateOf(a.mirror.items.get('one')!).history).toEqual({ total: 5, left: 0, ready: true, lost: 1 });
  });
  describe('sent, but the answer was lost', () => {
    const rewrite = (a: ReturnType<typeof old>, to: string, text: string) => a.post(GROUP, PETER, { ...a.text(`* ${text}`), 'm.new_content': a.text(text), 'm.relates_to': { rel_type: 'm.replace', event_id: to } });
    const remove = (a: ReturnType<typeof old>, id: string) => a.post(GROUP, PETER, {}, 'm.room.redaction', { redacts: id });
    /** What stands in the copy at the end, without the first message and the last one. */
    const copy = (a: ReturnType<typeof old>) => a.w.all.filter((x) => x.room === COPY && !a.w.redacted.includes(x.id)).map((x) => String(x.content.body)).slice(1, -1);
    /** The answer to the `nth` message of the history is lost, then `then` happens. */
    const lost = async (a: ReturnType<typeof old>, then: () => void, nth = 1) => {
      await a.go();
      await a.mirror.past!.step();
      for (let i = 1; i < nth; i++) await a.mirror.past!.step();
      a.w.lose = true;
      await expect(a.mirror.past!.step()).rejects.toThrow('lost');
      then();
      a.restart();
      a.mirror.take({ items: [{ ...a.item }] });
      a.w.clock += 5000;
      await a.all();
      return copy(a);
    };
    const T0 = 'História · utorok 12. 1. 2027\n';
    test('nothing changed: it comes once', async () => {
      const a = old(); a.was(day(-3, 0), PETER, a.text('prvá'));
      expect(await lost(a, () => {})).toEqual([`${T0}9:00 Peter: prvá`]);
      expect(a.w.redacted).toEqual([]);
    });
    test('a part of it removed and rewritten', async () => {
      const a = old(); const [one, two] = ['heslo je 1234', 'o piatej', 'v stredu'].map((t, i) => a.was(day(-3, 0, i), PETER, a.text(t))) as [string, string];
      expect(await lost(a, () => { remove(a, one); rewrite(a, two, 'o šiestej'); })).toEqual([`${T0}9:01 Peter: o šiestej\n9:02 Peter: v stredu`]);
    });
    test('all of it removed', async () => {
      const a = old(); const ids = ['heslo', 'je 1234'].map((t, i) => a.was(day(-3, 0, i), PETER, a.text(t)));
      a.was(day(-2, 0), PETER, a.text('ďalšia'));
      expect(await lost(a, () => { for (const id of ids) remove(a, id); })).toEqual(['História · streda 13. 1. 2027\n9:00 Peter: ďalšia']);
    });
    test('a photo removed, or its words rewritten', async () => {
      for (const gone of [true, false]) {
        const a = old(); const photo = a.was(day(-3, 0), PETER, { msgtype: 'm.image', filename: 'a.jpg', body: 'o piatej', url: 'mxc://weft.test/a', info: {} });
        a.was(day(-2, 0), PETER, a.text('ďalšia'));
        const got = await lost(a, () => { if (gone) remove(a, photo); else rewrite(a, photo, 'o šiestej'); });
        if (!gone) expect(a.w.all.filter((x) => x.content.url === 'mxc://weft.test/a' && !a.w.redacted.includes(x.id)).map((x) => x.content.msgtype)).toEqual(['m.image']);
        expect(got).toEqual([...(gone ? [] : ['12. 1. 2027 9:00 Peter: o šiestej']), 'História · streda 13. 1. 2027\n9:00 Peter: ďalšia']);
      }
    });
    test('a long one in pieces removed, or made short; a short one made long', async () => {
      const long = 'slovo '.repeat(400).trim();
      const a = old({ to_net: 'instagram' }); const one = a.was(day(-3, 0), PETER, a.text(long));
      expect(await lost(a, () => remove(a, one))).toEqual([]);
      const b = old({ to_net: 'instagram' }); const two = b.was(day(-3, 0), PETER, b.text(long));
      expect(await lost(b, () => rewrite(b, two, 'krátko'))).toEqual([`${T0}9:00 Peter: krátko`]);
      const c = old({ to_net: 'instagram' }); const three = c.was(day(-3, 0), PETER, c.text('krátko'));
      const got = await lost(c, () => rewrite(c, three, long));
      expect(got.length).toBeGreaterThan(2);
      expect(got.join(' ').match(/slovo/g)).toHaveLength(400);
      expect(got.join(' ')).not.toContain('krátko');
    });
  });
  test('an archive that is away only delays its photo; an answer to the photo answers nothing in the group', async () => {
    const a = old({}, [{ id: 'x1', ts: day(-9, 0), sender: 'Peter Malý', me: false, body: '[Fotka]', files: [{ id: 7, kind: 'image', mime: 'image/jpeg', here: true }] }], { 7: 200 });
    await a.go();
    await a.mirror.past!.step();
    a.s.down = true;
    for (let i = 0; i < 30; i++) { await a.mirror.past!.step().catch(() => {}); a.w.clock += 60e3; }
    expect(a.w.sent).toEqual([]);
    a.s.down = false;
    a.w.clock += 5 * 60e3;
    const [photo] = await a.all();
    expect([photo!.content.msgtype, photo!.content.url]).toEqual(['m.image', 'mxc://weft.test/up1']);
    a.post(COPY, JANO, { ...a.text('pekná'), ...a.answer(photo!.id) });
    await a.mirror.work();
    expect(a.w.sent.find((x) => x.room === GROUP)!.content['m.relates_to']).toBeUndefined();
  });
  test('a photo waits while the archive or the homeserver says not now', async () => {
    const photo = [{ id: 'x1', ts: day(-9, 0), sender: 'Peter Malý', me: false, body: '[Fotka]', files: [{ id: 7, kind: 'image', mime: 'image/jpeg', here: true }] }];
    for (const status of [401, 429, 502, 503, 504]) for (const at of ['archive', 'upload']) {
      const files: Record<string, number> = { 7: at === 'archive' ? status : 200 };
      const a = old({}, photo, files);
      if (at === 'upload') a.s.refuses = status;
      await a.go();
      await a.mirror.past!.step();
      for (let i = 0; i < 12; i++) { await a.mirror.past!.step().catch(() => {}); a.w.clock += 5 * 60e3; }
      expect([at, status, a.w.sent.length]).toEqual([at, status, 0]);
      files[7] = 200; a.s.refuses = 0;
      expect((await a.all())[0]!.content.msgtype).toBe('m.image');
    }
    // One the homeserver does not want at all is named.
    const a = old({}, photo, { 7: 200 });
    a.s.refuses = 413;
    await a.go();
    expect(bodies(await a.all())[0]).toContain('9:00 Peter: 📷 fotka');
  });
  test('a photo stays a photo when only its words are rewritten: before it is gathered, while it waits, and one written now', async () => {
    const photo = { msgtype: 'm.image', filename: 'a.jpg', body: 'o piatej', url: 'mxc://weft.test/a', info: {} };
    const fix = (a: ReturnType<typeof old>, id: string): Json => ({ ...a.text('* o šiestej'), 'm.new_content': a.text('o šiestej'), 'm.relates_to': { rel_type: 'm.replace', event_id: id } });
    const a = old();
    const one = a.was(day(-3, 0), PETER, photo), two = a.was(day(-2, 0), PETER, photo);
    a.was(day(-1, 0), PETER, fix(a, one));
    await a.go();
    await a.mirror.past!.step();
    a.post(GROUP, PETER, fix(a, two));
    const out = await a.all();
    const now = a.post(GROUP, PETER, photo);
    a.post(GROUP, PETER, fix(a, now));
    await a.mirror.work();
    expect([...out.slice(0, 2), a.w.sent.at(-1)!].map((x) => [x.content.msgtype, x.content.url, x.content.body])).toEqual([
      ['m.image', 'mxc://weft.test/a', '12. 1. 2027 9:00 Peter: o šiestej'], ['m.image', 'mxc://weft.test/a', '13. 1. 2027 9:00 Peter: o šiestej'], ['m.image', 'mxc://weft.test/a', 'Peter: o šiestej']]);
  });
  test('files turned on while one only named is on its way', async () => {
    const a = old({ history: { files: false } }, [{ id: 'x1', ts: day(-9, 0), sender: 'Peter Malý', me: false, body: '[Fotka]', files: [{ id: 7, kind: 'image', mime: 'image/jpeg', here: true }] }], { 7: 200 });
    a.was(day(-3, 0), PETER, a.text('prvá'));
    await a.go();
    await a.mirror.past!.step();
    a.w.down = true;
    await expect(a.mirror.past!.step()).rejects.toThrow();
    a.w.down = false;
    a.w.clock += 5000;
    a.set({ history: { files: true } });
    expect(bodies(await a.all())).toEqual(['História · streda 6. 1. 2027\n9:00 Peter: 📷 fotka', 'História · utorok 12. 1. 2027\n9:00 Peter: prvá', 'To boli všetky staršie správy.']);
  });
  test('a later piece the server refuses takes the earlier ones back', async () => {
    const a = old({ to_net: 'instagram' });
    a.was(day(-3, 0), PETER, a.text(`${'slovo '.repeat(400)}koniec`));
    a.was(day(-2, 0), PETER, a.text('ďalšia'));
    a.w.refuses = (room, body) => (room === COPY && body.includes('koniec') ? 400 : 0);
    await a.go();
    await a.all();
    const stands = a.w.all.filter((x) => x.room === COPY && !a.w.redacted.includes(x.id)).map((x) => String(x.content.body));
    expect(stands.join(' ')).not.toContain('slovo');
    expect(stands.join(' ')).toContain('ďalšia');
    expect(a.mirror.stateOf(a.mirror.items.get('one')!).history!.lost).toBe(1);
  });
  test('two Peters are told apart, also one who left and one only the archive knows', async () => {
    const a = old({}, [{ id: 'x1', ts: day(-9, 0), sender: 'Peter Hruška', me: false, body: 'z archívu' }]);
    a.was(day(-3, 0), '@left:weft.test', a.text('odišiel'));
    a.was(day(-3, 1), PETER, a.text('som tu'));
    await a.go();
    expect(bodies(await a.all()).slice(0, 2)).toEqual(['História · streda 6. 1. 2027\n9:00 Peter H.: z archívu', 'História · utorok 12. 1. 2027\n9:00 Peter K.: odišiel\n10:00 Peter M.: som tu']);
  });
  test('never asked for, never sent; asked for later, only what was before the copy', async () => {
    const a = old({ history: undefined });
    a.was(day(-3, 0), PETER, a.text('prvá'));
    await a.go();
    a.post(GROUP, ZUZKA, a.text('novinka'));
    expect(bodies(await a.all())).toEqual(['Zuzana: novinka']);
    expect(a.s.asked).toEqual([]);
    a.set({ history: { files: true } });
    expect(bodies(await a.all())).toEqual(['História · utorok 12. 1. 2027\n9:00 Peter: prvá', 'To boli všetky staršie správy.']);
  });
  test('no more than a day\'s share goes, the rest the next day', async () => {
    const a = old();
    for (let d = 5; d > 0; d--) a.was(day(-d, 0), PETER, a.text(`deň ${d}`));
    await a.go();
    const sender = a.mirror.past! as unknown as { day: number };
    sender.day = 2;
    expect((await a.all()).length).toBe(2);
    expect(a.mirror.stateOf(a.mirror.items.get('one')!).history).toMatchObject({ left: 3, tomorrow: true });
    a.w.clock += 864e5;
    expect((await a.all()).length).toBe(2);
  });
  test('their answer to the history goes into the group without answering anything there', async () => {
    const a = old();
    a.was(day(-3, 0), PETER, a.text('prvá'));
    await a.go();
    const [block] = await a.all();
    a.post(COPY, JANO, { ...a.text('to si pamätám'), ...a.answer(block!.id) });
    await a.mirror.work();
    const there = a.w.sent.find((x) => x.room === GROUP)!;
    expect([there.content.body, there.content['m.relates_to']]).toEqual(['Jano: to si pamätám', undefined]);
  });
  test('a message longer than the network takes comes in pieces under its date', async () => {
    const a = old({ to_net: 'instagram' });
    a.was(day(-3, 0), PETER, a.text('slovo '.repeat(400)));
    await a.go();
    const out = bodies(await a.all()).slice(0, -1);
    expect(out.length).toBeGreaterThan(2);
    expect(out.every((b) => b.length <= 950 && b.startsWith('História · utorok 12. 1. 2027\n'))).toBe(true);
  });
});

describe('how far they read, shown to the group', () => {
  const EVA = '@whatsapp_2:weft.test';
  function eyed(over: Partial<MirrorItem> = {}, more = false, opts: MirrorOptions = {}) {
    const a = world({ seen: true, ...(more ? { people: [{ id: JANO, name: 'Jano Horský' }, { id: EVA, name: 'Eva Dubová' }] } : {}), ...over }, { eye: 1000, ...opts });
    if (more) a.w.people[COPY]![EVA] = { display_name: 'Eva Dubová (WA)' };
    /** What Karchi's signs stand on in the group: the message's text with the sign. */
    const signs = () => a.w.reactions.filter((x) => x.room === GROUP && (x.content[MIRROR] as Json)?.kind === 'eye' && !a.w.redacted.includes(x.id))
      .map((x) => { const r = x.content['m.relates_to'] as Json; return `${a.w.events.get(String(r.event_id))?.content.body} ${r.key}`; }).sort();
    const settle = async () => { for (let i = 0; i < 5; i++) { a.w.clock += 5000; await a.mirror.work(); } };
    const copyOf = (body: string) => a.w.all.find((x) => x.room === COPY && String(x.content.body).includes(body))!.id;
    const read = (who: string, body: string) => a.mirror.receipts(COPY, { [copyOf(body)]: { 'm.read': { [who]: { ts: a.w.clock } } } });
    const told = (room: string) => a.w.all.filter((x) => x.room === room && x.type === 'm.room.message' && !a.w.redacted.includes(x.id)).map((x) => String((x.content['m.new_content'] as Json ?? x.content).body));
    return { ...a, get mirror() { return a.mirror; }, signs, settle, read, copyOf, told };
  }
  const three = async (a: ReturnType<typeof eyed>) => { for (const t of ['prvá', 'druhá', 'tretia']) { a.post(GROUP, PETER, a.text(t)); await a.settle(); } };

  test('the eye stands on the newest message they read and moves on; the group and they are told what it is', async () => {
    const a = eyed(); await a.settle(); await three(a);
    expect(a.signs()).toEqual([]);
    a.read(JANO, 'druhá'); await a.settle();
    expect(a.signs()).toEqual(['druhá 👁️']);
    a.read(JANO, 'prvá'); await a.settle(); // never back
    expect(a.signs()).toEqual(['druhá 👁️']);
    a.read(JANO, 'tretia'); await a.settle();
    expect(a.signs()).toEqual(['tretia 👁️']);
    expect(a.told(GROUP)).toEqual(['👁️ na správe = Jano ju má prečítanú, aj všetko nad ňou. Reakciu dávam ja, lebo Jano tu nemá účet.']);
    expect(a.told(COPY).filter((x) => x.includes('/znak'))).toHaveLength(1);
    expect(a.mirror.stateOf(a.mirror.items.get('one')!).signs).toEqual([{ name: 'Jano', sign: '👁️' }]);
    a.restart(); await a.settle();
    expect(a.signs()).toEqual(['tretia 👁️']);
    expect(a.told(GROUP)).toHaveLength(1);
  });
  test('it moves at most once a while, however fast they read', async () => {
    const a = world({ seen: true }, { eye: 15_000 }); await a.mirror.work();
    a.w.clock += 20_000; await a.mirror.work();
    for (let i = 0; i < 10; i++) {
      a.post(GROUP, PETER, a.text(`správa ${i}`)); await a.mirror.work();
      a.mirror.receipts(COPY, { [a.w.sent.findLast((x) => x.room === COPY)!.id]: { 'm.read': { [JANO]: { ts: a.w.clock } } } });
      a.w.clock += 1000; await a.mirror.work();
    }
    expect(a.w.reactions.length).toBeLessThanOrEqual(2);
  });
  test('what they write or react says they read it, without any receipt', async () => {
    const a = eyed({ write: true }); await a.settle(); await three(a);
    a.post(COPY, JANO, { 'm.relates_to': { rel_type: 'm.annotation', event_id: a.copyOf('prvá'), key: '😂' } }, 'm.reaction'); await a.settle();
    expect(a.signs()).toEqual(['prvá 👁️']);
    a.post(COPY, JANO, a.text('idem')); await a.settle();
    expect(a.signs()).toEqual(['tretia 👁️']);
  });
  test('two people: a sign each, one shared on the same message, and everybody once on Discord', async () => {
    const a = eyed({}, true); await a.settle(); await three(a);
    a.read(JANO, 'druhá'); a.read(EVA, 'tretia'); await a.settle();
    expect(a.signs()).toEqual(['druhá 👁️', 'tretia 🦊']);
    a.read(JANO, 'tretia'); await a.settle();
    expect(a.signs()).toEqual(['tretia 👀']);
    expect(a.told(GROUP).at(-1)).toContain('👁️ Jano, 🦊 Eva');
    expect(a.told(GROUP).at(-1)).toContain('👀 = viacerí naraz');
    const b = eyed({ net: 'discord' }, true); await b.settle(); await three(b);
    b.read(JANO, 'tretia'); b.read(EVA, 'tretia'); await b.settle();
    expect(b.signs()).toEqual(['tretia 👁️', 'tretia 🦊']);
    expect(b.told(GROUP).at(-1)).not.toContain('👀');
  });
  test('/znak changes the sign: in the group at once, its legend too, and the group never reads the command', async () => {
    const a = eyed({ write: true }, true); await a.settle(); await three(a);
    a.read(JANO, 'druhá'); await a.settle();
    for (let i = 0; i < 4; i++) a.post(GROUP, PETER, { 'm.relates_to': { rel_type: 'm.annotation', event_id: '$e1', key: '😂' } }, 'm.reaction');
    const say = async (body: string, who = JANO) => { a.post(COPY, who, a.text(body)); await a.settle(); return a.told(COPY).at(-1)!; };
    expect(await say('/znak 🐢')).toBe('Tvoj znak v skupine je odteraz 🐢.');
    expect(a.signs()).toEqual(['tretia 🐢']);
    expect(a.told(GROUP).at(-1)).toContain('🐢 Jano, 🦊 Eva');
    expect(await say('/znak 😂')).toContain('Skupina ním často reaguje, takže sa môže pliesť. Lepší je 👁️');
    expect(await say('/znak 🦊')).toContain('🦊 už má Eva');
    for (const t of ['/znak 🦉 dík', '/znak🦉', '/ZNAK: 🦉.', '/znak 🦉🐼']) expect(await say(t)).toBe('Tvoj znak v skupine je odteraz 🦉.');
    expect(await say('/znak 😂')).toContain('Lepší je');
    expect(await say('/znak ahoj')).toContain('patrí jedno emoji');
    expect(await say('/znak 👀')).toContain('patrí jedno emoji');
    expect(await say('/znak')).toContain('Tvoj znak v skupine je 😂');
    expect(a.told(GROUP).some((x) => x.includes('/znak'))).toBe(false);
    // There and back within the time a message can be changed: the legend follows.
    await say('/znak 🐼'); await say('/znak 🐝'); await say('/znak 🐼');
    expect([a.signs(), a.told(GROUP).at(-1)]).toEqual([['tretia 🐼'], expect.stringContaining('🐼 Jano')]);
    // Too late to change the legend: it is said again.
    const before = a.w.all.filter((x) => x.room === GROUP && x.type === 'm.room.message' && !x.content['m.relates_to']).length;
    a.w.clock += 20 * 60e3;
    await say('/znak 🦉');
    expect(a.w.all.filter((x) => x.room === GROUP && x.type === 'm.room.message' && !x.content['m.relates_to']).length).toBe(before + 1);
  });
  test('Karchi\'s own reaction is never replaced', async () => {
    const a = eyed(); await a.settle(); await three(a);
    a.read(JANO, 'tretia'); await a.settle();
    const id = [...a.w.events.values()].find((e) => e.content.body === 'tretia')!.event_id;
    const own = a.post(GROUP, ME, { 'm.relates_to': { rel_type: 'm.annotation', event_id: id, key: '❤️' } }, 'm.reaction'); await a.settle();
    expect(a.signs()).toEqual(['druhá 👁️']);
    a.post(GROUP, ME, {}, 'm.room.redaction', { redacts: own }); a.post(GROUP, PETER, a.text('štvrtá')); await a.settle();
    a.read(JANO, 'štvrtá'); await a.settle();
    expect(a.signs()).toEqual(['štvrtá 👁️']);
  });
  test('nor one from before the service noted them', async () => {
    const a = eyed({ seen: false }); await a.settle(); await three(a);
    const id = [...a.w.events.values()].find((e) => e.content.body === 'tretia')!.event_id;
    a.post(GROUP, ME, { 'm.relates_to': { rel_type: 'm.annotation', event_id: id, key: '❤️' } }, 'm.reaction'); await a.settle();
    a.mirror.db.exec('DELETE FROM eye_own');
    a.set({ seen: true }); await a.settle();
    a.read(JANO, 'tretia'); await a.settle();
    expect(a.signs()).toEqual(['druhá 👁️']);
  });
  test('turned off, ended or deleted: no sign stays; off from the start nothing is said', async () => {
    for (const patch of [{ seen: false }, { status: 'ended' as const }]) {
      const a = eyed(); await a.settle(); await three(a);
      a.read(JANO, 'tretia'); await a.settle();
      a.set(patch); await a.settle();
      expect(a.signs()).toEqual([]);
    }
    const a = eyed(); await a.settle(); await three(a);
    a.read(JANO, 'tretia'); await a.settle();
    a.mirror.take({ items: [] }); await a.settle();
    expect(a.signs()).toEqual([]);
    const b = eyed({ seen: false, write: true }); await b.settle(); await three(b);
    b.read(JANO, 'tretia'); await b.settle();
    expect([b.signs(), b.told(GROUP)]).toEqual([[], []]);
  });
  test('a lost answer or a server that is away leaves one sign', async () => {
    const a = eyed(); await a.settle(); await three(a);
    a.read(JANO, 'druhá');
    a.w.lose = true;
    let lost = 0;
    for (let i = 0; i < 5; i++) { a.w.clock += 5000; await a.mirror.work().catch(() => { lost++; a.restart(); }); }
    expect(lost).toBe(1);
    expect(a.signs()).toEqual(['druhá 👁️']);
    a.w.down = true; a.read(JANO, 'tretia');
    for (let i = 0; i < 3; i++) { a.w.clock += 5000; await a.mirror.work().catch(() => lost++); }
    expect(lost).toBeGreaterThan(1);
    a.w.down = false; await a.settle();
    expect(a.signs()).toEqual(['tretia 👁️']);
  });
  /** Works until the eye's own reaction went out and its answer was lost. */
  const loseEye = async (a: ReturnType<typeof eyed>) => {
    a.w.lose = true;
    for (let i = 0; i < 6 && a.w.lose; i++) { a.w.clock += 5000; await a.mirror.work().catch(() => {}); }
    expect(a.signs()).toEqual(['druhá 👁️']);
  };
  test('a reaction whose answer was lost never stays behind: they read on, it is turned off, the copy ends', async () => {
    for (const then of ['read', 'off', 'ended', 'deleted', 'restart']) {
      const a = eyed(); await a.settle(); await three(a);
      a.read(JANO, 'druhá'); await loseEye(a);
      if (then === 'restart') a.restart();
      if (then === 'read' || then === 'restart') a.read(JANO, 'tretia');
      if (then === 'off') a.set({ seen: false });
      if (then === 'ended') a.set({ status: 'ended' });
      if (then === 'deleted') a.mirror.take({ items: [] });
      await a.settle();
      expect([then, a.signs()]).toEqual([then, then === 'read' || then === 'restart' ? ['tretia 👁️'] : []]);
    }
  });
  /** What happens in the pause right before the eye goes out. */
  const inThePause = async (change: (a: ReturnType<typeof eyed>) => void, first = '') => {
    let hook: (() => void) | null = null;
    const a: ReturnType<typeof eyed> = eyed({}, false, { gap: 1500, wait: async (ms) => { a.w.clock += ms; const h = hook; hook = null; h?.(); } });
    await a.settle(); await three(a);
    if (first) { a.read(JANO, first); await a.settle(); }
    a.read(JANO, 'tretia'); await a.mirror.work(); a.w.clock += 5000;
    (a.mirror as unknown as { lastSend: Map<string, number> }).lastSend.set(GROUP, a.w.clock);
    hook = () => change(a);
    await a.mirror.work();
    expect(hook).toBeNull();
    await a.settle();
    return a;
  };
  const love = (a: ReturnType<typeof eyed>, body: string, key = '❤️') => a.post(GROUP, ME, { 'm.relates_to': { rel_type: 'm.annotation', event_id: [...a.w.events.values()].find((e) => e.content.body === body)!.event_id, key } }, 'm.reaction');
  test('turned off, ended, deleted or reacted by Karchi himself in the pause before it goes', async () => {
    for (const change of [(a) => a.set({ seen: false }), (a) => a.set({ status: 'ended' }), (a) => a.mirror.take({ items: [] })] as ((a: ReturnType<typeof eyed>) => void)[]) expect((await inThePause(change, 'druhá')).signs()).toEqual([]);
    const a = await inThePause((x) => { love(x, 'tretia'); });
    expect(a.signs()).toEqual(['druhá 👁️']);
    expect(a.w.reactions.filter((x) => x.room === GROUP)).toHaveLength(1);
  });
  test('paused, it shows nothing and says nothing; their sign and the eye come back with it', async () => {
    const a = eyed(); await a.settle(); await three(a); a.read(JANO, 'druhá'); await a.settle();
    a.set({ status: 'paused' }); await a.settle();
    expect(a.signs()).toEqual([]);
    const said = a.told(GROUP);
    a.post(COPY, JANO, a.text('/znak 🦊')); a.read(JANO, 'tretia'); await a.settle();
    expect([a.signs(), a.told(GROUP)]).toEqual([[], said]);
    a.set({ status: 'on' }); await a.settle();
    expect(a.signs()).toEqual(['tretia 🦊']);
    expect(a.told(GROUP).at(-1)).toStartWith('🦊 na správe = Jano');
    a.set({ status: 'paused' }); await a.settle(); const now = a.told(GROUP).length; a.set({ status: 'on' }); await a.settle();
    expect([a.signs(), a.told(GROUP).length]).toEqual([['tretia 🦊'], now]);
    const b = eyed({ seen: false }); await b.settle(); await three(b); b.set({ status: 'paused', seen: true }); b.read(JANO, 'tretia'); await b.settle();
    expect([b.signs(), b.told(GROUP)]).toEqual([[], []]);
  });
  test('two copies of one group, the first paused: the second one is shown and explained', async () => {
    const COPY2 = '!copy2:weft.test';
    const a = eyed(); await a.settle(); await three(a); a.read(JANO, 'tretia'); await a.settle(); a.set({ status: 'paused' });
    a.w.people[COPY2] = { [ME]: { display_name: 'Adam Vrba' }, [EVA]: { display_name: 'Eva Dubová' } };
    const two: MirrorItem = { ...a.item, id: 'two', to_room: COPY2, people: [{ id: EVA, name: 'Eva Dubová' }], at: a.w.clock, status: 'on' };
    a.mirror.take({ items: [{ ...a.item }, two] }); a.post(GROUP, PETER, a.text('štvrtá')); await a.settle();
    a.mirror.receipts(COPY2, { [a.w.all.find((x) => x.room === COPY2 && String(x.content.body).includes('štvrtá'))!.id]: { 'm.read': { [EVA]: {} } } }); await a.settle();
    expect(a.signs()).toEqual(['štvrtá 🦊']);
    expect(a.told(GROUP).at(-1)).toStartWith('🦊 na správe = Eva');
    expect(a.told(COPY2).filter((x) => x.includes('/znak'))).toHaveLength(1);
  });
  test('the message under the eye is removed: it steps back; on Discord it never joins his own same reaction', async () => {
    const a = eyed(); await a.settle(); await three(a); a.read(JANO, 'tretia'); await a.settle();
    const id = [...a.w.events.values()].find((e) => e.content.body === 'tretia')!.event_id;
    a.post(GROUP, PETER, {}, 'm.room.redaction', { redacts: id }); await a.settle();
    expect(a.signs()).toEqual(['druhá 👁️']);
    const b = eyed({ net: 'discord' }); await b.settle(); await three(b); love(b, 'druhá'); love(b, 'tretia', '👁'); b.read(JANO, 'tretia'); await b.settle();
    expect(b.signs()).toEqual(['druhá 👁️']);
  });
  test('one sign never stands for two, a lost answer of taking it away leaves no gap, his reaction that replaced it steps it back', async () => {
    const COPY2 = '!copy2:weft.test';
    const a = eyed(); a.w.people[COPY2] = { [ME]: { display_name: 'Adam Vrba' }, [EVA]: { display_name: 'Eva Dubová' } };
    const two: MirrorItem = { ...a.item, id: 'two', to_room: COPY2, people: [{ id: EVA, name: 'Eva Dubová' }] };
    const both = (seen: boolean) => a.mirror.take({ items: [{ ...a.item, seen }, two] });
    both(true); await a.settle(); both(false); await a.settle();
    a.post(COPY2, EVA, a.text('/znak 👁️')); await a.settle(); both(true); await a.settle();
    const signs = ['one', 'two'].map((id) => a.mirror.stateOf(a.mirror.items.get(id)!).signs![0]!.sign);
    expect(new Set(signs).size).toBe(2);
    for (const s of signs) expect(a.told(GROUP).at(-1)).toContain(s);

    const b = eyed(); await b.settle(); await three(b); b.read(JANO, 'tretia'); await b.settle();
    b.set({ seen: false });
    const m = b.mirror as unknown as { call: Call }, call = m.call; let lost = false;
    m.call = async (method, path, ...rest) => { const r = await call(method, path, ...rest); if (!lost && path.includes('/redact/')) { lost = true; throw new Error('the answer was lost'); } return r; };
    b.w.clock += 5000; await b.mirror.work().catch(() => {}); expect(lost).toBe(true);
    b.set({ seen: true }); await b.settle();
    expect(b.signs()).toEqual(['tretia 👁️']);

    const c = eyed(); await c.settle(); await three(c); c.read(JANO, 'tretia'); await c.settle();
    const eye = c.w.reactions.findLast((x) => x.room === GROUP)!.id; c.w.redacted.push(eye);
    c.post(GROUP, ME, {}, 'm.room.redaction', { redacts: eye }); love(c, 'tretia'); await c.settle();
    expect(c.signs()).toEqual(['druhá 👁️']);
  });
  test('a chat Karchi left holds up nobody else', async () => {
    for (const room of [COPY, GROUP]) {
      const a = eyed(); await a.settle(); await three(a); a.read(JANO, 'druhá'); await a.settle();
      const m = a.mirror as unknown as { call: Call }, call = m.call;
      m.call = async (method, path, ...rest) => { if (decodeURIComponent(path).includes(`/rooms/${room}/`)) throw new HttpError(403, { errcode: 'M_FORBIDDEN' }); return call(method, path, ...rest); };
      a.read(JANO, 'tretia');
      for (let i = 0; i < 10; i++) { a.w.clock += 11 * 60e3; await a.mirror.work(); }
      a.set({ seen: false }); a.w.clock += 60e3; await a.mirror.work();
    }
  });
});

describe('who of the group read what, shown in the copy', () => {
  const TOMAS = '@facebook_3:weft.test', MAJA = '@facebook_4:weft.test';
  function read(over: Partial<MirrorItem> = {}, opts: MirrorOptions = {}) {
    const a = world({ readers: true, ...over }, { readers: 1000, ...opts });
    a.w.people[GROUP]![TOMAS] = { display_name: 'Tomáš Hruška' };
    a.w.people[GROUP]![MAJA] = { display_name: 'Majka Veselá' };
    const settle = async () => { for (let i = 0; i < 5; i++) { a.w.clock += 5000; await a.mirror.work(); } };
    const told = (room: string) => a.w.all.filter((x) => x.room === room && x.type === 'm.room.message' && !a.w.redacted.includes(x.id)).map((x) => String((x.content['m.new_content'] as Json ?? x.content).body));
    const copyOf = (body: string) => a.w.all.find((x) => x.room === COPY && x.type === 'm.room.message' && String(x.content.body).includes(body))!.id;
    const inGroup = (body: string) => [...a.w.events.values()].find((e) => e.content.body === body)!.event_id;
    const reads = (who: string, body: string) => a.mirror.receipts(GROUP, { [inGroup(body)]: { 'm.read': { [who]: { ts: a.w.clock } } } });
    /** Karchi's reactions of who read what in the copy: „message key“. */
    const keys = () => a.w.reactions.filter((x) => x.room === COPY && (x.content[MIRROR] as Json)?.kind === 'readers' && !a.w.redacted.includes(x.id))
      .map((x) => { const r = x.content['m.relates_to'] as Json; return `${a.w.all.find((s) => s.id === r.event_id)?.content.body} ${r.key}`; }).sort();
    const ask = async (body: string, reply = '', who = JANO) => { a.post(COPY, who, { ...a.text(body), ...(reply ? a.answer(reply) : {}) }); await settle(); return told(COPY).at(-1)!; };
    return { ...a, get mirror() { return a.mirror; }, settle, told, copyOf, inGroup, reads, keys, ask };
  }

  test('turned on, the group is told once and the copy how; /videli says who has it read, never in the group', async () => {
    const a = read({ readers: false }); await a.settle();
    a.set({ readers: true }); await a.settle();
    expect(a.told(GROUP)).toEqual(['Jano odteraz vidí na WhatsAppe, kto z vás ktorú správu má prečítanú (podľa potvrdení o prečítaní).']);
    expect(a.told(COPY).at(-1)).toContain('odpovedz na ňu /videli');
    a.post(GROUP, PETER, a.text('kto ide?')); await a.settle();
    a.reads(ZUZKA, 'kto ide?');
    expect(await a.ask('/videli', a.copyOf('kto ide?'))).toBe('Videli: 🦉 Zuzana\nČi videli, nevidno: Tomáš, Majka');
    expect(await a.ask('/VIDELI')).toBe('Videli: 🦉 Zuzana\nČi videli, nevidno: Tomáš, Majka'); // without an answer: the newest
    expect(a.told(GROUP).some((x) => x.includes('/videli') || x.includes('/VIDELI'))).toBe(false);
    a.restart(); a.set({ readers: true, write: false }); await a.settle();
    expect(a.told(GROUP)).toHaveLength(1);
  });
  test('a new copy says it in its first messages, the group with the announcement or by itself', async () => {
    const a = read({ announce: true }); await a.settle();
    expect(a.told(GROUP)).toEqual([expect.stringContaining('Vidí tam aj, kto z vás ktorú správu má prečítanú')]);
    expect(a.told(COPY)).toEqual([expect.stringContaining('odpovedz na ňu /videli')]);
    const b = read(); await b.settle();
    expect(b.told(GROUP)).toEqual(['Jano odteraz vidí na WhatsAppe, kto z vás ktorú správu má prečítanú (podľa potvrdení o prečítaní).']);
    expect(b.told(COPY)).toHaveLength(1);
  });
  test('/videli: not yet, unseen, their own message, a word between them, a message the service never saw', async () => {
    const a = read(); await a.settle();
    a.post(GROUP, PETER, a.text('prvá')); a.post(GROUP, PETER, a.text('druhá')); await a.settle();
    a.reads(ZUZKA, 'prvá');
    expect(await a.ask('/videli')).toBe('Videli: zatiaľ nikto\nEšte nie: 🦉 Zuzana\nČi videli, nevidno: Tomáš, Majka');
    a.post(COPY, JANO, a.text('beriem stan')); await a.settle();
    a.post(GROUP, ZUZKA, a.text('super')); await a.settle(); // writing there is reading
    expect(await a.ask('/videli', [...a.w.events.values()].find((e) => e.content.body === 'beriem stan')!.event_id)).toBe('Videli: 🦉 Zuzana\nEšte nie: 🦊 Peter\nČi videli, nevidno: Tomáš, Majka');
    expect(await a.ask('/videli', a.copyOf('toto je skupina'))).toBe('Toto je len medzi nami, skupina to nemá.');
    a.w.events.set('$old', { event_id: '$old', type: 'm.room.message', sender: PETER, origin_server_ts: a.w.clock + 1, content: a.text('neskôr') });
    a.mirror.receipts(GROUP, { $old: { 'm.read': { [TOMAS]: { ts: a.w.clock } } } });
    expect(await a.ask('/videli', a.copyOf('druhá'))).toBe('Videli: 🦉 Zuzana, 🐢 Tomáš\nČi videli, nevidno: Majka');
  });
  test('reactions: a sign, a count, ✅; never on their own words nor over Karchi\'s; off takes them away', async () => {
    const a = read(); await a.settle();
    a.post(GROUP, PETER, a.text('nultá')); await a.settle();
    a.reads(MAJA, 'nultá');
    a.post(GROUP, PETER, a.text('prvá')); await a.settle();
    expect(await a.ask('/reakcie zap')).toContain('Reakcie na správach sú zapnuté.');
    expect(a.keys()).toEqual(['Peter: nultá 🐼']);
    a.reads(ZUZKA, 'prvá'); await a.settle(); // both whose reading shows read the first one
    expect(a.keys()).toEqual(['Peter: nultá ✅', 'Peter: prvá 🦉']);
    a.reads(TOMAS, 'prvá'); await a.settle();
    expect(a.keys()).toEqual(['Peter: nultá ✅', 'Peter: prvá 2️⃣']);
    a.reads(MAJA, 'prvá'); await a.settle();
    expect(a.keys()).toEqual(['Peter: nultá ✅', 'Peter: prvá ✅']);
    a.post(COPY, JANO, a.text('idem aj ja')); await a.settle();
    a.mirror.receipts(GROUP, { [a.w.all.find((x) => x.room === GROUP && String(x.content.body).includes('idem aj ja'))!.id]: { 'm.read': { [PETER]: { ts: a.w.clock } } } }); await a.settle();
    expect(a.keys().some((k) => k.includes('idem'))).toBe(false);
    a.post(GROUP, ME, { 'm.relates_to': { rel_type: 'm.annotation', event_id: a.inGroup('prvá'), key: '❤️' } }, 'm.reaction'); await a.settle();
    expect(a.keys()).toEqual(['Peter: nultá ✅']);
    expect(a.w.reactions.filter((x) => x.room === COPY && (x.content['m.relates_to'] as Json).key === '❤️')).toHaveLength(1);
    expect(await a.ask('/reakcie vyp')).toContain('vypnuté');
    expect(a.keys()).toEqual([]);
  });
  test('they change at most once a while, however fast the group reads', async () => {
    const a = read({}, { readers: 15_000 }); await a.settle();
    await a.ask('/reakcie zap');
    const before = a.w.reactions.length;
    for (const [i, who] of [ZUZKA, TOMAS, MAJA, ZUZKA, TOMAS, MAJA].entries()) {
      a.post(GROUP, PETER, a.text(`správa ${i}`)); await a.mirror.work();
      a.reads(who, `správa ${i}`); a.w.clock += 1000; await a.mirror.work();
    }
    expect(a.w.reactions.length - before).toBeLessThanOrEqual(2);
  });
  test('/nastavenia: a poll on WhatsApp whose vote turns them on, elsewhere only words', async () => {
    const a = read(); await a.settle();
    expect(await a.ask('/nastavenia')).toContain('Reakcie na správach: vypnuté. Zapneš ich /reakcie zap alebo v ankete pod touto správou.');
    const poll = a.w.all.find((x) => x.room === COPY && x.type === 'org.matrix.msc3381.poll.start')!;
    expect((poll.content['org.matrix.msc3381.poll.start'] as Json).answers).toEqual([{ id: 'react', 'org.matrix.msc1767.text': 'Reakciu, koľkí ju majú prečítanú' }, { id: 'ask', 'org.matrix.msc1767.text': 'Nič, spýtam sa /videli' }]);
    a.post(COPY, JANO, { 'org.matrix.msc3381.poll.response': { answers: ['react'] }, 'm.relates_to': { rel_type: 'm.reference', event_id: poll.id } }, 'org.matrix.msc3381.poll.response'); await a.settle();
    expect(a.told(COPY).at(-1)).toContain('Reakcie na správach sú zapnuté.');
    expect(a.mirror.stateOf(a.mirror.items.get('one')!).readers).toEqual({ react: true });
    a.post(COPY, JANO, { 'org.matrix.msc3381.poll.response': { answers: ['ask'] }, 'm.relates_to': { rel_type: 'm.reference', event_id: poll.id } }, 'org.matrix.msc3381.poll.response'); await a.settle();
    expect(a.mirror.stateOf(a.mirror.items.get('one')!).readers).toEqual({ react: false });
    expect(a.told(GROUP).some((x) => x.includes('/nastavenia') || x.includes('Reakci'))).toBe(false);
    const b = read({ to_net: 'messenger' }); await b.settle();
    expect(await b.ask('/nastavenia')).toContain('Zapneš ich /reakcie zap.');
    expect(b.w.all.some((x) => x.type === 'org.matrix.msc3381.poll.start')).toBe(false);
  });
  test('/znak Peter 🐼 gives a member another sign; their own sign stays the eye\'s', async () => {
    const a = read(); await a.settle();
    a.post(GROUP, ZUZKA, a.text('ahoj')); await a.settle();
    a.reads(PETER, 'ahoj');
    expect(await a.ask('/znak Peter 🐼')).toBe('🐼 už má Majka.');
    expect(await a.ask('/znak Peter 🐸')).toBe('Peter má odteraz znak 🐸.');
    expect(await a.ask('/videli')).toBe('Videli: 🐸 Peter\nČi videli, nevidno: Tomáš, Majka');
    expect(await a.ask('/znak zuzana 🐸')).toBe('🐸 už má Peter.');
    expect(await a.ask('/znak Fero 🐼')).toBe('V skupine nepoznám „Fero“. Sú tam: Peter, Zuzana, Tomáš, Majka.');
    expect(await a.ask('/znak 🐼')).toContain('Za /znak patrí meno a emoji');
    expect(await a.ask('/znak Maj ✅')).toContain('Za /znak patrí meno a emoji');
    const b = read({ seen: true }); await b.settle();
    expect(await b.ask('/znak 🦉 dík')).toBe('Tvoj znak v skupine je odteraz 🦉.');
    expect(await b.ask('/znak Tomáš 🦄')).toBe('Tomáš má odteraz znak 🦄.');
  });
  test('off: the commands still never reach the group; turning it off is said and takes the reactions away', async () => {
    const a = read({ readers: false, write: true }); await a.settle();
    expect(await a.ask('/videli')).toBe('Kto zo skupiny čo má prečítané, tu nevidno.');
    expect(await a.ask('/reakcie zap')).toBe('Kto zo skupiny čo má prečítané, tu nevidno.');
    expect(a.told(GROUP)).toEqual([]);
    a.set({ readers: true }); await a.settle();
    a.post(GROUP, PETER, a.text('prvá')); await a.settle();
    await a.ask('/reakcie zap'); a.reads(ZUZKA, 'prvá'); await a.settle();
    expect(a.keys()).toEqual(['Peter: prvá 🦉']);
    a.set({ status: 'paused' }); await a.settle();
    expect(a.keys()).toEqual([]);
    a.set({ status: 'on' }); await a.settle();
    expect(a.keys()).toEqual(['Peter: prvá 🦉']);
    a.set({ readers: false }); await a.settle();
    expect([a.keys(), a.told(COPY).at(-1)]).toEqual([[], 'Kto zo skupiny čo má prečítané, tu už nevidno.']);
    a.set({ readers: true }); await a.settle();
    expect(a.told(GROUP).filter((x) => x.includes('odteraz vidí'))).toHaveLength(2);
    expect(a.mirror.stateOf(a.mirror.items.get('one')!).readers).toEqual({ react: false }); // asked again after it was off
    await a.ask('/reakcie zap'); await a.settle();
    a.mirror.take({ items: [] }); await a.settle();
    expect(a.keys()).toEqual([]);
  });
  test('a lost answer or a restart leaves one reaction', async () => {
    const a = read(); await a.settle();
    a.post(GROUP, PETER, a.text('prvá')); await a.settle();
    await a.ask('/reakcie zap');
    a.reads(ZUZKA, 'prvá');
    a.w.lose = true;
    let lost = 0;
    for (let i = 0; i < 5; i++) { a.w.clock += 5000; await a.mirror.work().catch(() => { lost++; a.restart(); }); }
    expect([lost, a.keys()]).toEqual([1, ['Peter: prvá 🦉']]);
  });
  test('more than a round of changes still waits the whole pause for the rest', async () => {
    const a = read({}, { readers: 60_000 }); await a.settle();
    for (let i = 0; i < 8; i++) { a.post(GROUP, PETER, a.text(`správa ${i}`)); await a.settle(); } // each its own copy
    a.reads(ZUZKA, 'správa 7');
    await a.ask('/reakcie zap');
    expect(a.keys()).toHaveLength(6);
    a.w.clock += 40_000; await a.mirror.work();
    expect(a.keys()).toHaveLength(8);
  });
  test('a quote with an empty line is still a command, and with nothing on no command reaches the group', async () => {
    expect(commandOf('> <@peter:weft.test> prvá\n>\n> druhá\n\n/videli')).toEqual({ cmd: 'seen', arg: '' });
    const a = read({ readers: false }); await a.settle();
    expect(await a.ask('/znak Peter 🐸')).toBe('Kto zo skupiny čo má prečítané, tu nevidno.');
    expect(await a.ask('/videli')).toBe('Kto zo skupiny čo má prečítané, tu nevidno.');
    expect(a.told(GROUP).some((x) => x.includes('/znak') || x.includes('/videli'))).toBe(false);
  });
  test('paused before the group was told: it is told once the copy runs again', async () => {
    const a = read({ readers: false }); await a.settle();
    a.set({ readers: true }); a.set({ status: 'paused' }); await a.settle();
    expect(a.told(GROUP)).toEqual([]);
    a.set({ status: 'on' }); await a.settle();
    expect(a.told(GROUP)).toEqual([expect.stringContaining('odteraz vidí na WhatsAppe')]);
  });
  test('a reaction of his from before the service looked is never covered', async () => {
    const a = read(); await a.settle();
    a.post(GROUP, PETER, a.text('prvá')); a.post(GROUP, PETER, a.text('druhá')); await a.settle();
    a.reads(ZUZKA, 'druhá');
    a.w.all.push({ room: COPY, type: 'm.reaction', id: '$his', at: a.w.clock, content: { 'm.relates_to': { rel_type: 'm.annotation', event_id: a.copyOf('prvá'), key: '❤️' } } });
    await a.ask('/reakcie zap');
    expect(a.keys()).toEqual(['Peter: druhá 🦉']);
  });
  test('two copies in one chat answer a command once, the copy it concerns', async () => {
    const OTHER = '!other:weft.test';
    const a = read({ kind: 'dm', to_net: 'messenger', net: 'whatsapp' }); await a.settle();
    a.w.people[OTHER] = { [ME]: { display_name: 'Adam Vrba' }, [PETER]: { display_name: 'Peter Malý' } };
    a.post(GROUP, PETER, a.text('prvá')); await a.settle();
    a.post(COPY, JANO, { ...a.text('beriem stan'), ...a.answer(a.copyOf('prvá')) }); await a.settle();
    const mine = [...a.w.events.values()].find((e) => e.content.body === 'beriem stan')!.event_id;
    a.mirror.receipts(GROUP, { [a.w.all.find((x) => x.room === GROUP && String(x.content.body).includes('beriem stan'))!.id]: { 'm.read': { [ZUZKA]: { ts: a.w.clock } } } });
    const two: MirrorItem = { ...a.item, id: 'two', room: OTHER, name: 'Iná', at: a.w.clock, status: 'on' };
    a.mirror.take({ items: [{ ...a.item }, two] }); await a.settle();
    a.post(OTHER, PETER, a.text('iná správa')); await a.settle();
    const answers = (from: number) => a.told(COPY).slice(from).filter((x) => x.startsWith('Videli') || x.includes('nevidno') || x.includes('medzi nami') || x.includes('neviem'));
    let n = a.told(COPY).length;
    await a.ask('/videli', mine); // their own message, taken to the older copy's group
    expect(answers(n)).toEqual(['(Videli: 🦉 Zuzana\nEšte nie: 🦊 Peter\nČi videli, nevidno: Tomáš, Majka)']); // a one-to-one chat's notes are in brackets
    n = a.told(COPY).length;
    await a.ask('/videli', a.copyOf('prvá'));
    expect(answers(n)).toHaveLength(1);
  });
  test('a reaction that changes is replaced at once, never left away for a round', async () => {
    const a = read({}, { readers: 60_000 }); await a.settle();
    for (let i = 0; i < 8; i++) { a.post(GROUP, PETER, a.text(`správa ${i}`)); await a.settle(); }
    a.reads(ZUZKA, 'správa 7');
    await a.ask('/reakcie zap'); a.w.clock += 60_000; await a.mirror.work();
    expect(a.keys()).toHaveLength(8);
    a.reads(TOMAS, 'správa 7'); await a.mirror.work(); a.w.clock += 60_000; await a.mirror.work();
    expect(a.keys()).toHaveLength(8); // both whose reading shows read all: 6 already ✅, two still 🦉, none bare
    expect(a.keys().filter((k) => k.endsWith('✅'))).toHaveLength(6);
    a.w.clock += 60_000; await a.mirror.work();
    expect(a.keys().filter((k) => k.endsWith('✅'))).toHaveLength(8);
  });
});
