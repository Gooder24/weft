import { expect, test } from 'bun:test';
import { BIG, chunkOf, editsFor, findIn, keptText, slimHit, type KeptEv } from '../../app/src/device-search.ts';
import { stemOf, wordsIn } from '../../app/src/words.ts';

const msg = (id: string, ts: number, body: string, more: Partial<KeptEv> = {}): KeptEv =>
  ({ event_id: id, type: 'm.room.message', sender: '@a:x', origin_server_ts: ts, content: { msgtype: 'm.text', body }, ...more });
const stems = (q: string) => wordsIn(q).map(stemOf);
const ids = (events: KeptEv[], room: string, q: string, limit = 100) => findIn([chunkOf(room, events)], stems(q), limit).map((f) => events[f.pos]!.event_id);

test('every word of the query starts a word of the message, without diacritics or case', () => {
  const events = [msg('1', 1, 'Zajtra ideme na Kriváň'), msg('2', 2, 'krivda sa stala'), msg('3', 3, 'nakrivo'), msg('4', 4, 'Na KRIVÁNI bolo zajtra pekne')];
  expect(ids(events, 'r', 'kriv')).toEqual(['4', '2', '1']); // newest first; „nakrivo“ only holds it inside a word
  expect(ids(events, 'r', 'krivan zajtra')).toEqual(['4', '1']);
  expect(ids(events, 'r', 'zajtra krivda')).toEqual([]);
  expect(ids(events, 'r', 'omša')).toEqual([]);
});

test('a word at the start and at the end of a message, and of the chat, is found; the next message is not read into', () => {
  const events = [msg('1', 1, 'alfa beta'), msg('2', 2, 'gama alfa'), msg('3', 3, 'beta')];
  expect(ids(events, 'r', 'alfa')).toEqual(['2', '1']);
  expect(ids(events, 'r', 'beta')).toEqual(['3', '1']);
  expect(ids(events, 'r', 'gama beta')).toEqual([]); // „beta“ is the next message's
  expect(ids(events, 'r', 'alfa gama')).toEqual(['2']);
});

test('an edit replaces the text, a removed message and an edit event are no messages', () => {
  const events = [
    msg('1', 1, 'starý text'),
    msg('e', 2, '* nový obsah', { content: { msgtype: 'm.text', body: '* nový obsah', 'm.new_content': { msgtype: 'm.text', body: 'nový obsah' }, 'm.relates_to': { rel_type: 'm.replace', event_id: '1' } } }),
    msg('2', 3, 'zmazaná veta'),
    { event_id: 'r', type: 'm.room.redaction', origin_server_ts: 4, redacts: '2', content: {} },
    msg('3', 5, 'prázdna', { unsigned: { redacted_because: {} } }),
    { event_id: 'x', type: 'm.reaction', origin_server_ts: 6, content: { 'm.relates_to': { rel_type: 'm.annotation', event_id: '1', key: 'nový' } } },
  ];
  expect(ids(events, 'r', 'nový')).toEqual(['1']);
  expect(ids(events, 'r', 'starý')).toEqual([]);
  expect(ids(events, 'r', 'zmazaná')).toEqual([]);
  expect(ids(events, 'r', 'prázdna')).toEqual([]);
});

test('an edit that was removed itself changes nothing: the message says what it said', () => {
  const edit = (id: string, ts: number, body: string, more: Partial<KeptEv> = {}) =>
    msg(id, ts, `* ${body}`, { content: { msgtype: 'm.text', body: `* ${body}`, 'm.new_content': { msgtype: 'm.text', body }, 'm.relates_to': { rel_type: 'm.replace', event_id: '1' } }, ...more });
  const events = [msg('1', 1, 'pôvodná veta'), edit('e1', 2, 'tajná oprava'), { event_id: 'r', type: 'm.room.redaction', origin_server_ts: 3, redacts: 'e1', content: {} },
    edit('e2', 4, 'skrytá zmena', { unsigned: { redacted_because: {} } })];
  expect(ids(events, 'r', 'pôvodná')).toEqual(['1']);
  expect(ids(events, 'r', 'tajná')).toEqual([]);
  expect(ids(events, 'r', 'skrytá')).toEqual([]);
});

test('a message names its edits that count, newest first: the older one says it once the newer is removed', () => {
  const edit = (id: string, ts: number, body: string, more: Partial<KeptEv> = {}) =>
    msg(id, ts, `* ${body}`, { content: { msgtype: 'm.text', body: `* ${body}`, 'm.new_content': { msgtype: 'm.text', body }, 'm.relates_to': { rel_type: 'm.replace', event_id: '1' } }, ...more });
  const first = msg('1', 1, 'pôvodná veta');
  const events = [first, edit('e1', 2, 'prvá oprava'), edit('x', 3, 'cudzia oprava', { sender: '@iny:x' }), edit('e2', 4, 'druhá oprava')];
  expect(editsFor(events, first).map((x) => x.event_id)).toEqual(['e2', 'e1']);
  const later = [...events, { event_id: 'r', type: 'm.room.redaction', origin_server_ts: 5, redacts: 'e2', content: {} }];
  expect(editsFor(later, first).map((x) => keptText(first, x))).toEqual(['prvá oprava']);
  expect(ids(later, 'r', 'prvá')).toEqual(['1']);
  expect(ids(later, 'r', 'druhá')).toEqual([]);
});

