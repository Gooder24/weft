// The Tauri shell from its page's side: a test page on 127.0.0.1 drives window.desktop as Weft's page does and
// reports each check here, then ends the shell's self-test: Beeper (a made-up Beeper folder under a throwaway HOME),
// the board against a fake phone with the LocalSend app (picked, dropped and pasted files, a text, one from the phone,
// what Electron's board left taken over, kept when it quits at once), and that a frame of another origin cannot call it.
//
//   bun desktop/tests/shell.ts <path to the built weft binary>      (Linux: under xvfb-run; Windows and macOS: as is; macOS needs
//   `sudo ifconfig lo0 alias 127.0.0.2` once). A sign-in window against a stand-in site is here for Linux and macOS;
//   Windows has it in windows.ts.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const exe = process.argv[2];
if (!exe) throw new Error('usage: bun desktop/tests/shell.ts <weft binary>');
const home = mkdtempSync(join(tmpdir(), 'weft-shell-'));
const mac = process.platform === 'darwin';
const support = join(home, 'Library', 'Application Support');
const beeper = mac ? join(support, 'BeeperTexts') : process.platform === 'win32' ? join(home, 'AppData', 'Roaming', 'BeeperTexts') : join(home, '.config', 'BeeperTexts');
mkdirSync(join(beeper, 'media', 'local.beeper.com'), { recursive: true });
writeFileSync(join(beeper, 'index.db'), `SQLite format 3\0${'x'.repeat(100)}`);
writeFileSync(join(beeper, 'media', 'local.beeper.com', 'u_photo1'), 'photo-bytes-0123456789');
const win = process.platform === 'win32';
const roaming = join(home, 'AppData', 'Roaming');
// Electron's board (its userData is „Správy“) and the Tauri shell's (its identifier); on Windows under USERPROFILE,
// which the test points at its throwaway HOME (the real AppData did not see the shell's files).
const electronBoard = mac ? join(support, 'Správy') : win ? join(roaming, 'Správy') : join(home, '.config', 'Správy');
const tauriData = mac ? join(support, 'app.weft.desktop') : win ? join(roaming, 'app.weft.desktop') : join(home, '.local', 'share', 'app.weft.desktop');
mkdirSync(electronBoard, { recursive: true });
writeFileSync(join(electronBoard, 'board.json'), JSON.stringify({ lan: false, lanChosen: true, devices: {}, items: [
  { id: 'stary', at: 1, dir: 'in', device: { fingerprint: 'x', alias: 'Starý' }, text: 'z Electronu', status: 'done' }] }));
const downloads = join(home, 'Downloads');
const exportFile = join(electronBoard, 'weft-export.json');

// The phone: LocalSend over HTTP (as with its encryption off; HTTPS is cargo test -p weft-board), it takes everything.
const API = '/api/localsend/v2';
const got = { files: {} as Record<string, Uint8Array>, texts: [] as string[] };
let prepared: { files: Record<string, { id: string; fileName: string; fileType: string; preview?: string }> } | null = null;
const phone = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(req) {
    const u = new URL(req.url);
    const data = new Uint8Array(await req.arrayBuffer());
    if (u.pathname === `${API}/register`) return Response.json({ alias: 'Telefón', version: '2.1', deviceModel: 'Test', deviceType: 'mobile', fingerprint: 'phone-fp', port: phone.port, protocol: 'http', download: false });
    if (u.pathname === `${API}/prepare-upload`) {
      prepared = JSON.parse(new TextDecoder().decode(data));
      const files = Object.values(prepared!.files);
      if (files.length === 1 && files[0].fileType === 'text/plain' && files[0].preview != null) { got.texts.push(files[0].preview); return new Response(null, { status: 204 }); }
      return Response.json({ sessionId: 'S1', files: Object.fromEntries(files.map((f) => [f.id, `tok-${f.id}`])) });
    }
    if (u.pathname === `${API}/upload`) {
      const f = prepared?.files[u.searchParams.get('fileId')!];
      if (!f || u.searchParams.get('token') !== `tok-${f.id}`) return new Response(null, { status: 403 });
      got.files[f.fileName] = data;
      return new Response(null, { status: 200 });
    }
    return new Response(null, { status: 404 });
  },
});
const spare = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('') });
const boardPort = spare.port;
spare.stop(true);
/** A big file the page makes (several 4 MiB pieces): byte i is i * 7 mod 256. */
const BIG = 9 * 1024 * 1024 + 123;
const big = () => { const b = new Uint8Array(BIG); for (let i = 0; i < BIG; i++) b[i] = (i * 7) & 255; return b; };
const outCopies = () => { try { return readdirSync(join(tauriData, 'board-out')).length; } catch { return 0; } };

