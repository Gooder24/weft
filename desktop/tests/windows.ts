// The shell's login, call and follow windows (src/login.rs, src/calls.rs) from Weft's page, against stand-ins for
// the sites, on Windows (WebView2 and its DevTools protocol; the Linux build has neither). Nothing reaches a real
// site: every window goes out through a stand-in for `ssh -D` (tests/fixtures/fake-ssh.ts, SPRAVY_SSH) that sends
// each connection to this test's own servers, so www.messenger.com and the rest are served here with a certificate
// made for the run. Two runs of the shell: with the tunnel, and with one that cannot start.
//
//   bun desktop/tests/windows.ts <path to weft.exe>      (needs openssl on PATH; runs only where CI is set)
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const exe = process.argv[2];
if (!exe) throw new Error('usage: bun desktop/tests/windows.ts <weft binary>');
const win = process.platform === 'win32';
if (win && !process.env.CI) {
  console.error('On Windows this test starts real WebView2 windows and ssh stand-ins: it runs only where CI is set.');
  process.exit(2);
}
const home = mkdtempSync(join(tmpdir(), 'weft-windows-'));
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.7390.54 Safari/537.36';

// a certificate for every stand-in site (the shell's self-test takes any)
const key = join(home, 'site.key');
const crt = join(home, 'site.crt');
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', crt, '-days', '2', '-subj', '/CN=weft-test'], { stdio: 'ignore' });
// the stand-in for ssh
const ssh = join(home, 'bin', win ? 'ssh.exe' : 'ssh');
mkdirSync(dirname(ssh), { recursive: true });
const built = spawnSync('bun', ['build', '--compile', join(import.meta.dir, 'fixtures', 'fake-ssh.ts'), '--outfile', ssh], { stdio: 'inherit' });
if (built.status !== 0) throw new Error('fake ssh did not build');
const sshLog = join(home, 'ssh.log');

type Hit = { host: string; path: string; ua: string; chua: string; cookie: string; auth: string; dest: string; purpose: string };
const hits: Hit[] = [];
const reports: Record<string, unknown> = {};
let leak = 0;
const sig = new Map<string, string>();

const html = (body: string, headers: Record<string, string> = {}) => new Response(`<!doctype html><meta charset="utf-8"><title>test</title>${body}`, { headers: { 'content-type': 'text/html', ...headers } });
const js = (code: string) => new Response(code, { headers: { 'content-type': 'text/javascript' } });
const say = (name: string) => `const say = (k, v) => fetch('/r?k=' + encodeURIComponent(k), { method: 'POST', body: JSON.stringify(v) }); const NAME = ${JSON.stringify(name)};`;
const uaReport = `({ ua: navigator.userAgent, brands: navigator.userAgentData && navigator.userAgentData.brands, platform: navigator.userAgentData && navigator.userAgentData.platform })`;

