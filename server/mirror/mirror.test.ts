// The group mirror against a homeserver in memory: what the person sees, what reaches the group and what never does.
// People and chats are made up.
import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MIRROR, type MirrorItem, announceText, introText, partsOf, pieces, shortNames, styleOf, worthSaying } from '../../app/src/mirror-text.ts';
import { type Call, HttpError } from '../lib/hs.ts';
import { type Event, Mirror } from './index.ts';

const ME = '@me:weft.test', PETER = '@facebook_1:weft.test', ZUZKA = '@facebook_2:weft.test', JANO = '@whatsapp_9:weft.test';
const GROUP = '!group:weft.test', COPY = '!copy:weft.test';
type Json = Record<string, unknown>;
type Sent = { room: string; type: string; content: Json; id: string };
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function world(over: Partial<MirrorItem> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'mirror-')); dirs.push(dir);
  const w = {
    clock: 1_800_000_000_000, n: 0, sent: [] as Sent[], redacted: [] as string[], txns: new Map<string, string>(), events: new Map<string, Event>(),
    down: false, refuse: null as HttpError | null, state: {} as Json, reactions: [] as Sent[], roomState: new Map<string, Json>(), syncs: [] as Json[],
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
      const had = w.txns.get(p);
      if (had) return { event_id: had };
      const id = `$s${++w.n}`;
      w.txns.set(p, id);
      if (m[2] === 'redact') w.redacted.push(m[3]!);
      else (m[3] === 'm.reaction' ? w.reactions : w.sent).push({ room: m[1]!, type: m[3]!, content: body as Json, id });
      return { event_id: id };
    }
    if (p.endsWith('/joined_members')) return { joined: people[p.split('/')[2]!] };
    const ev = /\/event\/(.+)$/.exec(p);
    if (ev) { const got = w.events.get(ev[1]!); if (!got) throw new HttpError(404, {}); return got; }
    const st = /^\/rooms\/([^/]+)\/state\/(.+)$/.exec(p);
    if (st && method === 'PUT') { w.roomState.set(`${st[1]}|${st[2]}`, body as Json); return {}; }
    if (st) return w.roomState.get(`${st[1]}|${st[2]}`) ?? {};
    if (p.includes('/account_data/')) { w.state = body as Json; return {}; }
    if (p.startsWith('/sync')) return w.syncs.shift() ?? {};
    if (p.includes('/messages')) return { chunk: p.startsWith(`/rooms/${GROUP}/`) ? [...w.events.values()].reverse() : [] };
    throw new Error(`unexpected ${method} ${p}`);
  };
  const item: MirrorItem = { id: 'one', room: GROUP, to_room: COPY, kind: 'group', net: 'messenger', to_net: 'whatsapp', name: 'Chata', people: [{ id: JANO, name: 'Jano Horský' }], write: true, sign: true, at: w.clock, status: 'on', ...over };
  const open = () => {
    const m = new Mirror(call, { user: ME, token: 't' }, join(dir, 'mirror.db'), { gap: 0, reacts: 0, now: () => w.clock });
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
    expect(a.mirror.work()).rejects.toThrow();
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