const results: { name: string; ok: boolean; detail?: string }[] = [];
const page = (other: string, login: string) => `<!doctype html><meta charset="utf-8"><title>shell test</title>
<iframe src="${other}/frame"></iframe>
<script>
const report = (name, ok, detail) => fetch('/report', { method: 'POST', body: JSON.stringify({ name, ok, detail: detail && String(detail) }) });
(async () => {
  try {
    // Electron's localStorage comes in on the first load; a key the app removes then stays removed on a reload
    if (!sessionStorage.getItem('test:reloaded')) {
      await report("what Electron's main window kept is there", localStorage.getItem('ep_moved') === 'z Electronu', localStorage.getItem('ep_moved'));
      localStorage.removeItem('ep_moved');
      sessionStorage.setItem('test:reloaded', '1');
      location.reload();
      return;
    }
    await report("a key removed after Electron's import does not come back on a reload", localStorage.getItem('ep_moved') === null, localStorage.getItem('ep_moved'));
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

    // The board.
    await report('the page has the board', typeof desktop.board?.send === 'function' && typeof desktop.board.call === 'function');
    const events = [];
    desktop.board.on((ev) => events.push(ev));
    const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
    const until = async (fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await sleep(100); } };
    const st = await until(async () => { const s = await desktop.board.call('scan'); return s.devices.find((d) => d.alias === 'Telefón') && s; });
    const phone = st?.devices.find((d) => d.alias === 'Telefón');
    await report('the board finds LocalSend on a tailnet device and makes it a default', !!phone && phone.default && phone.online, JSON.stringify(phone));
    await report('it says where it listens and saves', st?.me.listening && st.me.port === ${boardPort} && st.me.dir === ${JSON.stringify(downloads)}, JSON.stringify(st?.me));
    await report("what Electron's board had is there", !!st?.items.find((x) => x.id === 'stary' && x.text === 'z Electronu'), JSON.stringify(st?.items.map((x) => x.id)));
    const done = (id) => until(async () => (await desktop.board.call('state')).items.find((x) => x.id === id && x.status === 'done'));
    // picked in a file input
    const input = document.createElement('input');
    input.type = 'file';
    const big = new Uint8Array(${BIG}); for (let i = 0; i < ${BIG}; i++) big[i] = (i * 7) & 255;
    const picked = new DataTransfer(); picked.items.add(new File([big], 'foto z výletu.jpg', { type: 'image/jpeg' })); input.files = picked.files;
    const a = await desktop.board.send({ files: input.files });
    await report('a picked file (several pieces) is sent', !!a?.id && !!(await done(a.id)), JSON.stringify(a));
    await report('the page heard it went', events.some((e) => e.type === 'sent' && e.item.id === a?.id));
    // dropped
    const zone = document.createElement('div');
    document.body.append(zone);
    let dropped = null;
    zone.addEventListener('drop', (e) => { e.preventDefault(); dropped = desktop.board.send({ files: e.dataTransfer.files }); });
    const drop = new DataTransfer(); drop.items.add(new File(['dropnuté'], 'dropnute.txt', { type: 'text/plain' }));
    zone.dispatchEvent(new DragEvent('drop', { dataTransfer: drop, bubbles: true, cancelable: true }));
    const b = await dropped;
    await report('a dropped file is sent', !!b?.id && !!(await done(b.id)), JSON.stringify(b));
    // pasted
    let pasted = null;
    document.addEventListener('paste', (e) => { pasted = desktop.board.send({ files: e.clipboardData.files }); }, { once: true });
    const clip = new DataTransfer(); clip.items.add(new File([new Uint8Array([1, 2, 3, 4])], 'image.png', { type: 'image/png' }));
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: clip, bubbles: true }));
    const c = await pasted;
    await report('a pasted picture is sent', !!c?.id && !!(await done(c.id)), JSON.stringify(c));
    const before = await (await fetch('/copies')).json();
    const removed = await desktop.board.call('remove', c.id);
    const after = await (await fetch('/copies')).json();
    await report('Delete takes it off the board with its copy', removed === true && before === 3 && after === 2, JSON.stringify({ removed, before, after }));
    const t = await desktop.board.send({ text: 'kód 4821 https://example.com' });
    await report('a text is sent', !!t?.id && !!(await done(t.id)));
    const forged = await Promise.allSettled([
      desktop.board.call('send', { files: [{ path: '/etc/hostname' }] }),
      desktop.board.send({ files: [{ path: '/etc/hostname' }] }),
      window.__TAURI_INTERNALS__.invoke('board_send', { files: ['/etc/hostname'], text: null, to: null }),
    ]).then((r) => r.map((x) => x.status));
    await report('the page names no path of its own', forged.every((x) => x === 'rejected'), JSON.stringify(forged));
    // the phone sends a file
    const sent = await (await fetch('/phone-send')).json();
    const arrived = await until(() => events.some((e) => e.type === 'arrived' && e.item.files?.[0]?.name === 'z mobilu.txt'));
    await report('a file from the phone arrives and the page hears of it', sent.status === 200 && !!arrived, JSON.stringify(sent));
    // a photo, a video and an MP3 from the phone: the page's <img>, <video> and <audio> load them from the shell's address
    await fetch('/phone-media');
    const arrivedMedia = await until(async () => (await desktop.board.call('state')).items.find((x) => x.dir === 'in' && x.files?.length === 3 && x.files.every((f) => f.done)));
    const urls = arrivedMedia ? await Promise.all([0, 1, 2].map((i) => desktop.board.call('media', arrivedMedia.id, i))) : [];
    await report('the page gets an address of each arrived file', urls.length === 3 && urls.every((u) => typeof u === 'string'), JSON.stringify(urls));
    const pic = await new Promise((ok) => { const i = new Image(); i.onload = () => ok(i.naturalWidth); i.onerror = () => ok('error'); i.src = urls[0]; setTimeout(() => ok('timeout'), 8000); });
    await report('the photo shows as a picture', pic === 320, String(pic));
    const vid = await new Promise((ok) => { const v = document.createElement('video'); v.muted = true; v.preload = 'metadata';
      v.onloadedmetadata = () => { const w = v.videoWidth; v.onseeked = () => ok(w + ' seeked'); v.currentTime = 1.5; };
      v.onerror = () => ok('error ' + v.error?.code); v.src = urls[1]; document.body.append(v); setTimeout(() => ok('timeout'), 8000); });
    // WebKitGTK (Linux, a developer's build) plays no video from a custom scheme; WebView2 (Windows) does.
    if (navigator.userAgent.includes('Windows')) await report('the video loads and seeks', vid === '320 seeked', String(vid));
    const part = await fetch(urls[2], { headers: { Range: 'bytes=0-9' } }).then(async (r) => [r.status, r.headers.get('content-range'), [...new Uint8Array(await r.arrayBuffer())].slice(0, 3).join(',')], (e) => [String(e)]);
    await report('a part of the MP3 (its tag, for the cover)', part[0] === 206 && String(part[1]).startsWith('bytes 0-9/') && part[2] === '73,68,51', JSON.stringify(part));
    const none = await desktop.board.call('media', 'nic', 0);
    const stranger = urls[0] ? await fetch(urls[0].split('/file/')[0] + '/file/nic/0').then((r) => r.status, () => 'refused') : 'no address';
    await report('a file the board does not hold has no address', none === null && (stranger === 404 || stranger === 'refused'), JSON.stringify([none, stranger]));
    // a sign-in window: the fields the bridge asked for come back, and its end touches nothing of Weft's own page
    if (${JSON.stringify(login)}) {
      localStorage.setItem('ep_own', 'ostane');
      const field = (id, source) => ({ id, required: true, sources: [source] });
      const spec = { url: ${JSON.stringify(login)}, title: 'Prihlásenie', fields: [field('session', { type: 'cookie', name: 'session', cookie_domain: 'localhost' }),
        field('tok', { type: 'local_storage', name: 'tok' }), field('auth', { type: 'request_header', name: 'Authorization', request_url_regex: '/api/me' })] };
      for (const round of ['first', 'second']) {
        const signed = await desktop.collect(spec).catch((e) => String(e));
        await report('a sign-in window gives what it was asked for (' + round + ')', signed.session === 's3ss' && signed.tok === 'l0cal' && signed.auth === 'Bearer t0k', JSON.stringify(signed));
      }
      await report("Weft's own data outlives a sign-in", localStorage.getItem('ep_own') === 'ostane', localStorage.getItem('ep_own'));
    }
    // quitting right after a change keeps it (the shell waits for the board's last write)
    const last = await desktop.board.send({ text: 'posledné pred zatvorením' });
    await fetch('/last?id=' + encodeURIComponent(last?.id || ''));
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
// The stand-in for a network's sign-in page: another host name than Weft's page, as in life.
const starts: { cookie: string; ua: string }[] = [];
const login = win ? null : Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch(req) {
    const u = new URL(req.url);
    if (u.pathname === '/start') {
      starts.push({ cookie: req.headers.get('cookie') || '', ua: req.headers.get('user-agent') || '' });
      return new Response(`<!doctype html><p>Prihlásenie</p><script>
        document.cookie = 'session=s3ss; Path=/; Max-Age=3600';
        localStorage.setItem('tok', 'l0cal');
        fetch('/api/me', { headers: { Authorization: 'Bearer t0k' } }).finally(() => setTimeout(() => { location.href = '/done'; }, 100));
      </script>`, { headers: { 'content-type': 'text/html', 'set-cookie': 'datr=dev1; Path=/; Max-Age=3600' } });
    }
    return new Response('<!doctype html><p>hotovo</p>', { headers: { 'content-type': 'text/html' } });
  },
});
let lastId = '';
/** The phone sends the board a file over HTTPS, as LocalSend does. */
async function phoneSends() {
  const post = async (p: string, body: BodyInit) => {
    const r = await fetch(`https://127.0.0.1:${boardPort}${API}/${p}`, { method: 'POST', body, tls: { rejectUnauthorized: false } } as RequestInit);
    return { status: r.status, data: r.status === 200 ? await r.json().catch(() => null) : null };
  };
  const prep = await post('prepare-upload', JSON.stringify({ info: { alias: 'Telefón', fingerprint: 'phone-fp', port: phone.port, protocol: 'http' }, files: { a: { id: 'a', fileName: 'z mobilu.txt', size: 5, fileType: 'text/plain' } } }));
  if (prep.status !== 200) return prep;
  return post(`upload?sessionId=${prep.data.sessionId}&fileId=a&token=${prep.data.files.a}`, 'ahoj!');
}
/** The phone sends a photo, a video and an MP3 (tests/fixtures/board). */
async function phoneSendsMedia() {
  const dir = join(import.meta.dir, '../../tests/fixtures/board');
  const files = Object.fromEntries(['fotka.jpg', 'klip.webm', 'pesnicka.mp3'].map((n, i) => [`m${i}`, readFileSync(join(dir, n))]));
  const names = ['fotka.jpg', 'klip.webm', 'pesnicka.mp3'];
  const post = (p: string, body: BodyInit) => fetch(`https://127.0.0.1:${boardPort}${API}/${p}`, { method: 'POST', body, tls: { rejectUnauthorized: false } } as RequestInit);
  const prep = await (await post('prepare-upload', JSON.stringify({ info: { alias: 'Telefón', fingerprint: 'phone-fp', port: phone.port, protocol: 'http' },
    files: Object.fromEntries(Object.entries(files).map(([id, b], i) => [id, { id, fileName: names[i], size: b.length, fileType: 'application/octet-stream' }])) }))).json();
  for (const [id, b] of Object.entries(files)) await post(`upload?sessionId=${prep.sessionId}&fileId=${id}&token=${prep.files[id]}`, b);
}
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(req) {
    const u = new URL(req.url);
    if (u.pathname === '/report') { results.push(await req.json()); return new Response('ok'); }
    if (u.pathname === '/copies') return Response.json(outCopies());
    if (u.pathname === '/last') { lastId = u.searchParams.get('id') || ''; return new Response('ok'); }
    if (u.pathname === '/phone-send') return Response.json(await phoneSends());
    if (u.pathname === '/phone-media') { await phoneSendsMedia(); return new Response('ok'); }
    return new Response(page(`http://127.0.0.1:${other.port}`, login ? `http://localhost:${login.port}/start` : ''), { headers: { 'content-type': 'text/html' } });
  },
});
const out = join(home, 'selftest.txt');
// Electron's export (main.js exportForTauri), made up: the page's localStorage and a login profile's cookie
writeFileSync(exportFile, JSON.stringify({ version: 1, origin: `http://127.0.0.1:${server.port}`, localStorage: { ep_moved: 'z Electronu' }, cookies: { 'login-login.weft.test': [{ name: 'olddev', value: '1', domain: 'login.weft.test', path: '/', secure: true, httpOnly: false }],
  'login-done.weft.test': [{ name: 'old', value: '1', domain: 'done.weft.test', path: '/', secure: true, httpOnly: false }] } }));