async function site(req: Request): Promise<Response> {
  const u = new URL(req.url);
  const host = (req.headers.get('host') || '').split(':')[0];
  hits.push({ host, path: u.pathname, ua: req.headers.get('user-agent') || '', chua: req.headers.get('sec-ch-ua') || '', cookie: req.headers.get('cookie') || '', auth: req.headers.get('authorization') || '', dest: req.headers.get('sec-fetch-dest') || '', purpose: req.headers.get('sec-purpose') || req.headers.get('purpose') || '' });
  if (u.pathname === '/r') { reports[`${host}${u.searchParams.get('k')}`] = await req.json().catch(() => null); return new Response('ok'); }
  if (host === 'login.weft.test') {
    // strict CSP like Discord's: no inline script, connections to its own origin only
    const csp = { 'content-security-policy': "default-src 'self'; script-src 'self'; frame-src https://frame.weft.test; connect-src 'self'" };
    if (u.pathname === '/start') return html('<p>Prihlásenie</p><iframe src="https://frame.weft.test/f"></iframe><script src="/app.js"></script>', {
      ...csp, 'set-cookie': 'datr=dev1; Secure; Path=/; Max-Age=3600',
    });
    if (u.pathname === '/app.js') return js(`${say('login')}
      document.cookie = 'session=s3ss; Secure; Path=/; Max-Age=3600';
      localStorage.setItem('tok', 'l0cal');
      say('/page', ${uaReport});
      (async () => {
        let ipc = 'no ipc';
        // a command with no guard of its own: only the shell's permissions (no IPC for remote pages) can refuse it
        try { if (window.__TAURI_INTERNALS__) { await window.__TAURI_INTERNALS__.invoke('moved_done'); ipc = 'called'; } } catch (e) { ipc = 'refused: ' + String(e && e.message || e); }
        await say('/ipc', ipc);
        const x = new XMLHttpRequest(); x.open('GET', '/api/me'); x.setRequestHeader('Authorization', 'Bearer t0k'); x.send();
        await fetch('/api/other', { headers: { Authorization: 'Bearer wrong' } }).catch(() => {});
        // before the shell's first look (1.5 s): what the page saw must survive the navigation
        setTimeout(() => { location.href = '/done'; }, 100);
      })();`);
    if (u.pathname === '/api/me' || u.pathname === '/api/other') return Response.json({});
    if (u.pathname === '/done') return html('<p>hotovo</p>', csp);
    if (u.pathname === '/again') return html('<meta http-equiv="refresh" content="1;url=/again-done"><p>znova</p>', csp);
    if (u.pathname === '/again-done' || u.pathname === '/wait') return html('<p>…</p>', csp);
  }
  if (host === 'frame.weft.test') {
    if (u.pathname === '/f') return html('<script src="/f.js"></script>');
    if (u.pathname === '/f.js') return js(`${say('frame')} say('/frame', ${uaReport});`);
  }
  if (host === 'www.messenger.com') {
    // a signalling box for the call between the chat and its call window: each offer and answer is read once
    if (u.pathname === '/sig') {
      const k = u.searchParams.get('k') || '';
      if (req.method === 'POST') { sig.set(k, await req.text()); return new Response('ok'); }
      const v = sig.get(k);
      if (v === undefined) return new Response(null, { status: 204 });
      sig.delete(k);
      return new Response(v, { headers: { 'content-type': 'application/json' } });
    }
    const camera = `const cam = () => navigator.mediaDevices.getUserMedia({ audio: true, video: true }).then((s) => { s.getTracks().forEach((t) => t.stop()); return 'ok'; }, (e) => e.name);
      const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
      const call = async (offers) => {
        const media = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
        const pc = new RTCPeerConnection();
        media.getTracks().forEach((t) => pc.addTrack(t, media));
        const gathered = () => new Promise((ok) => { if (pc.iceGatheringState === 'complete') ok(); pc.addEventListener('icegatheringstatechange', () => pc.iceGatheringState === 'complete' && ok()); setTimeout(ok, 5000); });
        const put = (k, v) => fetch('/sig?k=' + k, { method: 'POST', body: JSON.stringify(v) });
        const take = async (k) => { for (let i = 0; i < 150; i++) { const r = await fetch('/sig?k=' + k); if (r.status === 200) return r.json(); await wait(200); } throw new Error('no ' + k); };
        if (offers) { await pc.setLocalDescription(await pc.createOffer()); await gathered(); await put('offer', pc.localDescription); await pc.setRemoteDescription(await take('answer')); }
        else { await pc.setRemoteDescription(await take('offer')); await pc.setLocalDescription(await pc.createAnswer()); await gathered(); await put('answer', pc.localDescription); }
        let got = {};
        for (let i = 0; i < 40; i++) {
          await wait(500);
          got = { state: pc.connectionState, frames: 0, audio: 0 };
          (await pc.getStats()).forEach((r) => { if (r.type === 'inbound-rtp' && r.kind === 'video') got.frames = r.framesDecoded || 0; if (r.type === 'inbound-rtp' && r.kind === 'audio') got.audio = r.packetsReceived || 0; });
          if (got.frames > 10 && got.audio > 10) break;
        }
        setTimeout(() => { pc.close(); media.getTracks().forEach((t) => t.stop()); }, 3000);
        return got;
      };
      const rtc = (offers) => call(offers).then((r) => say('/rtc/' + NAME, r), (e) => say('/rtc/' + NAME, { error: String(e && e.message || e) }));`;
    if (u.pathname === '/t/123') return html(`<p>chat</p><script>${say('chat')} ${camera}
      (async () => {
        await say('/camera/chat', await cam());
        if (sessionStorage.getItem('tried')) return;
        sessionStorage.setItem('tried', '1');
        // finished (or given up) before the page moves on: a navigation must not cancel it before it is tried
        await say('/leak-try', await Promise.race([
          fetch('http://127.0.0.1:${appPort()}/leak', { mode: 'no-cors', cache: 'no-store' }).then(() => 'answered', () => 'failed'),
          new Promise((r) => setTimeout(() => r('timeout'), 8000)),
        ]));
        window.open('/t/124');
        window.open('/groupcall/ROOM:1/');
        location.href = '/marketplace';
        setTimeout(() => say('/still', location.pathname), 3000);
        rtc(true);
      })();</script>`);
    if (u.pathname.startsWith('/groupcall/')) return html(`<p>call</p><script>${say('call')} ${camera} cam().then((r) => say('/camera/popup', r)).then(() => rtc(false));</script>`);
    return html('<p>elsewhere</p>');
  }
  if (host === 'discord.com' && u.pathname === '/channels/@me/555') {
    return html(`<div style="height:300px"></div><button aria-label="Start Voice Call" style="position:fixed;left:400px;top:20px;width:40px;height:40px">📞</button>
      <script>${say('discord')} let moves = 0; addEventListener('mousemove', (e) => { if (e.isTrusted) moves++; });
      document.querySelector('button').addEventListener('click', (e) => say('/click', { trusted: e.isTrusted, moves }));</script>`);
  }
  if (host === 'www.instagram.com' && u.pathname === '/someone/') {
    return html(`<header><h2>Some One</h2><button>Follow</button><a href="/explore/">Explore</a></header><main id="other">Iné veci</main>
      <script>${say('follow')} setTimeout(() => say('/look', { button: getComputedStyle(document.querySelector('button')).visibility, other: getComputedStyle(document.getElementById('other')).visibility, at: location.pathname }), 4000);</script>`);
  }
  return html('<p>nič</p>');
}
const tls = Bun.serve({ hostname: '127.0.0.1', port: 0, tls: { cert: Bun.file(crt), key: Bun.file(key) }, fetch: site });
const plain = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: site });

