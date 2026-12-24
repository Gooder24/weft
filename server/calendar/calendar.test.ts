import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from '../api/main.ts';
import { bearer, json } from '../lib/http.ts';
import { applyOps, empty, merge, putTimetable, utcMs, version, type Doc } from './core.ts';
import { pyDumps } from '../lib/py.ts';
import { calendarService, mirrorTimetable, read } from './index.ts';

const ev = (uid: string, title = 't', more: Record<string, unknown> = {}) => ({ uid, title, start: '2026-12-01T08:00:00.000Z', end: '2026-12-01T09:00:00.000Z', ...more });
const cal = (id: string, events: unknown[], more: Record<string, unknown> = {}) => ({ id, name: id, color: '#89b4fa', events, ...more });
const ids = (d: Doc, c = 0) => ((d.calendars as { events: { uid: string }[] }[])[c]!.events).map((e) => e.uid);

describe('merge with a computer\'s copy', () => {
  const base: Doc = { schema: 2, calendars: [cal('a', [ev('u1'), ev('u2'), ev('u3')]), cal('b', [])] };
  test('an edit on each side survives, a conflict goes to the computer', () => {
    const local = structuredClone(base);
    const master = structuredClone(base);
    (local.calendars as { events: Record<string, unknown>[] }[])[0]!.events[0]!.title = 'local';
    (master.calendars as { events: Record<string, unknown>[] }[])[0]!.events[1]!.title = 'master';
    (local.calendars as { events: Record<string, unknown>[] }[])[0]!.events[2]!.title = 'both-local';
    (master.calendars as { events: Record<string, unknown>[] }[])[0]!.events[2]!.title = 'both-master';
    const out = merge(base, local, master);
    expect((out.calendars as { events: { title: string }[] }[])[0]!.events.map((e) => e.title)).toEqual(['local', 'master', 'both-local']);
  });
  test('a move on one side and an edit on the other are one event; deleted on one side, untouched on the other, is gone', () => {
    const local = structuredClone(base);
    const master = structuredClone(base);
    const [la, lb] = local.calendars as { events: Record<string, unknown>[] }[];
    lb!.events.push(la!.events.shift()!); // u1 moves to b on the computer
    (master.calendars as { events: Record<string, unknown>[] }[])[0]!.events[0]!.title = 'edited';
    (master.calendars as { events: Record<string, unknown>[] }[])[0]!.events.splice(1, 1); // u2 deleted in Weft
    const out = merge(base, local, master);
    expect(ids(out, 0)).toEqual(['u3']);
    expect((out.calendars as { events: Record<string, unknown>[] }[])[1]!.events).toEqual([{ ...ev('u1'), title: 'edited' }]);
  });
  test("the timetable is asus's: a computer that slept brings old lessons, they do not win", () => {
    const tt = (title: string) => cal('lifeos-edupage', [ev('2026-12-01-0@lifeos', title), ev('mine', 'by hand')]);
    const out = merge(null, { calendars: [tt('old')] }, { calendars: [tt('new')] });
    expect((out.calendars as { events: { title: string }[] }[])[0]!.events.map((e) => e.title)).toEqual(['by hand', 'new']);
    expect(merge(null, { calendars: [] }, { calendars: [tt('new')] }).calendars).toHaveLength(1);
  });
});