test('only its sender edits a message', () => {
  const events = [msg('1', 1, 'moja veta'), msg('e', 2, '* cudzia veta', { sender: '@iny:x', content: { msgtype: 'm.text', body: '* cudzia veta', 'm.new_content': { msgtype: 'm.text', body: 'cudzia veta' }, 'm.relates_to': { rel_type: 'm.replace', event_id: '1' } } })];
  expect(ids(events, 'r', 'moja')).toEqual(['1']);
  expect(ids(events, 'r', 'cudzia')).toEqual([]);
});

test('a reply is found by its own words, a file by its caption or name, a photo without a caption by nothing', () => {
  expect(keptText(msg('1', 1, '> <@b:x> pôvodná veta\n\nmoja odpoveď'))).toBe('moja odpoveď');
  expect(keptText(msg('2', 1, 'zmluva.pdf', { content: { msgtype: 'm.file', body: 'zmluva.pdf' } }))).toBe('zmluva.pdf');
  expect(keptText(msg('3', 1, 'IMG_1.jpg', { content: { msgtype: 'm.image', body: 'IMG_1.jpg', filename: 'IMG_1.jpg' } }))).toBe('');
  expect(keptText(msg('4', 1, 'z výletu', { content: { msgtype: 'm.image', body: 'z výletu', filename: 'IMG_1.jpg' } }))).toBe('z výletu');
  expect(keptText({ event_id: 's', type: 'm.room.member', state_key: '@a:x', origin_server_ts: 1, content: { body: 'x' } })).toBe('');
});

test('the newest `limit` across chats, newest first', () => {
  const a = Array.from({ length: 50 }, (_, i) => msg(`a${i}`, i * 2, `slovo ${i}`));
  const b = Array.from({ length: 50 }, (_, i) => msg(`b${i}`, i * 2 + 1, `slovo ${i}`));
  const found = findIn([chunkOf('a', a), chunkOf('b', b)], stems('slovo'), 5);
  expect(found.map((f) => `${f.room}${f.pos}`)).toEqual(['b49', 'a49', 'b48', 'a48', 'b47']);
});

test('as Ctrl+K matches a loaded message: against the same words', () => {
  const texts = ['Ahoj, prídeš zajtra o 17:00?', 'omša bude v nedeľu', 'C++ je jazyk', 'e-mail od Jany', 'ÁNO áno ano', ''];
  const events = texts.map((t, i) => msg(String(i), i, t));
  for (const q of ['zajtr', 'oms', 'omša', 'c', 'mail', 'e mail', 'ano', '17', 'jan', 'xyz', 'ahoj zajtra', 'ne']) {
    const want = events.filter((ev) => stems(q).every((s) => wordsIn(keptText(ev)).some((w) => w.startsWith(s)))).map((ev) => ev.event_id).reverse();
    expect(ids(events, 'r', q)).toEqual(want);
  }
});

test('a big chat gives a found message back without its copy: id, sender, time, text as edited, whether archived', () => {
  const events: KeptEv[] = Array.from({ length: BIG + 10 }, (_, i) => msg(`m${i}`, i, i % 7 ? `správa číslo ${i} 🙂` : '', { sender: `@p${i % 3}:x`, ...(i % 2 ? { archived: true } : {}) }));
  events.push(msg('e', BIG + 20, '* opravená žltá', { sender: '@p0:x', content: { msgtype: 'm.text', body: '* opravená žltá', 'm.new_content': { msgtype: 'm.text', body: 'opravená žltá veta' }, 'm.relates_to': { rel_type: 'm.replace', event_id: 'm15' } } }));
  const c = chunkOf('big', events);
  expect(c.slim).toBeDefined();
  expect(chunkOf('small', events.slice(0, 50)).slim).toBeUndefined();
  for (const f of [...findIn([c], stems('cislo 1999'), 5), ...findIn([c], stems('zlta'), 5)]) {
    const want = events[f.pos]!, got = slimHit(c, f.k);
    expect(got.ev.event_id).toBe(want.event_id);
    expect(got.ev.sender).toBe(want.sender);
    expect(got.ev.origin_server_ts).toBe(want.origin_server_ts);
    expect(!!got.ev.archived).toBe(!!want.archived);
    expect(got.ev.room_id).toBe('big');
    expect(got.text).toBe(want.event_id === 'm15' ? 'opravená žltá veta' : `správa číslo ${f.pos} 🙂`);
  }
  expect(findIn([c], stems('cislo 1999'), 5).map((f) => f.pos)).toEqual([1999]);
  expect(findIn([c], stems('zlta'), 5).map((f) => events[f.pos]!.event_id)).toEqual(['m15']);
  // the edit a message is found by is named with it: removed since, the result is stale
  expect(findIn([c], stems('zlta'), 5).map((f) => slimHit(c, f.k).by)).toEqual(['e']);
  expect(slimHit(c, findIn([c], stems('cislo 1999'), 5)[0]!.k).by).toBeUndefined();
});