const loginLog = () => { try { return readFileSync(join(home, '.cache', 'spravy', 'login.log'), 'utf8'); } catch { return ''; } };
const sshLines = () => { try { return readFileSync(sshLog, 'utf8').split('\n').filter(Boolean); } catch { return []; } };
const results: { name: string; ok: boolean; detail?: string }[] = [];

// Weft's page: drives window.desktop and reports here.
const page = (mode: string) => `<!doctype html><meta charset="utf-8"><title>windows test</title><script>
const report = (name, ok, detail) => fetch('/report', { method: 'POST', body: JSON.stringify({ name, ok: !!ok, detail: detail === undefined ? undefined : String(detail) }) });
const state = () => fetch('/state').then((r) => r.json());
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (fn, ms = 30000) => { const end = Date.now() + ms; for (;;) { const v = await fn(await state()); if (v || Date.now() > end) return v; await sleep(300); } };
const UA = ${JSON.stringify(UA)};
const login = (extra) => ({ url: 'https://login.weft.test/start', title: 'Prihlásenie: Test', user_agent: UA, wait_for_url_pattern: '^https://login\\\\.weft\\\\.test/done', fields: [
  { id: 'token', required: true, sources: [{ type: 'request_header', name: 'Authorization', request_url_regex: '/api/me' }] },
  { id: 'session', required: true, sources: [{ type: 'cookie', name: 'session', cookie_domain: 'login.weft.test' }] },
  { id: 'ls', required: true, sources: [{ type: 'local_storage', name: 'tok' }] },
], initial_cookies: [{ name: 'pre', value: '1', domain: 'login.weft.test', secure: true }], ...extra });
// a call that never answers is a failed check, not a stuck test
const tryIt = (p, ms = 90000) => Promise.race([p.then((v) => ({ ok: v }), (e) => ({ error: String(e && e.message || e) })), sleep(ms).then(() => ({ error: 'no answer in ' + ms / 1000 + ' s' }))]);
(async () => {
  try {
    if (${JSON.stringify(mode)} === 'notunnel') {
      const l = await tryIt(desktop.collect(login({})));
      await report('no tunnel: the login window does not open', l.error && /tunel/.test(l.error), JSON.stringify(l));
      await tryIt(desktop.call({ network: 'messenger', id: '123' }));
      const s = await until((s) => /call messenger tunnel failed/.test(s.log) && s);
      await report('no tunnel: the call window says why and reaches nothing', !!s && s.hits.length === 0, s && s.hits.length);
      return;
    }
    // login
    const got = await tryIt(desktop.collect(login({})));
    await report('login: the bridge gets the header, cookie and localStorage', got.ok && got.ok.token === 'Bearer t0k' && got.ok.session === 's3ss' && got.ok.ls === 'l0cal', JSON.stringify(got.ok ? Object.keys(got.ok) : got));
    let s = await state();
    const loginHits = s.hits.filter((h) => h.host === 'login.weft.test' || h.host === 'frame.weft.test');
    await report('login: through the tunnel only', s.ssh.includes('login.weft.test:443') && s.ssh.includes('frame.weft.test:443'), s.ssh.join(' '));
    await report('login: the cookies Electron\\'s profile had are there', s.hits.some((h) => h.path === '/start' && /(^|; )olddev=1/.test(h.cookie)));
    await report('login: the bridge\\'s cookies were there first', s.hits.some((h) => h.path === '/start' && /(^|; )pre=1/.test(h.cookie)));
    await report('login: one browser in the page, a frame of another site and their requests', loginHits.length > 3 && loginHits.every((h) => h.ua === UA && h.chua.includes('"Google Chrome";v="141"') && !/Edge|WebView/.test(h.chua))
      && [s.reports['login.weft.test/page'], s.reports['frame.weft.test/frame']].every((r) => r && r.ua === UA && r.platform === 'Windows' && r.brands.some((b) => b.brand === 'Google Chrome' && b.version === '141')),
      JSON.stringify({ hits: loginHits.map((h) => h.path + ' ' + h.chua).slice(0, 4), page: s.reports['login.weft.test/page'], frame: s.reports['frame.weft.test/frame'] }));
    const ipc = String(s.reports['login.weft.test/ipc'] ?? '');
    // refused by Tauri's ACL for this very command (tauri 2.13 webview/mod.rs: a release build says "Command moved_done
    // not allowed by ACL", a debug one "moved_done not allowed …"), not by the command's own check (exactly "Not
    // allowed") nor by any other error before the call
    await report('login: its page cannot call the shell', ipc === 'no ipc' || /^refused: (Command moved_done not allowed by ACL$|moved_done not allowed\b)/.test(ipc), ipc);
    console.log('login ipc: ' + ipc);
    // the next login window of that service: only the device's id is left
    const again = await tryIt(desktop.collect({ url: 'https://login.weft.test/again', user_agent: UA, wait_for_url_pattern: '/again-done', fields: [{ id: 'd', required: true, sources: [{ type: 'cookie', name: 'datr' }] }] }));
    s = await state();
    const second = s.hits.find((h) => h.path === '/again');
    await report('login: afterwards only the device id stays', again.ok && again.ok.d === 'dev1' && second && /datr=dev1/.test(second.cookie) && !/session=/.test(second.cookie), JSON.stringify({ again, cookie: second && second.cookie }));
    const waiting = tryIt(desktop.collect({ url: 'https://login.weft.test/wait', user_agent: UA, fields: [{ id: 'x', required: true, sources: [{ type: 'cookie', name: 'nothing' }] }] }));
    await sleep(3000);
    await tryIt(desktop.cancelCollect());
    const cancelled = await waiting;
    await report('login: Zrušiť closes it', /zavrelo skôr/.test(cancelled.error || ''), JSON.stringify(cancelled));

    // a call window
    await tryIt(desktop.call({ network: 'messenger', id: '123' }));
    s = await until((s) => s.reports['www.messenger.com/still'] && s.reports['www.messenger.com/camera/popup'] && s);
    await report('call: the chat has the camera', s && s.reports['www.messenger.com/camera/chat'] === 'ok', s && s.reports['www.messenger.com/camera/chat']);
    await report('call: its call opens, with the camera', s && s.reports['www.messenger.com/camera/popup'] === 'ok', s && s.reports['www.messenger.com/camera/popup']);
    // on the Windows runner a link the shell refused (NavigationStarting) still reached the network's server once;
    // what counts: the window stays on its chat without a reload, and a refused popup never loads
    await report('call: the window stays on its chat', s && s.reports['www.messenger.com/still'] === '/t/123' && !s.hits.some((h) => h.path === '/t/124') && s.hits.filter((h) => h.path === '/t/123').length === 1, s && JSON.stringify({ still: s.reports['www.messenger.com/still'], paths: s.hits.filter((h) => h.host === 'www.messenger.com').map((h) => [h.path, h.dest, h.purpose].filter(Boolean).join(' ')) }));
    await report('call: never this machine', s && s.leak === 0 && ['failed', 'answered', 'timeout'].includes(s.reports['www.messenger.com/leak-try']), s && JSON.stringify({ leak: s.leak, tried: s.reports['www.messenger.com/leak-try'] }));
    // the two windows call each other (WebRTC, the fake camera and microphone), and each draws the other's picture
    s = await until((s) => s.reports['www.messenger.com/rtc/chat'] && s.reports['www.messenger.com/rtc/call'] && s, 45000);
    const rtc = (k) => s && s.reports['www.messenger.com/rtc/' + k];
    await report('call: the chat and its call window hear and see each other', [rtc('chat'), rtc('call')].every((r) => r && r.state === 'connected' && r.frames > 10 && r.audio > 10), JSON.stringify({ chat: rtc('chat'), call: rtc('call') }));
    // the tunnel falls mid-call
    await fetch('/kill-ssh');
    s = await until((s) => /call messenger tunnel fell/.test(s.log) && s);
    await report('call: the tunnel falling is said', !!s);
    const before = (await state()).hits.filter((h) => h.path === '/t/123').length;
    const rebuilt = await tryIt(desktop.call({ network: 'messenger', id: '123' }));
    s = await until((s) => s.hits.filter((h) => h.path === '/t/123').length > before && s);
    await report('call: the next click builds it again behind a new tunnel', !!s && s.ssh.filter((l) => l.startsWith('pid:')).length >= 3, JSON.stringify({ rebuilt, tunnels: s && s.ssh.filter((l) => l.startsWith('pid:')).length }));

    // Discord (beta): the window presses the call button like a hand
    let refused = await tryIt(desktop.call({ network: 'discord', id: '555' }));
    await report('call: Discord only for an app that knows it is beta', /v okne hovoru otvoriť nedá/.test(refused.error || ''), JSON.stringify(refused));
    await tryIt(desktop.call({ network: 'discord', id: '555', beta: true }));
    s = await until((s) => s.reports['discord.com/click'] && s, 45000);
    const click = s && s.reports['discord.com/click'];
    await report('call: Discord\\'s call button pressed like a hand', click && click.trusted && click.moves >= 10, JSON.stringify(click));

    // a follow window
    const opened = await tryIt(desktop.follow({ network: 'instagram', who: 'someone' }));
    s = await until((s) => s.reports['www.instagram.com/look'] && s);
    const look = s && s.reports['www.instagram.com/look'];
    await report('follow: only the button and the name', look && look.button === 'visible' && look.other === 'hidden' && look.at === '/someone/', JSON.stringify({ opened, look }));
    refused = await tryIt(desktop.follow({ network: 'instagram', who: '../explore' }));
    await report('follow: only a profile', /profil sa v okne Weftu otvoriť nedá/.test(refused.error || ''), JSON.stringify(refused));

    // signing the call windows out
    await tryIt(desktop.forgetCalls());
    s = await state();
    await report('call: signing out deletes their profiles', !s.profiles, s.profiles);
  } catch (e) { await report('page error', false, e && e.message || e); }
  finally { window.selftestDone(); }
})();
</script>`;