// a profile that took Electron's cookies in on an earlier start (the export stayed then) and stopped before its staged
// file went: they are not staged or applied again, and the file left beside the mark goes
const doneProfile = join(tauriData, 'profiles', 'login-done.weft.test');
mkdirSync(doneProfile, { recursive: true });
writeFileSync(join(doneProfile, 'import-cookies.applied'), '');
writeFileSync(join(doneProfile, 'import-cookies.json'), JSON.stringify([{ name: 'old', value: '1', domain: 'done.weft.test', path: '/', secure: true, httpOnly: false }]));
const env: Record<string, string | undefined> = { ...process.env, HOME: home, USERPROFILE: home, APPDATA: roaming, SPRAVY_URL: `http://127.0.0.1:${server.port}/`, SPRAVY_SELFTEST: 'page', SPRAVY_SELFTEST_OUT: out, SPRAVY_SELFTEST_WAIT: '80', SPRAVY_LOGIN_VIA: '',
  SPRAVY_BOARD_TEST: JSON.stringify({ self: '127.0.0.2', peers: [{ ip: '127.0.0.1', online: true }], hosts: ['127.0.0.1'], port: boardPort, probePort: phone.port, downloads }) };
for (const k of ['XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_DOWNLOAD_DIR']) delete env[k];
const p = Bun.spawn([exe], { env, stdout: 'ignore', stderr: 'pipe' });
const timer = setTimeout(() => p.kill(), 90_000);
await p.exited;
clearTimeout(timer);
server.stop(true);
other.stop(true);
phone.stop(true);
login?.stop(true);
let ended = '';
try { ended = readFileSync(out, 'utf8').trim(); } catch {}
results.push({ name: 'a frame of another origin cannot call the shell', ok: fromFrame === 'refused' || fromFrame === 'no ipc', detail: fromFrame });
const same = (x: Uint8Array | undefined, y: Uint8Array) => !!x && x.length === y.length && x.every((v, i) => v === y[i]);
results.push({ name: 'the phone has the picked, dropped and pasted files whole', ok: same(got.files['foto z výletu.jpg'], big()) && new TextDecoder().decode(got.files['dropnute.txt']) === 'dropnuté' && same(got.files['image.png'], new Uint8Array([1, 2, 3, 4])), detail: JSON.stringify(Object.fromEntries(Object.entries(got.files).map(([k, v]) => [k, v.length]))) });
results.push({ name: 'Electron\'s export is gone once taken, its cookies wait for their profile', ok: !existsSync(exportFile) && existsSync(join(tauriData, 'profiles', 'login-login.weft.test', 'import-cookies.json')) });
results.push({ name: 'a profile that already took Electron\'s cookies in does not get them again, a file left beside its mark goes', ok: !existsSync(join(doneProfile, 'import-cookies.json')) });
results.push({ name: 'the phone has the text', ok: got.texts[0] === 'kód 4821 https://example.com', detail: JSON.stringify(got.texts) });
const landed = join(downloads, 'z mobilu.txt');
results.push({ name: 'the phone\'s file is in Downloads', ok: existsSync(landed) && readFileSync(landed, 'utf8') === 'ahoj!' });
let kept = false;
try { kept = !!lastId && JSON.parse(readFileSync(join(tauriData, 'board.json'), 'utf8')).items.some((x: { id: string }) => x.id === lastId); } catch {}
results.push({ name: 'a change right before quitting is in board.json', ok: kept, detail: lastId });
if (login) {
  results.push({ name: "after a sign-in only the device's id stays in its window", ok: starts.length === 2 && starts[0].cookie === '' && starts[1].cookie === 'datr=dev1', detail: JSON.stringify(starts.map((s) => s.cookie)) });
  if (mac) results.push({ name: 'the sign-in window says it is Safari', ok: starts.every((s) => /Version\/[\d.]+ Safari\//.test(s.ua) && !s.ua.includes('Chrome')), detail: starts[0]?.ua });
}
let fails = ended === 'selftest ok' ? 0 : 1;
for (const r of results) { if (!r.ok) fails++; console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.name}${!r.ok && r.detail ? ` · ${r.detail}` : ''}`); }
console.log(`${ended || 'the shell did not end its self-test'}; ${results.length} checks, ${fails ? `${fails} failed` : 'all good'}`);
const copies = (await Array.fromAsync(new Bun.Glob('weft-beeper-*').scan({ cwd: tmpdir(), onlyFiles: false }))).length;
if (copies) { console.log(`FAIL ${copies} Beeper copies left in ${tmpdir()}`); fails++; }
if (fails && login) try { console.log(readFileSync(join(home, '.cache', 'spravy', 'login.log'), 'utf8')); } catch {} // the stand-in's own
if (fails && win) {
  // where the shell did keep its files, if not where the test looks
  const where = (dir: string) => { try { return Array.from(new Bun.Glob('**/board.json').scanSync({ cwd: dir, dot: true })).map((f) => join(dir, f)); } catch { return []; } };
  console.log('board.json found:', JSON.stringify([home, process.env.APPDATA ?? '', process.env.LOCALAPPDATA ?? '', tmpdir()].flatMap((d) => d ? where(join(d, d === home ? '' : 'app.weft.desktop')).concat(d === tmpdir() ? where(join(d, 'weft')) : []) : [])));
}
rmSync(home, { recursive: true, force: true });
process.exit(fails || results.length < (win ? 31 : mac ? 35 : 34) ? 1 : 0);
