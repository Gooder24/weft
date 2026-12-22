// Maily by sender (app/src/mail-senders.ts): what counts as new, what Maily lists and what Chcem brings to the inbox.
import { expect, test } from 'bun:test';
import { decideRule, forgetSeen, groupSenders, isFresh, markSeen, nameOfSender, rawCount, rawSenders, wanted, type Thread } from '../../app/src/mail-senders.ts';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 7, 12);
const t = (id: string, addr: string, daysAgo: number, extra: Partial<Thread> = {}): Thread =>
  ({ id, addr, name: '', app: 'gmail', account: 'ty@example.com', ts: NOW - daysAgo * DAY, mine: false, subject: id, preview: '', ...extra });
const THREADS = [
  t('kod1', 'news@kod.example', 1, { name: 'Týždenník Kód' }), t('kod2', 'news@kod.example', 3), t('kod3', 'news@kod.example', 20),
  t('jan', 'jan@example.com', 2, { name: 'Ján' }), t('jan-old', 'jan@example.com', 30, { mine: true }),
  t('old', 'old@example.com', 40),
];

test('a name comes from the mail, a bare address gives none', () => {
  expect(nameOfSender('Ján Baláž <jan@example.sk>')).toBe('Ján Baláž');
  expect(nameOfSender('"Kód, týždenník" <news@kod.example>')).toBe('Kód, týždenník');
  expect(nameOfSender('jan@example.sk')).toBe('');
  expect(nameOfSender('<jan@example.sk>')).toBe('');
});

test('first count: only the week before it is new, older mail starts seen; senders newest first', () => {
  const all = groupSenders(THREADS, {}, { from: NOW }, NOW);
  expect(all.map((s) => [s.addr, s.fresh, s.threads.length])).toEqual([['news@kod.example', 2, 3], ['jan@example.com', 1, 2], ['old@example.com', 0, 1]]);
  expect(all[0]!.name).toBe('Týždenník Kód');
  expect(all[2]!.name).toBe('old@example.com'); // no name anywhere: the address
  expect(rawCount(all, {})).toBe(3);
});

test('seen goes away until something newer comes; Všetky shows it again', () => {
  const seen = markSeen({}, 'news@kod.example', NOW - DAY);
  let all = groupSenders(THREADS, seen, { from: NOW - 10 * DAY }, NOW);
  expect(rawSenders(all, {}, 'new', null).map((s) => s.addr)).toEqual(['jan@example.com']);
  expect(rawSenders(all, {}, 'all', null).map((s) => s.addr)).toEqual(['news@kod.example', 'jan@example.com', 'old@example.com']);
  // The open sender stays listed while open, even once seen.
  expect(rawSenders(all, {}, 'new', 'news@kod.example').map((s) => s.addr)).toEqual(['news@kod.example', 'jan@example.com']);
  all = groupSenders([...THREADS, t('kod4', 'news@kod.example', 0)], seen, { from: NOW - 10 * DAY }, NOW);
  expect(all[0]!.fresh).toBe(1);
  expect(markSeen(seen, 'news@kod.example', NOW - 2 * DAY)).toBe(seen); // never goes back
});

test('a thread whose newest mail is Karchi\'s own is not new', () => {
  const all = groupSenders([t('a', 'x@example.com', 1, { mine: true })], {}, { from: NOW }, NOW);
  expect(all[0]!.fresh).toBe(0);
});

test('decided senders leave Maily; Chcem brings what was new and what follows into the inbox', () => {
  const seen = { 'news@kod.example': NOW - 2 * DAY };
  const rule = decideRule('news@kod.example', 'want', {}, seen, { from: NOW - 10 * DAY }, NOW);
  expect(rule).toEqual({ kind: 'want', since: NOW, after: NOW - 2 * DAY });
  expect(wanted(rule, NOW - DAY)).toBe(true); // kod1, new when chosen
  expect(wanted(rule, NOW - 3 * DAY)).toBe(false); // kod2, seen before
  expect(wanted(rule, NOW + DAY)).toBe(true);
  const rules = { 'news@kod.example': rule };
  const all = groupSenders(THREADS, seen, { from: NOW - 10 * DAY }, NOW);
  expect(rawSenders(all, rules, 'all', null).map((s) => s.addr)).toEqual(['jan@example.com', 'old@example.com']);
  expect(rawCount(all, rules)).toBe(1);
  expect(wanted({ kind: 'hide', since: 0 }, NOW)).toBe(false);
});

test('going back from Nechcem to Chcem brings only what comes from then on; a cancelled subscription keeps its date', () => {
  const hide = decideRule('a@x.example', 'hide', {}, {}, { from: NOW }, NOW - DAY);
  const want = decideRule('a@x.example', 'want', { 'a@x.example': hide }, {}, { from: NOW }, NOW);
  expect(want.after).toBe(NOW);
  const unsub = { kind: 'unsub' as const, since: NOW - 5 * DAY, how: 'click' };
  expect(decideRule('a@x.example', 'want', { 'a@x.example': unsub }, {}, {}, NOW)).toEqual({ kind: 'want', since: NOW, after: NOW, how: 'click', unsubAt: NOW - 5 * DAY });
  expect(forgetSeen({ 'a@x.example': 1, b: 2 }, 'a@x.example')).toEqual({ b: 2 });
});

test('a thread opened anywhere is seen, until a newer mail comes', () => {
  const t = { id: 't', addr: 'a@b.sk', name: 'A', app: 'gmail', account: 'ty@b.sk', ts: 500, mine: false, subject: '', preview: '' };
  expect([isFresh(t, 100), isFresh({ ...t, seen: 500 }, 100), isFresh({ ...t, seen: 499 }, 100)]).toEqual([true, false, true]);
});
