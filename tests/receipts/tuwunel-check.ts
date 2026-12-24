// What the homeserver makes of read receipts, on a throwaway Tuwunel: the rules `roomUnread` (app/src/main/07-batches.ts)
// and the pretend server's `receipt` (tests/fixtures/homeserver.ts) rest on. A bridge tells how far Karchi read on the
// network by such a receipt. Nothing reaches a real account.
//   TUWUNEL=~/matrix-spike/bin/tuwunel bun tests/receipts/tuwunel-check.ts
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const TUWUNEL = (process.env.TUWUNEL ?? 'tuwunel').replace(/^~/, process.env.HOME ?? '');
const base = mkdtempSync(join(tmpdir(), 'weft-receipts-'));
const probe = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response() });
const port = probe.port;
await probe.stop(true);
const hs = `http://127.0.0.1:${port}`;
const reg = crypto.randomUUID();
let failed = 0;
const check = (ok: boolean, what: string, is?: unknown) => { console.log(`${ok ? 'PASS' : `FAIL (${JSON.stringify(is)})`} ${what}`); if (!ok) failed++; };
writeFileSync(join(base, 'tuwunel.toml'), ['[global]', 'server_name = "weft.test"', `database_path = "${join(base, 'db')}"`, 'address = ["127.0.0.1"]',
  `port = ${port}`, 'allow_registration = true', `registration_token = "${reg}"`, 'allow_federation = false', 'log = "warn"', ''].join('\n'));
const tuwunel = Bun.spawn([TUWUNEL, '-c', join(base, 'tuwunel.toml')], { stdout: 'ignore', stderr: 'ignore' });
try {
  for (let i = 0; !(await fetch(`${hs}/_matrix/client/versions`).then((r) => r.ok, () => false)); i++) { if (i > 120) throw new Error('Tuwunel did not start'); await Bun.sleep(250); }
  const call = async (token: string, method: string, path: string, body?: unknown) =>
    (await (await fetch(`${hs}/_matrix/client/v3${path}`, { method, headers: { authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) })).json()) as Record<string, any>;
  const register = async (username: string) => {
    const first = await call('', 'POST', '/register', { username, password: 'pw-test-only' });
    return String((await call('', 'POST', '/register', { username, password: 'pw-test-only', auth: { type: 'm.login.registration_token', token: reg, session: first.session } })).access_token);
  };
  const me = await register('karchi'), peter = await register('peter');
  const room = String((await call(me, 'POST', '/createRoom', { preset: 'private_chat', invite: ['@peter:weft.test'] })).room_id);
  const at = `/rooms/${encodeURIComponent(room)}`;
  await call(peter, 'POST', `/join/${encodeURIComponent(room)}`, {});
  let txn = 0;
  const say = async () => String((await call(peter, 'PUT', `${at}/send/m.room.message/t${txn++}`, { msgtype: 'm.text', body: 'x' })).event_id);
  const read = (id: string) => call(me, 'POST', `${at}/receipt/m.read/${encodeURIComponent(id)}`, {});
  /** The server's unread count and the message Karchi's receipt is on, as a device that starts anew hears them. */
  const now = async () => {
    const r = (await call(me, 'GET', '/sync?timeout=0')).rooms?.join?.[room];
    const receipts = (r?.ephemeral?.events ?? []).filter((e: any) => e.type === 'm.receipt').flatMap((e: any) => Object.entries(e.content) as [string, any][]) as [string, any][];
    return { count: r?.unread_notifications?.notification_count ?? 0, on: receipts.find(([, kinds]) => kinds['m.read']?.['@karchi:weft.test'])?.[0] };
  };
  const [first, second, third] = [await say(), await say(), await say()];
  check((await now()).count === 3, 'three messages are three unread', await now());
  await read(second!);
  let is = await now();
  check(is.on === second, 'a receipt on the second is kept', is);
  check(is.count === 0, 'and the count starts over although the third came after it, so Weft counts that one itself', is);
  await read(first!);
  is = await now();
  check(is.on === second, 'an older receipt is refused', is);
  const fourth = await say();
  await read(first!);
  is = await now();
  check(is.on === second && is.count === 1, 'also with news after it, whose count it leaves', is);
  await read(fourth);
  is = await now();
  check(is.on === fourth && is.count === 0, 'the newest one reads it all', is);
  void third;
} catch (err) {
  check(false, `${err}`);
} finally {
  tuwunel.kill();
  await tuwunel.exited;
  rmSync(base, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
