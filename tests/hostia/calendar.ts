// Each person of the server has a calendar of their own: bun tests/hostia/calendar.ts (weft-api with the calendar alone)
import { existsSync, mkdtempSync, statSync } from 'node:fs';
import { createConnection } from 'node:net';
import { join } from 'node:path';
import { Server, call, done, freePort, ok } from './harness.ts';

const ROOT = join(import.meta.dir, '..', '..');

{
  await using hs = await Server.start();
  const data = mkdtempSync(join(hs.base, 'cal-'));
  const port = await freePort(); // weft-api with the calendar alone
  await hs.service(['bun', join(ROOT, 'server/api/main.ts'), '--only', 'calendar', '--port', String(port)], { CALENDAR_DATA: data, CALENDAR_HS: hs.url }, port);
  const url = `http://127.0.0.1:${port}/_calendar`;
  const doc = (who: string | null, query = '') => call('GET', `${url}/doc${query}`, undefined, who);
  const ops = (who: string, body: unknown[], query = '') => call('POST', `${url}/ops${query}`, { ops: body }, who);
  const add = (cid: string, name: string) => [{ op: 'addcal', cal: cid, name, color: '#89b4fa' }];
  const event = (cid: string, uid: string) => [{ op: 'put', cal: cid, event: { uid, title: 't', start: '2026-11-27T10:00:00Z', end: '2026-11-27T11:00:00Z' } }];
  const ids = (b: { doc: { calendars: { id: string }[] } }) => b.doc.calendars.map((c) => c.id);

  let [s, b] = await ops(hs.anna[1], [...add('a', 'Annin'), ...event('a', 'a1')]);
  ok('anna adds a calendar', s === 200, b);
  [s, b] = await ops(hs.owner[1], add('k', 'Karchiho'));
  ok('the owner adds one', s === 200, b);
  [s, b] = await doc(hs.anna[1]);
  ok('anna sees only hers', s === 200 && ids(b).join() === 'a', b);
  [s, b] = await doc(hs.boris[1]);
  ok('boris has none', s === 200 && b.doc === null, b);
  [s, b] = await doc(hs.owner[1]);
  ok('the owner sees only his', s === 200 && ids(b).join() === 'k', b);
  [s, b] = await ops(hs.boris[1], [{ op: 'del', cal: 'a', uid: 'a1' }]);
  ok("boris cannot touch anna's event", s === 400 || (s === 200 && !b.doc.calendars.some((c: { id: string }) => c.id === 'a')), [s, b]);
  [s, b] = await doc(hs.anna[1]);
  ok("anna's event is still there", s === 200 && b.doc.calendars[0].events[0].uid === 'a1', b);
  ok("the owner's file stays where it was", existsSync(join(data, 'calendars.json')));
  ok("anna's file is under users/anna", existsSync(join(data, 'users', 'anna', 'calendars.json')));
  ok("anna's folder is hers only", (statSync(join(data, 'users', 'anna')).mode & 0o777) === 0o700);

  [s, b] = await doc(hs.puppet[1], `?user_id=${hs.puppet[2]}`);
  ok("a bridge's ghost has no calendar", s === 401, [s, b]);
  [s, b] = await doc('not-a-token');
  ok('a bad token gets nothing', s === 401, [s, b]);
  [s, b] = await doc(null);
  ok('no token gets nothing', s === 401, [s, b]);
  [s, b] = await doc(hs.dpToken, `?user_id=${hs.anna[0]}`);
  ok("the double puppet acting as anna gets anna's", s === 200 && b.doc.calendars[0].id === 'a', [s, b]);
  [s, b] = await doc(hs.dpToken, `?user_id=${hs.owner[0]}`);
  ok('the double puppet acting as the owner gets his', s === 200 && b.doc.calendars[0].id === 'k', [s, b]);

  const fetches = async (token: string) => { const codes: number[] = []; for (let i = 0; i < 61; i++) codes.push((await call('GET', `${url}/fetch?url=http://127.0.0.1/x.ics`, undefined, token))[0]); return codes; };
  let codes = await fetches(hs.boris[1]);
  ok("a friend's .ics downloads are limited", codes.slice(0, 60).every((c) => c === 400) && codes[60] === 429, codes.slice(-3));
  codes = await fetches(hs.owner[1]);
  ok("the owner's are not", codes.every((c) => c === 400), [...new Set(codes)]);
  // Only the headers: the service answers before reading what is too large.
  const status = await new Promise<number>((resolve, reject) => {
    const c = createConnection({ host: '127.0.0.1', port }, () => {
      c.write(`POST /_calendar/ops HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nAuthorization: Bearer ${hs.anna[1]}\r\nContent-Length: ${21 * 1024 * 1024}\r\n\r\n`);
    });
    let got = '';
    c.on('data', (d) => { got += d; const m = /^HTTP\/1\.1 (\d+)/.exec(got); if (m) { c.destroy(); resolve(Number(m[1])); } });
    c.on('error', reject);
    c.setTimeout(30_000, () => { c.destroy(); reject(new Error('no answer')); });
  });
  ok("a friend's request has a size limit", status === 413, status);
}
done();