describe('edits', () => {
  test('addcal again and delcal of a missing one change nothing; a refusal stops the batch', () => {
    const doc = applyOps(empty(), [{ op: 'addcal', cal: 'a', name: ' Krúžok ', color: '#89B4FA' }, { op: 'addcal', cal: 'a', name: 'x', color: '#000000' }, { op: 'delcal', cal: 'z' }]);
    expect(doc.calendars).toEqual([{ id: 'a', name: 'Krúžok', color: '#89b4fa', customColor: '#89b4fa', visible: true, events: [] }]);
    expect(() => applyOps(doc, [{ op: 'put', cal: 'a', event: ev('e1') }, { op: 'put', cal: 'nope', event: ev('e2') }])).toThrow("no calendar 'nope'");
  });
  test('a put keeps the fields Weft does not send; a sync program\'s event is refused', () => {
    const doc: Doc = { calendars: [cal('gmail-x', [ev('r1', 't', { rrule: 'FREQ=WEEKLY', color: '#111111' }), ev('x@gmail')])] };
    applyOps(doc, [{ op: 'put', cal: 'gmail-x', event: ev('r1', 'new') }]);
    expect((doc.calendars as { events: Record<string, unknown>[] }[])[0]!.events[0]).toMatchObject({ title: 'new', rrule: 'FREQ=WEEKLY', color: '#111111' });
    expect(() => applyOps(doc, [{ op: 'del', cal: 'gmail-x', uid: 'x@gmail' }])).toThrow('belongs to a sync program');
    applyOps(doc, [{ op: 'put', cal: 'gmail-x', event: ev('n1') }]);
    expect((doc.calendars as { events: Record<string, unknown>[] }[])[0]!.events[2]).toEqual({ description: '', notes: '', location: '', allDay: false, rrule: null, exdates: [], alarmMinutes: '', ...ev('n1') });
  });
  test('Testy: one only, never renamed, never removed; the timetable never removed', () => {
    const doc = applyOps(empty(), [{ op: 'addcal', cal: 't', name: 'Testy', color: '#000000' }]);
    expect(() => applyOps(doc, [{ op: 'addcal', cal: 't2', name: ' TESTY ', color: '#000000' }])).toThrow('there is a Testy calendar already');
    expect(() => applyOps(doc, [{ op: 'updcal', cal: 't', name: 'Iné' }])).toThrow('finds the Testy calendar by its name');
    expect(() => applyOps(doc, [{ op: 'delcal', cal: 't' }])).toThrow('writes tests into this calendar');
    putTimetable(doc, [], '2026-11-30');
    expect(() => applyOps(doc, [{ op: 'delcal', cal: 'lifeos-edupage' }])).toThrow('belongs to a sync program');
  });
  test('categories: calendars follow a recolour; a removed one leaves its colour', () => {
    const doc = applyOps(empty(), [{ op: 'addcat', id: 'c1', name: 'Šport', color: '#111111' }, { op: 'addcal', cal: 'a', name: 'A', color: '#222222', category: 'c1' }]);
    applyOps(doc, [{ op: 'updcat', id: 'c1', color: '#333333' }]);
    expect((doc.calendars as Record<string, unknown>[])[0]).toMatchObject({ color: '#333333', customColor: '#333333' });
    applyOps(doc, [{ op: 'delcat', id: 'c1' }]);
    expect(doc.categories).toEqual([]);
    expect((doc.calendars as Record<string, unknown>[])[0]).toMatchObject({ category: '', color: '#333333' });
    expect(() => applyOps(doc, [{ op: 'addcat', id: 'school', name: 'x', color: '#111111' }])).toThrow('Kalendarix has a category');
  });
  test('a subscription: the download replaces the last one, events added by hand stay; an accent of "__proto__" is a key', () => {
    const doc = applyOps(empty(), [{ op: 'addcal', cal: 's', name: 'S', color: '#111111', sourceUrl: 'https://x.test/a.ics' }, { op: 'put', cal: 's', event: ev('hand') }]);
    applyOps(doc, [{ op: 'feed', cal: 's', events: [ev('f1')] }, { op: 'feed', cal: 's', events: [ev('f2')] }], () => 'NOW');
    expect(ids(doc)).toEqual(['hand', 'f2']);
    expect((doc.calendars as Record<string, unknown>[])[0]!.fetchedAt).toBe('NOW');
    applyOps(doc, [{ op: 'accent', cal: 's', key: '__proto__', color: '#ABCDEF' }]);
    expect(JSON.parse(pyDumps(doc)).calendars[0].accents).toEqual(JSON.parse('{"__proto__": "#abcdef"}'));
  });
});

describe('the timetable', () => {
  const lesson = (uid: string, title = 'Mat') => ({ uid, title, description: 'd', location: '31', start: '2026-12-01T08:00:00+01:00', end: '2026-12-01T08:45:00+01:00', all_day: false, color: '#ff0000' });
  test('days the backend sent and today on are replaced; past days it did not send stay; hand-made events stay', () => {
    const doc = empty();
    putTimetable(doc, [lesson('2026-11-20-0@lifeos'), lesson('2026-11-30-0@lifeos'), lesson('2026-12-01-0@lifeos')], '2026-11-25');
    applyOps(doc, [{ op: 'put', cal: 'lifeos-edupage', event: ev('mine') }]);
    expect(putTimetable(doc, [lesson('2026-12-01-0@lifeos', 'Fyz')], '2026-11-30')).toBe(true);
    expect(ids(doc)).toEqual(['mine', '2026-11-20-0@lifeos', '2026-12-01-0@lifeos']);
    expect((doc.calendars as { events: Record<string, unknown>[] }[])[0]!.events[2]).toMatchObject({ title: 'Fyz', start: '2026-12-01T07:00:00.000Z', notes: 'd', color: '#ff0000' });
    expect(putTimetable(doc, [lesson('2026-12-01-0@lifeos', 'Fyz')], '2026-11-30')).toBe(false);
  });
  test('times as Python reads them: an offset, Z, none (local time), a date alone', () => {
    expect(utcMs('2026-12-01T08:00:00.999+01:00')).toBe('2026-12-01T07:00:00.000Z');
    expect(utcMs('2026-07-01T08:00:00Z')).toBe('2026-07-01T08:00:00.000Z');
    const local = new Date(2026, 6, 1, 8, 0, 0).toISOString().slice(0, 19);
    expect(utcMs('2026-07-01T08:00:00')).toBe(`${local}.000Z`);
    expect(utcMs('2026-07-01')).toBe(`${new Date(2026, 6, 1).toISOString().slice(0, 19)}.000Z`);
    expect(() => utcMs('2026-02-30T08:00:00Z')).toThrow();
  });
});

