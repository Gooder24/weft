// Booking links (booking.ts) and their HTTP side in the calendar service. Run: bun test server/calendar
process.env.TZ = 'Europe/Bratislava'; // Karchi's clock, as the unit sets it; read before the first date is made
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from '../api/main.ts';
import { bearer, json } from '../lib/http.ts';
import { answer, bookType, busySpans, freeTimes, request, slots, status, type Booking, type BookingStore } from './booking.ts';
import { calendarService, read } from './index.ts';
import { takenBy } from './taken.ts';

// Monday 14 December 2026, 08:00 in Bratislava.
const NOW = new Date(2026, 11, 14, 8, 0).getTime();
const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m);
const iso = (d: number, h: number, m = 0) => at(d, h, m).toISOString();
const ev = (uid: string, d: number, h: number, hours = 1, more: Record<string, unknown> = {}) =>
  ({ uid, title: uid, start: iso(d, h), end: new Date(at(d, h).getTime() + hours * 36e5).toISOString(), ...more });

function memory(doc: Record<string, unknown> | null): BookingStore & { b: Booking; doc0: Record<string, unknown> | null } {
  const s = {
    b: { types: [], requests: [] } as Booking, doc0: doc,
    read: () => structuredClone(s.b), write: (b: Booking) => { s.b = structuredClone(b); }, doc: () => s.doc0 as never,
    put(cal: string, event: Record<string, unknown>) {
      const cals = (s.doc0!.calendars as { id: string; events: Record<string, unknown>[] }[]);
      (cals.find((c) => c.id === cal) ?? cals[0]!).events.push(event);
      return cal;
    },
    del(uid: string) { for (const c of s.doc0!.calendars as { events: { uid: string }[] }[]) c.events = c.events.filter((e) => e.uid !== uid); },
    has: (uid: string) => (s.doc0!.calendars as { events: { uid: string }[] }[]).some((c) => c.events.some((e) => e.uid === uid)),
  };
  return s;
}