let mode = 'tunnel';
const app = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(req) {
    const u = new URL(req.url);
    if (u.pathname === '/report') { results.push(await req.json()); return new Response('ok'); }
    if (u.pathname === '/leak') { leak++; return new Response('leak'); }
    if (u.pathname === '/state') {
      const profiles = existsSync(join(appData(), 'profiles', 'call-messenger'));
      return Response.json({ hits, reports, leak, ssh: sshLines(), log: loginLog(), profiles });
    }
    if (u.pathname === '/kill-ssh') {
      for (const l of sshLines()) if (l.startsWith('pid:')) try { process.kill(Number(l.slice(4))); } catch {}
      return new Response('ok');
    }
    return new Response(page(mode), { headers: { 'content-type': 'text/html' } });
  },
});
function appPort() { return app.port; }
// on Windows the shell's AppData is under USERPROFILE, which the test points at its throwaway HOME
const roaming = join(home, 'AppData', 'Roaming');
function appData() { return win ? join(roaming, 'app.weft.desktop') : join(home, '.local', 'share', 'app.weft.desktop'); }

async function run(via: string, checks: number) {
  const out = join(home, `selftest-${via}.txt`);
  const env: Record<string, string | undefined> = {
    ...process.env, HOME: home, USERPROFILE: home, APPDATA: roaming, LOCALAPPDATA: join(home, 'AppData', 'Local'), XDG_CACHE_HOME: join(home, '.cache'),
    SPRAVY_URL: `http://127.0.0.1:${app.port}/`, SPRAVY_SELFTEST: 'page', SPRAVY_SELFTEST_OUT: out, SPRAVY_SELFTEST_WAIT: '400',
    SPRAVY_LOGIN_VIA: via, SPRAVY_SSH: ssh, SPRAVY_FOLLOW_WAIT: '3000',
    FAKE_SSH_LOG: sshLog, FAKE_SSH_TLS: String(tls.port), FAKE_SSH_HTTP: String(plain.port),
  };
  const before = results.length;
  const shell = Bun.spawn([exe], { env, stdout: 'inherit', stderr: 'inherit' });
  const end = setTimeout(() => shell.kill(), 420_000);
  await shell.exited;
  clearTimeout(end);
  const line = existsSync(out) ? readFileSync(out, 'utf8').trim() : 'no self-test file';
  results.push({ name: `the shell ended its self-test (${via})`, ok: line === 'selftest ok', detail: line });
  if (results.length - before < checks) results.push({ name: `all checks of the ${via} run reported`, ok: false, detail: `${results.length - before - 1} of ${checks}` });
}

// what Electron's last version left (main.js exportForTauri): a cookie of the login profile
const electron = win ? join(roaming, 'Správy') : join(home, '.config', 'Správy');
mkdirSync(electron, { recursive: true });
writeFileSync(join(electron, 'weft-export.json'), JSON.stringify({ version: 1, origin: 'http://127.0.0.1:1', localStorage: {}, cookies: { 'login-login.weft.test': [{ name: 'olddev', value: '1', domain: 'login.weft.test', path: '/', secure: true }] } }));
await run('asus', 19);
mode = 'notunnel';
hits.length = 0;
await run('nowhere', 2);
for (const s of [tls, plain, app]) s.stop(true);
let fails = 0;
for (const r of results) {
  if (!r.ok) fails++;
  console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.name}${r.detail && !r.ok ? `: ${r.detail}` : ''}`);
}
if (fails) console.log(`login.log:\n${loginLog()}\nssh:\n${sshLines().join('\n')}`);
console.log(fails ? `windows test failed: ${fails} of ${results.length}` : `windows test ok; ${results.length} checks, all good`);
// WebView2 may still hold a file of its profile for a moment
try { rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch {}
process.exit(fails ? 1 : 0);