describe('the service', () => {
  const dir = mkdtempSync(join(tmpdir(), 'weft-cal-'));
  const data = join(dir, 'data');
  const apps = join(dir, 'appservices');
  mkdirSync(apps);
  writeFileSync(join(apps, 'net.yaml'), "id: net\nsender_localpart: netbot\nnamespaces:\n  users:\n  - exclusive: true\n    regex: '@net_.*:weft\\.test'\n");
  process.env.APPSERVICE_DIR = apps;
  const PEOPLE: Record<string, string> = { owner: '@owner:weft.test', anna: '@anna:weft.test', boris: '@boris:weft.test', ghost: '@net_ghost:weft.test', dp: '@net_dp:weft.test' };
  const hs = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    routes: {
      '/_matrix/client/v3/account/whoami': (req) => {
        const user = PEOPLE[bearer(req)];
        const as = new URL(req.url).searchParams.get('user_id');
        if (bearer(req) === 'dp' && as) return json({ user_id: as }); // an appservice token acting as someone
        return user ? json({ user_id: user }) : json({ errcode: 'M_UNKNOWN_TOKEN', error: 'nope' }, 401);
      },
    },
  });
  let rounds = 0;
  const backend = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: (req) => {
      rounds++;
      if (req.headers.get('authorization') !== 'Bearer kx') return json({ error: 'no' }, 401);
      return json({ last_success_at: '2026-11-30T10:00:00+01:00', events: [{ uid: '2099-01-01-0@lifeos', title: 'Mat', description: '', location: '', start: '2099-01-01T08:00:00+01:00', end: '2099-01-01T08:45:00+01:00', all_day: false, color: null }] });
    },
  });
  const timetable = { url: `http://127.0.0.1:${backend.port}`, token: 'kx', every: 3600 };
  const svc = calendarService({ hs: `http://127.0.0.1:${hs.port}`, owner: PEOPLE.owner!, port: 0, data, timetable });
  const server = serve(svc);
  afterAll(() => {
    svc.stop?.();
    server.stop(true);
    hs.stop(true);
    backend.stop(true);
    rmSync(dir, { recursive: true, force: true });
  });
  const base = () => `http://127.0.0.1:${server.port}/_calendar`;
  const call = async (token: string | null, method: string, path: string, body?: unknown) => {
    const res = await fetch(`${base()}${path}`, { method, headers: token ? { Authorization: `Bearer ${token}` } : {}, body: body === undefined ? undefined : JSON.stringify(body) });
    return [res.status, (await res.json()) as Record<string, unknown>] as const;
  };
  const ops = (token: string, list: unknown[], query = '') => call(token, 'POST', `/ops${query}`, { ops: list });

  test('the timetable round: the owner\'s file, with the backend\'s token', async () => {
    for (let i = 0; i < 100 && !existsSync(join(data, 'calendars.json')); i++) await Bun.sleep(20);
    expect(rounds).toBeGreaterThan(0);
    expect(ids(read(join(data, 'calendars.json'))!)).toEqual(['2099-01-01-0@lifeos']);
    expect(await mirrorTimetable(timetable, data)).toEqual([null, '2026-11-30T10:00:00+01:00']);
    await expect(mirrorTimetable({ ...timetable, token: 'wrong' }, data)).rejects.toThrow('401');
  });
  test('each person has a calendar of their own; the owner keeps his file where it was', async () => {
    expect((await ops('anna', [{ op: 'addcal', cal: 'a', name: 'Annin', color: '#89b4fa' }, { op: 'put', cal: 'a', event: ev('a1') }]))[0]).toBe(200);
    expect((await call('boris', 'GET', '/doc'))[1]).toEqual({ version: '', doc: null });
    const [, mine] = await call('owner', 'GET', '/doc');
    expect((mine.doc as Doc).calendars).toHaveLength(1); // the timetable only
    expect((await ops('boris', [{ op: 'del', cal: 'a', uid: 'a1' }]))[0]).toBe(400);
    const anna = join(data, 'users', 'anna');
    expect(ids(read(join(anna, 'calendars.json'))!)).toEqual(['a1']);
    expect(statSync(anna).mode & 0o777).toBe(0o700);
    expect(statSync(join(anna, 'calendars.json')).mode & 0o777).toBe(0o600);
    const [, viaDp] = await call('dp', 'GET', '/doc?user_id=%40anna%3Aweft.test');
    expect(((viaDp.doc as Doc).calendars as { id: string }[])[0]!.id).toBe('a');
    expect((await call('ghost', 'GET', '/doc'))[0]).toBe(401);
    expect((await call('nope', 'GET', '/doc'))[0]).toBe(401);
    expect((await call(null, 'GET', '/doc'))[0]).toBe(401);
    expect((await call('anna', 'GET', '/other'))[0]).toBe(404);
  });
  test('have=<version> answers "same" until something changes; a refused batch writes nothing', async () => {
    const [, first] = await call('anna', 'GET', '/doc');
    expect(first.version).toBe(version(first.doc));
    expect((await call('anna', 'GET', `/doc?have=${first.version}`))[1]).toEqual({ version: first.version, same: true });
    const [status, refused] = await ops('anna', [{ op: 'put', cal: 'a', event: ev('a2') }, { op: 'nope', cal: 'a', uid: 'x' }]);
    expect([status, refused]).toEqual([400, { error: "unknown op 'nope'" }]);
    expect((await call('anna', 'GET', `/doc?have=${first.version}`))[1].same).toBe(true);
    expect((await call('anna', 'POST', '/ops', 'not json'))[0]).toBe(400);
  });
  test('edits sent at once all land (one writer at a time)', async () => {
    await Promise.all(Array.from({ length: 20 }, (_, i) => ops('anna', [{ op: 'put', cal: 'a', event: ev(`p${i}`) }])));
    expect(ids(read(join(data, 'users', 'anna', 'calendars.json'))!).filter((u) => u.startsWith('p'))).toHaveLength(20);
  });
  test(".ics downloads reach the internet only; a friend's are limited, the owner's not", async () => {
    const friend = await Promise.all(Array.from({ length: 61 }, () => call('boris', 'GET', `/fetch?url=${encodeURIComponent('http://127.0.0.1/x.ics')}`)));
    const codes = friend.map(([s]) => s).sort();
    expect(codes.filter((c) => c === 400)).toHaveLength(60);
    expect(codes.filter((c) => c === 429)).toHaveLength(1);
    expect(friend.find(([s]) => s === 400)![1]).toEqual({ error: 'that address is not on the internet' });
    const owner = await Promise.all(Array.from({ length: 61 }, () => call('owner', 'GET', '/fetch?url=webcal://localhost/x.ics')));
    expect(new Set(owner.map(([s]) => s))).toEqual(new Set([400]));
    expect((await call('owner', 'GET', '/fetch?url=ftp://example.org/x'))[1]).toEqual({ error: 'an http(s) address is needed' });
  });
  test("a friend's request has a size limit, read from its headers alone", async () => {
    // Only the headers go: the answer comes before any of the 21 MB.
    const answer = await new Promise<string>((resolve, reject) => {
      const sock = connect(server.port!, '127.0.0.1', () => sock.write(`POST /_calendar/ops HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer anna\r\nContent-Length: ${21 * 1024 * 1024}\r\n\r\n`));
      sock.once('data', (d) => (resolve(d.toString()), sock.destroy()));
      sock.once('error', reject);
    });
    expect(answer).toStartWith('HTTP/1.1 413');
  });
});

describe('the merge CLI', () => {
  test('merges into the master and prints it', async () => {
    const data = mkdtempSync(join(tmpdir(), 'weft-cal-cli-'));
    try {
      writeFileSync(join(data, 'calendars.json'), pyDumps({ schema: 2, calendars: [cal('a', [ev('u1'), ev('w1')])] }));
      const base = { schema: 2, calendars: [cal('a', [ev('u1')])] };
      const local = { schema: 2, calendars: [cal('a', [ev('u1', 'x'), ev('l1')])] };
      const proc = Bun.spawn(['bun', join(import.meta.dir, 'index.ts'), 'merge'], { env: { ...process.env, CALENDAR_DATA: data }, stdin: new TextEncoder().encode(JSON.stringify({ base, local })), stdout: 'pipe' });
      const out = await new Response(proc.stdout).text();
      expect(await proc.exited).toBe(0);
      expect(ids(JSON.parse(out))).toEqual(['u1', 'l1', 'w1']);
      expect(readFileSync(join(data, 'calendars.json'), 'utf8')).toBe(out);
    } finally {
      rmSync(data, { recursive: true, force: true });
    }
  });
});