describe('free times', () => {
  const t = bookType({ title: 'Konzultácia', minutes: 30, days: [1, 2, 3], from: '09:00', to: '12:00', notice: 2, horizon: 14, buffer: 0 });
  test('only the link\'s weekdays and hours, from `notice` on, without what is busy', () => {
    const doc = { calendars: [{ id: 'a', name: 'a', events: [ev('lesson', 15, 9, 1), ev('free', 15, 11, 1, { busy: false }),
      ev('Odpadlo: Mat', 16, 9, 2), ev('birthday', 16, 0, 24, { allDay: true })] }] };
    const days = freeTimes(t, busySpans(doc as never, NOW - 864e5, NOW + 8 * 864e5), NOW, at(14, 0), 4);
    expect(days.map((d) => d.date)).toEqual(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17']);
    expect(days[0]!.times).toEqual(['10:00', '10:30', '11:00', '11:30']); // Monday from 10:00: two hours' notice
    expect(days[1]!.times).toEqual(['10:00', '10:30', '11:00', '11:30']); // the lesson holds 9–10; the free event holds nothing
    expect(days[2]!.times).toHaveLength(6); // a cancelled lesson and an all-day birthday hold nothing
    expect(days[3]!.times).toEqual([]); // Thursday is not the link's
  });
  test('the buffer keeps time free on both sides; the horizon ends the days', () => {
    const doc = { calendars: [{ id: 'a', name: 'a', events: [ev('m', 15, 10, 1)] }] };
    const padded = { ...t, buffer: 15 };
    expect(freeTimes(padded, busySpans(doc as never, NOW, NOW + 3 * 864e5), NOW, at(15, 0), 1)[0]!.times).toEqual(['09:00', '11:30']);
    expect(freeTimes({ ...t, horizon: 1 }, [], NOW, at(14, 0), 7).map((d) => d.date)).toEqual(['2026-12-14', '2026-12-15']);
  });
  test('a link\'s settings are checked and completed', () => {
    expect(() => bookType({ title: '' })).toThrow('name');
    expect(() => bookType({ title: 'x', from: '12:00', to: '09:00' })).toThrow('end before');
    const v = bookType({ title: 'x', mode: 'call', teams: true, days: [9, 1] });
    expect(v).toMatchObject({ mode: 'call', teams: false, days: [1], minutes: 30, confirm: true });
    expect(bookType({ title: 'x', mode: 'video', teams: true, confirm: false }).teams).toBe(false); // Teams needs a yes
    expect(v.slug).toMatch(/^[a-z0-9]{10}$/);
  });
});

describe('a request', () => {
  const setup = (confirm = true) => {
    const s = memory({ calendars: [{ id: 'own', name: 'Môj', events: [ev('lesson', 15, 9, 1)] }] });
    const t = bookType({ title: 'Hovor', minutes: 30, mode: 'call', days: [2], from: '09:00', to: '11:00', notice: 0, buffer: 0, confirm, cal: 'own' });
    s.b.types.push(t);
    return { s, t };
  };
  test('a free time waits for a yes and holds its time; a busy or made-up one is refused', () => {
    const { s, t } = setup();
    expect(() => request(s, t.slug, { start: iso(15, 9), name: 'Eva', contact: 'eva@example.org' }, NOW)).toThrow('taken');
    expect(() => request(s, t.slug, { start: iso(15, 10, 10), name: 'Eva', contact: 'eva@example.org' }, NOW)).toThrow('taken');
    expect(() => request(s, t.slug, { start: iso(15, 10), name: 'Eva', contact: 'nope' }, NOW)).toThrow('contact');
    expect(() => request(s, t.slug, { start: iso(15, 10), name: 'Eva', contact: 'eva@example.org', website: 'x' }, NOW)).toThrow('not taken');
    const r = request(s, t.slug, { start: iso(15, 10), name: 'Eva', contact: '+421 900 000 000', note: 'o projekte' }, NOW);
    expect(r).toMatchObject({ state: 'pending', start: iso(15, 10), end: iso(15, 10, 30) });
    expect(slots(s, t.slug, '2026-12-15', NOW).days[0]!.times).toEqual(['10:30']);
    expect(() => request(s, t.slug, { start: iso(15, 10), name: 'Iný', contact: 'x@example.org' }, NOW)).toThrow('taken');
    // the visitor's view never shows the contact or the note
    expect(JSON.stringify(status(s, t.slug, r.token))).not.toContain('900');
  });
  test('yes puts the meeting into the link\'s calendar with the Teams link; deleting it there reads as cancelled', () => {
    const { s, t } = setup();
    const r = request(s, t.slug, { start: iso(15, 10), name: 'Eva', contact: '+421 900 000 000' }, NOW);
    const id = s.b.requests[0]!.id;
    answer(s, { id, accept: true, joinUrl: 'https://teams.microsoft.com/l/meetup-join/x' }, NOW);
    const put = (s.doc0!.calendars as { events: Record<string, unknown>[] }[])[0]!.events.at(-1)!;
    expect(put).toMatchObject({ uid: `book-${id}`, title: 'Hovor: Eva', mode: 'call', location: 'https://teams.microsoft.com/l/meetup-join/x', joinUrl: 'https://teams.microsoft.com/l/meetup-join/x' });
    expect(status(s, t.slug, r.token).state).toBe('confirmed');
    expect(() => answer(s, { id, accept: false }, NOW)).toThrow('already confirmed');
    s.del(`book-${id}`);
    expect(status(s, t.slug, r.token).state).toBe('cancelled');
  });
  test('a link without a yes books at once; a yes on a time filled meanwhile asks for force', () => {
    const { s, t } = setup(false);
    request(s, t.slug, { start: iso(15, 10), name: 'Eva', contact: 'eva@example.org' }, NOW);
    expect(s.b.requests[0]!.state).toBe('confirmed');
    const p = setup();
    request(p.s, p.t.slug, { start: iso(15, 10), name: 'Eva', contact: 'eva@example.org' }, NOW);
    (p.s.doc0!.calendars as { events: unknown[] }[])[0]!.events.push(ev('later', 15, 10, 1));
    expect(() => answer(p.s, { id: p.s.b.requests[0]!.id, accept: true }, NOW)).toThrow('no longer free');
    expect(answer(p.s, { id: p.s.b.requests[0]!.id, accept: true, force: true }, NOW).state).toBe('confirmed');
  });
});

describe('Outlook and Teams', () => {
  test('what they hold is not offered nor taken, and the Teams meeting made for a request is no clash with it', () => {
    const s = memory({ calendars: [{ id: 'a', name: 'a', events: [] }] });
    s.b.types = [{ ...bookType({ title: 'Hovor', minutes: 60, days: [1, 2, 3], from: '09:00', to: '12:00', notice: 0, buffer: 0 }), slug: 'hovor00000' }];
    s.taken = [[at(15, 10).getTime(), at(15, 11).getTime()]];
    expect(slots(s, 'hovor00000', '2026-12-15', NOW).days[0]!.times).toEqual(['09:00', '11:00']);
    const ask = (h: number) => request(s, 'hovor00000', { start: iso(15, h), name: 'Eva', contact: 'eva@example.org' }, NOW);
    expect(() => ask(10)).toThrow('taken');
    ask(9);
    const id = s.b.requests[0]!.id;
    s.taken = [[at(15, 9).getTime(), at(15, 10).getTime()]];
    expect(() => answer(s, { id, accept: true }, NOW)).toThrow('no longer free');
    expect(answer(s, { id, accept: true, joinUrl: 'https://teams.example.org/m/1' }, NOW).state).toBe('confirmed');
  });

  test('the bridge is asked once a minute; a failure keeps the last answer, a missing consent says nothing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'weft-taken-'));
    writeFileSync(join(dir, 'token'), 'secret\n');
    let answerOf: () => Response = () => json({ busy: [['2026-12-15T09:00:00Z', '2026-12-15T10:00:00Z'], ['2026-12-14', '2026-12-15']], failed: [] });
    let asked = 0;
    const bridge = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (req) => { asked++; return bearer(req) === 'secret' ? answerOf() : json({}, 401); } });
    let clock = NOW;
    const taken = takenBy({ url: `http://127.0.0.1:${bridge.port}`, tokenFile: join(dir, 'token') }, () => clock);
    const day = (d: number) => taken(at(d, 0).getTime(), at(d + 1, 0).getTime());
    const nine = [[Date.parse('2026-12-15T09:00:00Z'), Date.parse('2026-12-15T10:00:00Z')]];
    expect(await Promise.all([day(15), day(15), day(16)])).toEqual([nine, nine, []] as never);
    expect(await day(14)).toEqual([[at(14, 0).getTime(), at(15, 0).getTime()]]);
    expect(asked).toBe(1);
    clock += 61_000;
    answerOf = () => json({ errcode: 'X' }, 502);
    expect(await day(15)).toEqual(nine as never);
    clock += 61_000;
    answerOf = () => json({ busy: [], failed: ['SK.KARCHI.UNREACHABLE'] });
    expect(await day(15)).toEqual(nine as never);
    clock += 61_000;
    answerOf = () => json({ busy: [], failed: ['SK.KARCHI.NEEDS_CONSENT'] });
    expect(await day(15)).toEqual([]);
    bridge.stop(true);
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('over HTTP', () => {
  const dir = mkdtempSync(join(tmpdir(), 'weft-book-'));
  const data = join(dir, 'data');
  mkdirSync(join(data, 'users', 'anna'), { recursive: true });
  const apps = join(dir, 'appservices');
  mkdirSync(apps);
  writeFileSync(join(apps, 'net.yaml'), "id: net\nsender_localpart: netbot\nnamespaces:\n  users:\n  - exclusive: true\n    regex: '@net_.*:weft\\.test'\n");
  process.env.APPSERVICE_DIR = apps;
  const PEOPLE: Record<string, string> = { owner: '@owner:weft.test', anna: '@anna:weft.test' };
  const hs = Bun.serve({ port: 0, hostname: '127.0.0.1', routes: { '/_matrix/client/v3/account/whoami': (req) => (PEOPLE[bearer(req)] ? json({ user_id: PEOPLE[bearer(req)] }) : json({ errcode: 'M_UNKNOWN_TOKEN' }, 401)) } });
  const svc = calendarService({ hs: `http://127.0.0.1:${hs.port}`, owner: PEOPLE.owner!, port: 0, data, bookingUrl: 'https://weft.example.org' });
  const server = serve(svc);
  afterAll(() => {
    svc.stop?.();
    server.stop(true);
    hs.stop(true);
    rmSync(dir, { recursive: true, force: true });
  });
  const call = async (token: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(`http://127.0.0.1:${server.port}/_calendar${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    return [res.status, res.headers.get('content-type')?.includes('json') ? ((await res.json()) as Record<string, any>) : await res.text()] as const;
  };

  test('a person makes a link; a visitor without a token books a free time; the person says yes', async () => {
    expect((await call(null, 'GET', '/booking'))[0]).toBe(401);
    const [st, made] = await call('anna', 'POST', '/booking', { op: 'puttype', type: { title: 'Káva', minutes: 60, mode: 'inperson', place: 'Kaviareň', days: [1, 2, 3, 4, 5, 6, 7], from: '08:00', to: '20:00', notice: 0, horizon: 30 } });
    expect(st).toBe(200);
    const link = (made as any).types[0];
    expect((made as any).base).toBe('https://weft.example.org');
    const [pst, page] = await call(null, 'GET', `/book/${link.slug}`);
    expect(pst).toBe(200);
    expect(page).toContain('/_calendar/book.js');
    const [, js] = await call(null, 'GET', '/book.js');
    expect(js).toContain('showSlots');
    expect(page).toContain('/_calendar/book.woff2'); // every file of the page under /_calendar/, for a public name routing only it
    const [fst] = await call(null, 'GET', '/book.woff2');
    expect(fst).toBe(200);
    const [, free] = await call(null, 'GET', `/book/${link.slug}/slots`);
    expect((free as any).title).toBe('Káva');
    const day = (free as any).days.find((d: { times: string[] }) => d.times.length);
    const [y, m, d] = day.date.split('-').map(Number);
    const [h, mi] = day.times[0].split(':').map(Number);
    const start = new Date(y, m - 1, d, h, mi).toISOString();
    const [bst, booked] = await call(null, 'POST', `/book/${link.slug}`, { start, name: 'Eva', contact: 'eva@example.org' }, { 'cf-connecting-ip': '203.0.113.5' });
    expect(bst).toBe(200);
    expect((booked as any).state).toBe('pending');
    // the owner sees nothing of Anna's
    expect((await call('owner', 'GET', '/booking'))[1]).toMatchObject({ types: [], requests: [] });
    const [, mine] = await call('anna', 'GET', '/booking');
    const req = (mine as any).requests[0];
    expect(req).toMatchObject({ name: 'Eva', contact: 'eva@example.org', state: 'pending' });
    expect(req.token).toBeUndefined();
    const [ast, after] = await call('anna', 'POST', '/booking', { op: 'answer', id: req.id, accept: true });
    expect(ast).toBe(200);
    expect((after as any).doc.calendars[0]).toMatchObject({ id: 'rezervacie', name: 'Rezervácie' });
    expect(read(join(data, 'users', 'anna', 'calendars.json'))).toMatchObject({ calendars: [{ events: [{ uid: `book-${req.id}`, title: 'Káva: Eva', location: 'Kaviareň' }] }] });
    expect((await call(null, 'GET', `/book/${link.slug}/r/${(booked as any).token}`))[1]).toMatchObject({ state: 'confirmed' });
    expect((await call(null, 'POST', `/book/${link.slug}/r/${(booked as any).token}/cancel`))[1]).toMatchObject({ state: 'cancelled' });
    expect((read(join(data, 'users', 'anna', 'calendars.json')) as any).calendars[0].events).toEqual([]);
  });
  test('an unknown link, and too many requests from one address', async () => {
    expect((await call(null, 'GET', '/book/nosuchlink1/slots'))[0]).toBe(404);
    const [, page] = await call(null, 'GET', '/book/nosuchlink1');
    expect(page).toContain('<main id="book"');
    let last = 0;
    for (let i = 0; i < 10; i++) last = (await call(null, 'POST', '/book/nosuchlink2', {}, { 'cf-connecting-ip': '198.51.100.9' }))[0];
    expect(last).toBe(429);
  });
});
