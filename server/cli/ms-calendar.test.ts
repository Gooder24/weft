// weft cal* with the Outlook and Teams calendar: the real command against a pretend homeserver, calendar and bridge.
// What must never happen: a change of an event people are invited to, as Microsoft writes to them. All made up.
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

type Json = Record<string, unknown>;
const day = (n: number) => { const d = new Date(Date.now() + n * 864e5); return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Bratislava' }).format(d); };
const event = (id: string, n: number, more: Json = {}) => ({ id, title: id, start: `${day(n)}T10:00:00Z`, end: `${day(n)}T11:00:00Z`, allDay: false, location: '', notes: '', reminder: 15, online: false, joinUrl: '', webLink: '',
  organizer: { name: 'Ja', address: 'ja@example.com' }, isOrganizer: true, attendees: [], answer: 'organizer', series: '', cancelled: false, showAs: 'busy', ...more });
const ACCOUNTS = [{ product: 'teams', login: 'l1', name: 'ja@example.com', calendars: [
  { id: 'moj', name: 'Calendar', color: '', canEdit: true, isDefault: true, owner: null, mine: true, events: [
    event('Rozbor čísel', 1),
    event('Porada', 1, { attendees: [{ name: 'Jana Vzorová', address: 'jana@example.com', answer: 'accepted' }] }),
    event('Školenie', 2, { isOrganizer: false, organizer: { name: 'Peter Príklad', address: 'peter@example.com' }, answer: 'notResponded' }),
    event('Spojený hovor', 2, { joinUrl: 'https://teams.example.com/m/1' })] },
  { id: 'cudzi', name: 'Jana Vzorová', color: '', canEdit: true, isDefault: false, owner: 'Jana Vzorová', mine: false, events: [event('Dovolenka', 3, { allDay: true, start: day(3), end: day(5) })] }] }];

let server: ReturnType<typeof Bun.serve>, dir = '', posts: Json[] = [], ops: unknown[] = [], accounts: unknown = ACCOUNTS;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'weft-mscal-'));
  writeFileSync(join(dir, 'token'), 'tok');
  server = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(req) {
    const p = decodeURIComponent(new URL(req.url).pathname);
    if (p.endsWith('/account/whoami')) return Response.json({ user_id: '@you:x' });
    if (p === '/_calendar/doc') return Response.json({ version: '1', doc: { calendars: [{ id: 'moj', name: 'Osobné', events: [
      { uid: 'u1', title: 'Hovor s Janou', start: `${day(2)}T10:00:00Z`, end: `${day(2)}T11:00:00Z`, joinUrl: 'https://teams.example.com/m/1' }] }] } });
    if (p === '/_calendar/ops') return ops.push(await req.json()), Response.json({});
    if (p === '/teams/_matrix/provision/v3/calendar' && req.method === 'GET') return Response.json({ accounts });
    if (p === '/teams/_matrix/provision/v3/calendar') {
      const body = (await req.json()) as Json;
      posts.push(body);
      return Response.json(body.op === 'delete' ? {} : { event: { ...event('nová', 1), ...(body.event as Json) } });
    }
    return Response.json({ errcode: 'M_NOT_FOUND' }, { status: 404 });
  } });
});
afterAll(() => { server.stop(true); rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => { posts = []; ops = []; accounts = ACCOUNTS; });

async function weft(...args: string[]) {
  const url = `http://127.0.0.1:${server.port}`;
  const p = Bun.spawn(['bun', join(import.meta.dir, 'weft.ts'), ...args], { stdout: 'pipe', stderr: 'pipe', env: { ...process.env, TZ: 'Europe/Bratislava', HS: url, CALENDAR: url, BRIDGES: url, ARCHIVE: url, LINKS: url,
    TOKEN_FILE: join(dir, 'token'), ARCHIVE_DB: join(dir, 'none.db') } });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { out, err, code };
}
const uid = async (title: string) => (JSON.parse((await weft('cal', '--days', '9', '--json')).out) as Json[]).find((r) => r.title === title)!.uid as string;

test('cals and cal show Outlook and Teams beside Weft\'s own, a meeting that is in both only once', async () => {
  const cals = await weft('cals');
  expect(cals.out).toContain('Teams kalendár  (4 za mesiac)');
  expect(cals.out).toContain('Jana Vzorová  (1 za mesiac)  len na čítanie');
  const { out } = await weft('cal', '--days', '9');
  expect(out).toMatch(/Porada {2}\[Teams kalendár\] {2}s: Jana Vzorová {2}uid=ms-[0-9a-f]{12}\n/);
  expect(out).toMatch(/Školenie .*zvolal\/a: Peter Príklad {2}\(na pozvánku neodpovedal\)/);
  expect(out).toContain(`${day(3)} celý deň  Dovolenka  [Jana Vzorová]`);
  expect(out).toContain('Hovor s Janou');
  expect(out).not.toContain('Spojený hovor');
  expect((await weft('cal', '--days', '9', '--cal', 'teams')).out).not.toContain('Hovor s Janou');
});

test('an event of his own is added, moved and deleted there, in Bratislava time', async () => {
  const added = await weft('cal-add', 'Písať', 'správu', '--start', `${day(1)} 14:00`, '--cal', 'Teams', '--repeat', 'tyzdenne', '--count', '3');
  expect(added.out).toContain('pridané do Teams kalendár');
  expect(posts[0]).toMatchObject({ op: 'create', product: 'teams', login: 'l1', calendar: 'moj', event: { title: 'Písať správu', start: `${day(1)}T14:00:00`, end: `${day(1)}T15:00:00`, zone: 'Europe/Bratislava',
    recurrence: { pattern: { type: 'weekly' }, range: { type: 'numbered', numberOfOccurrences: 3, startDate: day(1), recurrenceTimeZone: 'Europe/Bratislava' } } } });
  const own = await uid('Rozbor čísel');
  await weft('cal-edit', own, '--start', `${day(2)} 08:30`);
  expect(posts[1]).toMatchObject({ op: 'update', id: 'Rozbor čísel', event: { start: `${day(2)}T08:30:00`, end: `${day(2)}T09:30:00` } });
  expect((await weft('cal-del', own)).out).toContain('zmazané: Rozbor čísel');
  expect(posts[2]).toMatchObject({ op: 'delete', id: 'Rozbor čísel' });
  expect(ops).toEqual([]);
});

test('a meeting with people, one someone else called and a colleague\'s calendar are refused, nothing goes out', async () => {
  for (const [title, why] of [['Porada', 'pozvaní ľudia (Jana Vzorová)'], ['Školenie', 'Peter Príklad'], ['Dovolenka', 'patrí niekomu inému']] as const) {
    const id = await uid(title);
    for (const args of [['cal-del', id], ['cal-edit', id, '--title', 'Iné']]) {
      const { err, code } = await weft(...args);
      expect(err).toContain(why);
      expect(code).not.toBe(0);
    }
  }
  expect((await weft('cal-add', 'X', '--start', day(1), '--cal', 'Jana')).err).toContain('patrí niekomu inému');
  expect(posts).toEqual([]);
});

test('without the admin\'s consent the own calendar still answers, and it says why Teams is missing', async () => {
  accounts = [{ product: 'teams', login: 'l1', name: 'ja@example.com', errcode: 'SK.KARCHI.NEEDS_CONSENT', error: 'čaká', calendars: [] }];
  const { out, err } = await weft('cal', '--days', '9');
  expect(out).toContain('Hovor s Janou');
  expect(err).toContain('čaká na súhlas správcu firmy');
});
