// The Tauri shell from its page's side: a test page on 127.0.0.1 drives window.desktop as Weft's page does and
// reports each check here, then ends the shell's self-test. Today: Beeper (a made-up Beeper folder under a throwaway
// HOME) and that a frame of another origin cannot call the shell.
//
//   bun desktop/tests/shell.ts <path to the built weft binary>      (Linux: under xvfb-run; Windows: as is)
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const exe = process.argv[2];
if (!exe) throw new Error('usage: bun desktop/tests/shell.ts <weft binary>');
const home = mkdtempSync(join(tmpdir(), 'weft-shell-'));
const beeper = process.platform === 'win32' ? join(home, 'AppData', 'Roaming', 'BeeperTexts') : join(home, '.config', 'BeeperTexts');
mkdirSync(join(beeper, 'media', 'local.beeper.com'), { recursive: true });
writeFileSync(join(beeper, 'index.db'), `SQLite format 3\0${'x'.repeat(100)}`);
writeFileSync(join(beeper, 'media', 'local.beeper.com', 'u_photo1'), 'photo-bytes-0123456789');

const results: { name: string; ok: boolean; detail?: string }[] = [];
const page = (other: string) => `<!doctype html><meta charset="utf-8"><title>shell test</title>
<iframe src="${other}/frame"></iframe>
<script>
const report = (name, ok, detail) => fetch('/report', { method: 'POST', body: JSON.stringify({ name, ok, detail: detail && String(detail) }) });
(async () => {
  try {
    await report('the page has window.desktop', typeof window.desktop?.beeperFind === 'function');
    const found = await desktop.beeperFind();
    await report('Beeper found and copied', found.found && !found.running && found.files['index.db'] === 116, JSON.stringify(found));
    const media = await desktop.beeperMedia(['u_photo1', '../index.db', 'u_missing']);
    await report('only the plain cached file', JSON.stringify(media) === '{"u_photo1":22}', JSON.stringify(media));
    const head = new TextDecoder().decode(await desktop.beeperPiece('index.db', 0, 15));
    await report('a piece of the copy, as bytes', head === 'SQLite format 3', head);
    const piece = new TextDecoder().decode(await desktop.beeperPiece('media/u_photo1', 6, 5));
    await report('a piece of a media file', piece === 'bytes', piece);
    let refused = false; try { await desktop.beeperPiece('media/../index.db', 0, 5); } catch { refused = true; }
    await report('another name is refused', refused);
    await desktop.beeperDone();
    await new Promise((ok) => setTimeout(ok, 5000)); // the frame tells its own server (below)
  } catch (e) { await report('page error', false, e?.message || e); }
  window.selftestDone();
})();
</script>`;
const frame = `<!doctype html><script>
(async () => {
  let r = 'no ipc';
  // refused, or never answered (WebView2 and WebKitGTK give a cross-origin frame no IPC answer): either way not allowed
  try { if (window.__TAURI_INTERNALS__) r = await Promise.race([window.__TAURI_INTERNALS__.invoke('beeper_find').then(() => 'allowed'), new Promise((ok) => setTimeout(() => ok('refused'), 3000))]); } catch { r = 'refused'; }
  fetch('/frame?r=' + encodeURIComponent(window.desktop ? 'has desktop' : r));
})();
</script>`;
let fromFrame = 'the frame never answered';
const other = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch(req) {
    const u = new URL(req.url);
    if (u.pathname === '/frame' && u.searchParams.has('r')) fromFrame = u.searchParams.get('r')!;
    return new Response(frame, { headers: { 'content-type': 'text/html' } });
  },
});
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(req) {
    const u = new URL(req.url);
    if (u.pathname === '/report') { results.push(await req.json()); return new Response('ok'); }
    return new Response(page(`http://127.0.0.1:${other.port}`), { headers: { 'content-type': 'text/html' } });
  },
});
const out = join(home, 'selftest.txt');
const env = { ...process.env, HOME: home, USERPROFILE: home, APPDATA: join(home, 'AppData', 'Roaming'), SPRAVY_URL: `http://127.0.0.1:${server.port}/`, SPRAVY_SELFTEST: 'page', SPRAVY_SELFTEST_OUT: out };
const p = Bun.spawn([exe], { env, stdout: 'ignore', stderr: 'pipe' });
const timer = setTimeout(() => p.kill(), 90_000);
await p.exited;
clearTimeout(timer);
server.stop(true);
other.stop(true);
let ended = '';
try { ended = readFileSync(out, 'utf8').trim(); } catch {}
results.push({ name: 'a frame of another origin cannot call the shell', ok: fromFrame === 'refused' || fromFrame === 'no ipc', detail: fromFrame });
let fails = ended === 'selftest ok' ? 0 : 1;
for (const r of results) { if (!r.ok) fails++; console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.name}${!r.ok && r.detail ? ` · ${r.detail}` : ''}`); }
console.log(`${ended || 'the shell did not end its self-test'}; ${results.length} checks, ${fails ? `${fails} failed` : 'all good'}`);
const copies = (await Array.fromAsync(new Bun.Glob('weft-beeper-*').scan({ cwd: tmpdir(), onlyFiles: false }))).length;
if (copies) { console.log(`FAIL ${copies} Beeper copies left in ${tmpdir()}`); fails++; }
rmSync(home, { recursive: true, force: true });
process.exit(fails || results.length < 7 ? 1 : 0);
