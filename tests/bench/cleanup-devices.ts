// Logs out every session tests/bench left on asus's homeserver (device „overenie: meranie“), e.g. after an OOM kill.
// Runs on asus: ssh asus 'bun run -' < tests/bench/cleanup-devices.ts  (tests/bench/run.sh does it)
import { homedir } from 'node:os';
import { join } from 'node:path';

const dir = join(homedir(), 'matrix-spike', 'homeserver');
const base = 'http://127.0.0.1:8008/_matrix/client/v3';
const token = (await Bun.file(join(dir, 'karchi.access_token')).text()).trim();
const call = async (method: string, path: string, body?: unknown) => {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, json: (await r.json().catch(() => ({}))) as { devices?: { device_id: string; display_name?: string }[]; session?: string } };
};
const mine = ((await call('GET', '/devices')).json.devices ?? []).filter((d) => d.display_name === 'overenie: meranie').map((d) => d.device_id);
if (mine.length) {
  const first = await call('POST', '/delete_devices', { devices: mine });
  if (first.status === 401) {
    const password = (await Bun.file(join(dir, 'karchi.password')).text()).trim();
    await call('POST', '/delete_devices', { devices: mine, auth: { type: 'm.login.password', identifier: { type: 'm.id.user', user: 'karchi' }, password, session: first.json.session } });
  }
}
console.log(mine.length ? `cleanup: ${mine.length} stale bench sessions logged out` : 'cleanup: no stale bench sessions');
