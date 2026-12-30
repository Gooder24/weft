// Self-test of the link window (main.js openOutside, openLink): links this computer blocks open in a window through
// asus, others in the browser. Modes:
//   SPRAVY_SELFTEST=link            the rules on made-up files, then the window against stand-in sites
//   SPRAVY_SELFTEST=link-notunnel   with SPRAVY_LOGIN_VIA=nowhere: the window says why and never goes direct
//   SPRAVY_SELFTEST=link-real       only the rules, on this computer's own /etc/hosts and browser policy (run it on
//                                   x270, or with SPRAVY_HOSTS and SPRAVY_POLICIES pointing at copies of its files)
//   SPRAVY_SELFTEST=link-live       the real sites through the real tunnel to asus, in a throwaway profile (no login):
//                                   each address of SPRAVY_LINK_URLS (space separated) opened, a screenshot of each into
//                                   SPRAVY_LINK_SHOT (named 1.png, 2.png…), and where it ended; then a real click on
//                                   the cookie dialog's „Reject“ (1b.png), which must leave the window on the link
// `link` and `link-notunnel` need SPRAVY_HOSTS=<dir>/hosts and SPRAVY_POLICIES=<dir>/policies in a throwaway <dir>
// (the test writes them) and bun on PATH: the tunnel is desktop/tests/fixtures/fake-ssh.ts standing in for ssh, which
// sends every connection to the test's own server, so nothing leaves the machine. Clicks are real mouse events.
// Prints PASS/FAIL lines, exits 1 on any FAIL. Under Xvfb with a throwaway profile:
//   XDG_CONFIG_HOME=$d XDG_CACHE_HOME=$d SPRAVY_HOSTS=$d/hosts SPRAVY_POLICIES=$d/policies SPRAVY_URL=http://127.0.0.1:18452/ \
//     SPRAVY_SELFTEST=link electron --no-sandbox desktop
const { app, BrowserWindow } = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

module.exports = async function selftestLink(t) {
  let fails = 0;
  const check = (name, ok, detail = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`); };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn, ms = 10000) => { for (let i = 0; i < ms / 100; i++) { try { if (await fn()) return true; } catch {} await sleep(100); } return false; };
  const mode = process.env.SPRAVY_SELFTEST;
  const finish = () => { console.log(fails ? `FAILED ${fails}` : 'ALL PASS'); app.exit(fails ? 1 : 0); };

  if (mode === 'link-real') {
    // x270's blocks (2026-12-14): /etc/hosts sends Facebook and X nowhere, Helium's policy blocks Instagram and Vinted.
    const blocked = ['https://www.instagram.com/reel/abc/?igsh=x', 'https://instagram.com/p/x', 'https://www.facebook.com/share/r/1/', 'https://facebook.com/x',
      'https://m.facebook.com/story.php?story_fbid=1&id=2', 'https://fb.me/abc', 'https://x.com/user/status/1', 'https://twitter.com/u/status/1', 'https://t.co/abc', 'https://www.vinted.sk/items/1'];
    const open = ['https://www.tiktok.com/@a/video/1', 'https://example.com/', 'https://en.wikipedia.org/wiki/Weft', 'http://localhost:8080/', 'https://github.com/x'];
    check('tento počítač blokuje Instagram, Facebook, X, t.co, Vinted', blocked.every(t.blockedHere), blocked.filter((u) => !t.blockedHere(u)).join(' '));
    check('TikTok, Wikipédia, GitHub, localhost nie', !open.some(t.blockedHere), open.filter(t.blockedHere).join(' '));
    return finish();
  }

  if (mode === 'link-live') {
    const urls = (process.env.SPRAVY_LINK_URLS || '').split(/\s+/).filter(Boolean);
    try {
      for (const [i, url] of urls.entries()) {
        await t.openLink(url);
        const w = t.getLink().win;
        await until(async () => !w.webContents.isLoading() && w.webContents.getURL() !== 'about:blank', 30000);
        await sleep(8000); // the page's own scripts draw it
        const where = w.webContents.getURL();
        if (process.env.SPRAVY_LINK_SHOT) fs.writeFileSync(`${process.env.SPRAVY_LINK_SHOT}/${i + 1}.png`, (await w.webContents.capturePage()).toPNG());
        const route = await t.callSession(t.linkRoute(url)).resolveProxy(url);
        check(`${url} sa načíta cez tunel`, /^https:/.test(where) && /SOCKS/.test(route), `${where.replace(/\?.*/, '')} · ${w.webContents.getTitle()} · ${route}`);
        // What the window kept of a video or post (LINK_FOCUS) and whether its video plays.
        const kept = () => w.webContents.executeJavaScript(`(() => { const k = document.querySelector('[data-weft-keep]'); const v = k && (k.tagName === 'VIDEO' ? k : k.querySelector('video'));
          return (document.documentElement.dataset.weftFocus || 'whole') + ' ' + (k ? k.tagName + '#' + k.id : '-') + (v ? ' t=' + v.currentTime.toFixed(1) + (v.paused ? ' paused' : '') : ''); })()`, true);
        console.log(`     focus ${await kept()}`);
        w.webContents.sendInputEvent({ type: 'mouseMove', x: 500, y: 400 });
        await sleep(3000);
        console.log(`     focus ${await kept()}`);
        if (process.env.SPRAVY_LINK_SHOT) fs.writeFileSync(`${process.env.SPRAVY_LINK_SHOT}/${i + 1}h.png`, (await w.webContents.capturePage()).toPNG());
        // The cookie dialog: its „Reject“ (or „Decline“), pressed like a mouse; the window must stay on the link.
        const box = await w.webContents.executeJavaScript(`(() => {
          const words = ['reject all', 'reject the use of cookies', 'decline optional cookies', 'refuse non-essential cookies', 'only allow essential cookies'];
          for (const b of document.querySelectorAll('button, [role=button]')) {
            const t = (b.getAttribute('aria-label') || b.textContent || '').replace(/\\s+/g, ' ').trim().toLowerCase();
            if (!words.some((x) => t.startsWith(x))) continue;
            const r = b.getBoundingClientRect();
            if (r.width < 4 || r.height < 4) continue;
            return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), t };
          }
          return null;
        })()`, true);
        if (!box) { console.log(`     (${url}: no cookie dialog)`); continue; }
        w.webContents.sendInputEvent({ type: 'mouseMove', x: box.x, y: box.y });
        w.webContents.sendInputEvent({ type: 'mouseDown', x: box.x, y: box.y, button: 'left', clickCount: 1 });
        await sleep(60);
        w.webContents.sendInputEvent({ type: 'mouseUp', x: box.x, y: box.y, button: 'left', clickCount: 1 });
        await sleep(8000);
        if (process.env.SPRAVY_LINK_SHOT) fs.writeFileSync(`${process.env.SPRAVY_LINK_SHOT}/${i + 1}b.png`, (await w.webContents.capturePage()).toPNG());
        const after = w.webContents.getURL();
        check(`${url}: „${box.t}“ a okno ostane na odkaze`, after.replace(/[?#].*/, '') === where.replace(/[?#].*/, ''), after.replace(/\?.*/, ''));
      }
    } catch (err) { check('beh testu', false, err.stack); }
    for (const w of BrowserWindow.getAllWindows()) w.destroy();
    return finish();
  }

  const hostsFile = process.env.SPRAVY_HOSTS;
  const policies = process.env.SPRAVY_POLICIES;
  if (!hostsFile || !policies || hostsFile.startsWith('/etc') || policies.startsWith('/etc')) {
    check('SPRAVY_HOSTS a SPRAVY_POLICIES do dočasného priečinka', false, 'test ich prepisuje');
    return finish();
  }
  // Made-up blocks like x270's: hosts sends book.test and short.test nowhere, the policy blocks gram.test and tube.test.
  fs.writeFileSync(hostsFile, '127.0.0.1 localhost\n::1 localhost\n100.64.0.9 own.test # a name of the tailnet, no block\n'
    + '# block\n127.0.0.1 book.test\n::1 book.test\n0.0.0.0 short.test\n127.0.0.1 facebook.com\n');
  fs.mkdirSync(policies, { recursive: true });
  const policy = (name, body) => fs.writeFileSync(path.join(policies, name), JSON.stringify(body));
  policy('karchi.json', { URLBlocklist: ['gram.test', 'tube.test', 'youtu.be', 'gram://*', 'chrome-extension://abc', '.exact.test', 'paths.test/only'], DeveloperToolsAvailability: 1 });
  policy('other.json', { AlwaysOpenPdfExternally: true });

  // The rules.
  const b = t.blockedHere;
  check('hosts: meno poslané na 127.0.0.1/0.0.0.0 je blokované, localhost a meno inde nie',
    b('http://book.test/x') && b('https://short.test/') && b('https://facebook.com/x') && !b('http://localhost:1/') && !b('http://own.test/') && !b('https://www.facebook.com/') /* hosts: only that name */);
  check('politika: doména aj jej subdomény, s bodkou len ona, cesta len pod ňou',
    b('http://gram.test/reel/1/') && b('https://www.gram.test/') && b('http://exact.test/') && !b('http://sub.exact.test/') && b('http://paths.test/only/x') && !b('http://paths.test/other') && !b('http://gram.test.evil.net/'));
  check('iné adresy a schémy nie', !b('http://free.test/') && !b('mailto:x@gram.test') && !b('not a url') && !b('http://notgram.test/'));
  policy('karchi-youtube.json', { URLAllowlist: ['youtu.be', 'gram.test'] });
  const inHour = !b('https://youtu.be/A') && b('http://gram.test/reel/1/');
  fs.unlinkSync(path.join(policies, 'karchi-youtube.json'));
  check('povolenie (hodina) platí hneď a len pre YouTube, po ňom blok znova', inHour && b('https://youtu.be/A'));
  check('Instagram a Facebook idú s prihlásením okna hovorov, ostatné vlastným profilom',
    t.linkRoute('https://www.instagram.com/reel/1/') === 'instagram' && t.linkRoute('https://fb.watch/x') === 'messenger' && t.linkRoute('https://www.facebook.com/x') === 'messenger'
    && t.linkRoute('https://youtu.be/x') === 'link' && t.linkRoute('https://instagram.com.evil.net/') === 'link');
  check('výstupná stránka siete: adresa za ňou',
    t.unwrap('https://l.instagram.com/?u=https%3A%2F%2Fexample.com%2Fa&e=1') === 'https://example.com/a' && t.unwrap('https://l.facebook.com/l.php?u=https%3A%2F%2Fexample.com%2F') === 'https://example.com/'
    && t.unwrap('https://www.youtube.com/redirect?q=https%3A%2F%2Fexample.com%2Fb') === 'https://example.com/b' && t.unwrap('https://l.instagram.com/?u=javascript%3Aalert(1)') === 'https://l.instagram.com/?u=javascript%3Aalert(1)');
  const fo = (u) => t.focusOf(u)?.name || '';
  check('len video/príspevok: YouTube, Instagram, Facebook a X príspevky áno, profily a feed nie',
    fo('https://www.youtube.com/watch?v=abc') === 'YouTube' && fo('https://www.instagram.com/reel/abc/') === 'Instagram' && fo('https://www.instagram.com/natgeo/p/abc/') === 'Instagram'
    && fo('https://www.facebook.com/reel/123/') === 'Facebook' && fo('https://www.facebook.com/someone/videos/123/') === 'Facebook' && fo('https://www.facebook.com/story.php?story_fbid=1&id=2') === 'Facebook'
    && fo('https://x.com/user/status/1') === 'X' && fo('https://twitter.com/user/status/1/photo/1') === 'X'
    && !['https://www.youtube.com/', 'https://www.instagram.com/natgeo/', 'https://www.facebook.com/', 'https://www.facebook.com/someone', 'https://x.com/user', 'https://www.instagram.com/accounts/login/', 'https://www.vinted.sk/items/1', 'https://instagram.com.evil.net/p/abc/'].some(fo),
    ['https://www.youtube.com/', 'https://www.instagram.com/natgeo/', 'https://www.facebook.com/someone', 'https://x.com/user'].filter(fo).join(' '));
  check('short a live z YouTube idú do obyčajného prehrávača',
    t.focusUrl('https://www.youtube.com/shorts/abcdefghijk?feature=share') === 'https://www.youtube.com/watch?v=abcdefghijk' && t.focusUrl('https://m.youtube.com/live/abcdefghijk') === 'https://www.youtube.com/watch?v=abcdefghijk'
    && t.focusUrl('http://tube.test/shorts/A') === 'http://tube.test/shorts/A' && t.focusUrl('https://www.youtube.com/watch?v=x&t=3') === 'https://www.youtube.com/watch?v=x&t=3');
  // The stand-in's video and posts (vid.test) are narrowed like the real ones.
  t.setFocus((list) => [...list, { name: 'Vid', player: '#player', test: (u) => u.host === 'vid.test' && u.pathname === '/watch' }, { name: 'Vid', test: (u) => u.host === 'vid.test' && /^\/(reel|p|none)\//.test(u.pathname) }]);
  const si = (u) => t.linkSignIn(new URL(u));
  check('prihlásenie: Instagram, Facebook, X, Google áno; feed a iné stránky nie',
    ['https://www.instagram.com/accounts/login/?next=/reel/1/', 'https://www.facebook.com/login.php', 'https://x.com/i/flow/login', 'https://accounts.google.com/v3/signin/x', 'https://www.youtube.com/signin?x=1'].every(si)
    && !['https://www.instagram.com/', 'https://www.instagram.com/explore/', 'https://x.com/home', 'https://www.facebook.com/', 'https://www.youtube.com/', 'https://x.com.evil.net/i/flow/login', 'http://x.com/i/flow/login'].some(si));
  // YouTube: its one hour a day holds here too, so a blocked link of it never takes the way through asus.
  const went = [];
  t.setExternal((url) => went.push(url));
  policy('youtube.json', { URLBlocklist: ['youtube.com', 'youtu.be'] });
  const socket = path.join(path.dirname(hostsFile), 'yt.sock');
  Object.assign(process.env, { SPRAVY_YOUTUBE_SOCKET: socket, SPRAVY_YOUTUBE_SERVICE: '/nowhere' });
  for (const u of ['https://youtu.be/abc', 'https://m.youtube.com/shorts/abc', 'https://www.google.com/url?q=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3Dabc']) await t.openOutside(u);
  check('YouTube na počítači bez počítadla: zablokovaný odkaz ide do prehliadača, nikdy cez asus', b('https://youtu.be/abc') && went.length === 3 && !t.getLink(), went.join(' '));
  // Its counter, stood in for by a socket: what Feed hears with it, without an answer, and on a computer that has none.
  const { youtube } = require('./youtube.js');
  const hour = (what) => youtube(what, () => b('https://www.youtube.com/'));
  const is = (got, want) => Object.entries(want).every(([k, v]) => got[k] === v);
  check('počítač bez počítadla: podľa blokovania prehliadača', is(await hour('status'), { counted: false, open: false }));
  fs.unlinkSync(path.join(policies, 'youtube.json'));
  check('počítač bez počítadla a blokovania: otvorené', is(await hour('status'), { counted: false, open: true }));
  const count = { left: 90, limit: 3600, running: false, active: false, broken: false };
  const asked = [];
  const counter = http.createServer((q, r) => {
    asked.push(q.url);
    if (q.url === '/start' && count.left) count.running = true;
    if (q.url === '/pause') count.running = false;
    r.end(JSON.stringify(count));
  });
  await new Promise((res) => counter.listen(socket, res));
  check('počítadlo: stav, spustenie, pauza', is(await hour('status'), { counted: true, open: false, left: 90 }) && is(await hour('start'), { open: true }) && is(await hour('pause'), { open: false }), asked.join());
  // A video from a message: asked first, then the window straight to it, counted, and gone with the hour.
  const said = [];
  let answer = 1;
  t.setAskYoutube(async (message, buttons) => { said.push(`${message} [${buttons.join(', ')}]`); return answer; });
  const site = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end('<h1>video</h1>'); });
  await new Promise((res) => site.listen(0, '127.0.0.1', res));
  const video = `http://127.0.0.1:${site.address().port}/watch?v=A`;
  await t.openOutside('https://youtu.be/abc');
  check('YouTube video zo správy: spýta sa na hodinu, Zrušiť nič neotvorí', said.join() === 'Dnes zostáva 2 min YouTube. [Spustiť hodinu a prehrať, Zrušiť]' && !t.getLink() && !count.running && went.length === 3, said.join(' | '));
  answer = 0;
  asked.length = 0;
  await t.openYoutube(video);
  await until(() => asked.includes('/seen'));
  check('po Spustiť ide okno priamo, nie cez asus, a hlási sa počítadlu', t.getLink()?.win.webContents.getURL() === video && count.running && asked.includes('/seen')
    && /DIRECT/.test(await t.getLink().win.webContents.session.resolveProxy('https://www.youtube.com/')) && !t.tunnels.size, asked.join());
  Object.assign(count, { running: false, left: 0 });
  check('po hodine sa okno zavrie', !!(await until(() => !t.getLink(), 8000)));
  said.length = 0;
  await t.openOutside('https://www.youtube.com/watch?v=abc');
  check('minutá hodina: len to povie', said.join() === 'Dnešná hodina YouTube je minutá. Ďalšia je zajtra. [Zavrieť]' && !t.getLink(), said.join(' | '));
  site.close();
  await new Promise((res) => { counter.close(res); counter.closeAllConnections(); });
  fs.rmSync(socket, { force: true });
  process.env.SPRAVY_YOUTUBE_SERVICE = hostsFile; // the service is installed and does not answer
  check('počítadlo neodpovie: zavreté', is(await hour('status'), { counted: true, open: false, broken: true }));
  process.env.SPRAVY_YOUTUBE_SERVICE = '/nowhere';
  // The stand-in's sign-in page counts as one.
  t.setSignIn((u) => t.linkSignIn(u) || (u.host === 'gram.test' && u.pathname.startsWith('/accounts/login/')));
  let refused = '';
  try { await t.openLink('javascript:alert(1)'); } catch (err) { refused = err.message; }
  check('nie http(s): odmietnuté, žiadne okno', !!refused && !t.getLink());

  // Stand-ins: every connection of the window's tunnel comes here (fake ssh); the host name picks the site.
  const port = Number(new URL(t.APP_URL).port);
  const hits = [];
  const external = [];
  t.setExternal((url) => external.push(url));
  const page = (body) => `<!doctype html><meta charset="utf-8"><title>test</title><body style="margin:0;font:14px sans-serif">${body}</body>`;
  const big = (id, label, extra = '') => `<a id="${id}" ${extra} style="display:block;width:300px;height:40px;margin:8px;background:#ccc">${label}</a>`;
  const server = http.createServer((q, r) => {
    const host = (q.headers.host || '').replace(/:\d+$/, '');
    const u = new URL(q.url, 'http://x');
    hits.push(`${host}${u.pathname}${u.search}`);
    r.setHeader('content-type', 'text/html; charset=utf-8');
    if (host === '127.0.0.1') {
      // The app: a friend's messages with links, opened like Weft's (target=_blank).
      return r.end(page(big('blocked', 'reel', 'href="http://gram.test/reel/abc/?igsh=track" target="_blank" rel="noreferrer"')
        + big('free', 'článok', 'href="http://free.test/clanok" target="_blank" rel="noreferrer"')));
    }
    if (host === 'gram.test') {
      if (u.pathname === '/reel/abc/') {
        return r.end(page(`<h1 id="reel">reel abc</h1>${big('explore', 'explore', 'href="/explore/"')}${big('out', 'článok', 'href="http://free.test/z-reelu"')}
          ${big('other', 'blokované inde', 'href="http://tube.test/watch?v=Z"')}${big('push', 'ďalší reel', 'href="#" onclick="history.pushState({}, \'\', \'/reels/other/\'); return false"')}
          ${big('pop', 'nové okno', 'href="#" onclick="window.open(\'http://free.test/okno\'); return false"')}
          ${big('pop2', 'nové okno blokované', 'href="#" onclick="window.open(\'http://tube.test/okno\'); return false"')}
          <script>window.alive = 1</script>`));
      }
      if (u.pathname === '/private/') {
        if (!/signed=1/.test(q.headers.cookie || '')) { r.writeHead(302, { location: '/accounts/login/?next=/private/' }); return r.end(); }
        return r.end(page('<h1 id="private">private reel</h1>'));
      }
      if (u.pathname === '/accounts/login/') return r.end(page(big('login', 'Log in', 'href="#" onclick="document.cookie=\'signed=1; Path=/\'; location.href=\'/\'; return false"')));
      return r.end(page(`gram feed ${u.pathname}`));
    }
    if (host === 'short.test') { r.writeHead(302, { location: u.pathname === '/yt' ? 'https://youtu.be/abc' : 'http://book.test/story.php?story_fbid=5&id=7&tracking=1' }); return r.end(); }
    if (host === 'book.test') {
      if (u.pathname === '/story.php') return r.end(page(`<h1 id="story">story</h1>`));
      if (u.pathname === '/u/status/1' || u.pathname.startsWith('/u/status/1/')) return r.end(page(`<h1 id="post">post</h1>${big('photo', 'fotka', 'href="#" onclick="history.pushState({}, \'\', \'/u/status/1/photo/1\'); return false"')}`));
      return r.end(page(`book ${u.pathname}`));
    }
    if (host === 'vid.test') {
      // A video player with its own button and a title link inside; a reel's video in a box that would take clicks,
      // a page that turns to the next reel by the wheel or a key; a picture with a carousel arrow and a double-click like.
      const side = big('side', 'návrh', 'href="/explore/"');
      const count = (name) => `window.${name} = (window.${name} || 0) + 1`;
      if (u.pathname === '/watch') return r.end(page(`${side}<div id="player" style="position:relative;width:400px;height:225px">
          <video id="v" style="width:100%;height:100%;background:#123"></video>
          <a class="ytp-title" id="ptitle" href="/channel" style="position:absolute;left:0;top:0;width:200px;height:30px;background:#ccc">názov</a>
          <button id="pplay" onclick="${count('played')}" style="position:absolute;left:10px;bottom:10px;width:60px;height:30px">play</button></div>`));
      if (u.pathname === '/reel/late/') return r.end(page(`${side}<main><div id="box" style="width:300px;height:400px"><img id="poster" style="width:300px;height:400px;background:#555" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='3' height='4'/%3E"></div></main>
          <script>setTimeout(() => { const v = document.createElement('video'); v.id = 'late'; v.style.cssText = 'width:300px;height:400px;background:#321'; document.getElementById('box').replaceChildren(v); }, 1500)</script>`));
      if (u.pathname.startsWith('/reel/')) return r.end(page(`${side}<div id="wrap" onclick="${count('wrapClicks')}" style="position:relative;width:300px">
          <video id="v" style="width:300px;height:400px;background:#321"></video><button id="like" onclick="${count('likes')}">like</button></div>
          <script>addEventListener('wheel', () => { ${count('wheels')} }); addEventListener('keydown', () => { ${count('keys')} });</script>`));
      if (u.pathname.startsWith('/p/')) return r.end(page(`${side}<main><div id="frame" style="position:relative;width:300px;height:300px">
          <img id="img" ondblclick="${count('liked')}" style="width:300px;height:300px;background:#2a6" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='3' height='3'/%3E">
          <button id="nextpic" onclick="window.slide = 2" style="position:absolute;right:4px;top:130px;width:30px;height:40px">›</button></div></main>`));
      return r.end(page(`<h1 id="plain">len text</h1>${side}`));
    }
    if (host === 'tube.test') {
      // A short scrolls on to the next by the wheel; a video plays the next by itself, with no input, once it ended.
      if (u.pathname === '/shorts/A') return r.end(page(`<h1 id="short" style="height:2000px">short A</h1><script>let n = 0; addEventListener('wheel', () => { if (++n === 3) history.pushState({}, '', '/shorts/NEXT'); });</script>`));
      if (u.pathname === '/feed') return r.end(page('feed'));
      if (u.searchParams.get('v') === 'auto') return r.end(page(`<h1 id="video">video auto</h1><script>setTimeout(() => history.pushState({}, '', '/watch?v=NEXT'), 1500)</script>`));
      return r.end(page(`<h1 id="video">video ${u.searchParams.get('v')}</h1>
        ${big('time', 'čas', 'href="#" onclick="history.replaceState({}, \'\', \'/watch?v=A&t=42\'); return false"')}
        ${big('next', 'ďalšie video', 'href="#" onclick="history.pushState({}, \'\', \'/watch?v=B\'); return false"')}`));
    }
    return r.end(page(`${host} ${u.pathname}`));
  });
  await new Promise((res) => server.listen(port, '127.0.0.1', res));
  // fake ssh: an `ssh` first on PATH that runs fake-ssh.ts with bun, sending every connection to this server.
  const bin = path.join(path.dirname(hostsFile), 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'ssh'), `#!/bin/sh\nexec bun ${JSON.stringify(path.join(__dirname, 'tests/fixtures/fake-ssh.ts'))} "$@"\n`, { mode: 0o755 });
  process.env.PATH = `${bin}:${process.env.PATH}`;
  process.env.FAKE_SSH_HTTP = String(port);
  process.env.FAKE_SSH_TLS = String(port);

  const win = () => t.getLink()?.win;
  const wc = () => win().webContents;
  const run = (code) => wc().executeJavaScript(code, true);
  const at = () => { try { const u = new URL(wc().getURL()); return u.protocol === 'data:' ? 'data:' : `${u.host}${u.pathname}${u.search}`; } catch { return ''; } };
  const clickAt = async (contents, x, y) => {
    contents.sendInputEvent({ type: 'mouseMove', x, y });
    contents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
    await sleep(60);
    contents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
  };
  const centre = (contents, sel) => contents.executeJavaScript(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`, true);
  const click = async (sel, contents = wc()) => { const c = await centre(contents, sel); await clickAt(contents, c.x, c.y); };
  const route = async (s) => {
    const r = await t.callSession(s).resolveProxy('http://gram.test/');
    return /DIRECT/.test(r) ? 'priamo' : /127\.0\.0\.1:9\b/.test(r) ? 'nikam' : /SOCKS/.test(r) ? 'tunel' : r;
  };
  const shot = async (name) => { if (process.env.SPRAVY_LINK_SHOT) fs.writeFileSync(`${process.env.SPRAVY_LINK_SHOT}/${name}.png`, (await wc().capturePage()).toPNG()); };

  try {
    if (mode === 'link-notunnel') {
      await t.openOutside('http://gram.test/reel/abc/');
      await until(() => win() && at() === 'data:', 15000);
      const text = win() && at() === 'data:' ? await run('document.body.innerText') : '';
      check('bez tunela: okno povie prečo, nikdy priamo', /tunel na asus sa nepodaril/.test(text) && (await route('link')) === 'nikam' && !hits.length && !external.length, `${at()} ${await route('link')} ${hits.join(' ')}`);
      return;
    }
    // From the app: a real click on a blocked link in a message opens the window; a free one goes to the browser.
    t.openMain();
    const main = t.getMain();
    await until(async () => !main.webContents.isLoading() && await main.webContents.executeJavaScript('!!document.querySelector("#blocked")'));
    await sleep(500); // drawn, so the click lands
    await click('#free', main.webContents);
    await until(() => external.length);
    check('neblokovaný odkaz zo správy ide do prehliadača, žiadne okno', external[0] === 'http://free.test/clanok' && !t.getLink(), external.join(' '));
    await click('#blocked', main.webContents);
    const up = await until(async () => win() && at() === 'gram.test/reel/abc/?igsh=track' && await run('!!document.querySelector("#reel")'));
    check('blokovaný odkaz zo správy sa otvorí v okne Weftu a načíta sa', up, at());
    check('okno ide cez tunel na asus, nikdy priamo', (await route('link')) === 'tunel', await route('link'));
    await shot('okno-odkaz');

    // In the window: the site's other pages never open; a link to a free site goes to the browser.
    external.length = 0;
    await click('#explore');
    await sleep(800);
    check('iná stránka zablokovanej siete sa neotvorí, okno ostane', at() === 'gram.test/reel/abc/?igsh=track' && (await run('window.alive')) === 1 && !hits.includes('gram.test/explore/'), at());
    await click('#out');
    await until(() => external.length);
    check('odkaz z reelu na neblokovanú stránku ide do prehliadača', external.includes('http://free.test/z-reelu') && at().startsWith('gram.test/reel/abc/'), external.join(' '));
    await click('#other');
    await sleep(800);
    check('odkaz z reelu na inú blokovanú stránku nikam', !external.some((u) => u.includes('tube.test')) && !hits.some((h) => h.startsWith('tube.test')) && at().startsWith('gram.test/reel/abc/'));
    const before = BrowserWindow.getAllWindows().length;
    external.length = 0;
    await click('#pop');
    await sleep(800);
    await click('#pop2');
    await sleep(800);
    check('nové okno: neblokované do prehliadača, blokované nikam', BrowserWindow.getAllWindows().length === before && external.join(' ') === 'http://free.test/okno', external.join(' '));
    await click('#push');
    const home = await until(async () => at() === 'gram.test/reel/abc/?igsh=track' && await run('!!document.querySelector("#reel")') && hits.filter((h) => h.startsWith('gram.test/reel/abc/')).length >= 2);
    check('presun v stránke na ďalší reel: okno sa vráti na odkaz', home && !hits.includes('gram.test/reels/other/'), at());

    // A redirecting link (t.co, fb.me): where its own load lands is the link; its page under it too.
    await t.openOutside('http://short.test/abc');
    const landed = await until(async () => at() === 'book.test/story.php?story_fbid=5&id=7&tracking=1' && await run('!!document.querySelector("#story")'));
    check('presmerovaný odkaz: okno ostane tam, kam viedol', landed && t.getLink().win === win(), at());
    external.length = 0;
    await t.openOutside('http://short.test/yt');
    await until(() => external.length);
    check('presmerovaný odkaz na YouTube: nikdy cez asus, ide ako každý odkaz na YouTube', external.join() === 'https://youtu.be/abc' && !t.getLink(), `${external.join(' ')} ${hits.at(-1)}`);
    await t.openOutside('http://book.test/u/status/1');
    await until(async () => at() === 'book.test/u/status/1' && await run('!!document.querySelector("#post")'));
    await click('#photo');
    await sleep(800);
    check('podstránka príspevku (/status/1/photo/1) ostane', at() === 'book.test/u/status/1/photo/1', at());

    // YouTube: the video is the link (its v), its time is not; another video is not.
    await t.openOutside('http://tube.test/watch?v=A');
    await until(async () => at() === 'tube.test/watch?v=A' && await run('!!document.querySelector("#video")'));
    await sleep(300); // drawn, so the click lands
    await click('#time');
    await sleep(800);
    check('čas vo videu ostane', at() === 'tube.test/watch?v=A&t=42', at());
    const loads = hits.filter((h) => h === 'tube.test/watch?v=A').length;
    await click('#next');
    const backA = await until(async () => at() === 'tube.test/watch?v=A' && hits.filter((h) => h === 'tube.test/watch?v=A').length > loads);
    check('ďalšie video: okno sa vráti na poslané', backA, at());

    // The wheel is a touch: a short scrolled on to the next goes back to the sent one; autoplay too.
    await t.openOutside('http://tube.test/shorts/A');
    await until(async () => at() === 'tube.test/shorts/A' && await run('!!document.querySelector("#short")'));
    await sleep(300);
    const shortLoads = hits.filter((h) => h === 'tube.test/shorts/A').length;
    for (let i = 0; i < 3; i++) { wc().sendInputEvent({ type: 'mouseWheel', x: 200, y: 200, deltaX: 0, deltaY: -300 }); await sleep(150); }
    const backShort = await until(async () => at() === 'tube.test/shorts/A' && hits.filter((h) => h === 'tube.test/shorts/A').length > shortLoads);
    check('koliesko na ďalší short: okno sa vráti na poslaný', backShort && !t.getLink().places.has('http://tube.test/shorts/NEXT'), at());
    for (let i = 0; i < 2; i++) { wc().sendInputEvent({ type: 'mouseWheel', x: 200, y: 200, deltaX: 0, deltaY: -300 }); await sleep(100); }
    await run(`location.href = '/feed'; 0`);
    await sleep(800);
    check('po koliesku stránka sama na feed nejde', at() === 'tube.test/shorts/A' && !hits.includes('tube.test/feed'), at());
    await t.openOutside('http://tube.test/watch?v=auto');
    await until(async () => at() === 'tube.test/watch?v=auto' && await run('!!document.querySelector("#video")'));
    const autoLoads = hits.filter((h) => h === 'tube.test/watch?v=auto').length;
    const backAuto = await until(async () => at() === 'tube.test/watch?v=auto' && hits.filter((h) => h === 'tube.test/watch?v=auto').length > autoLoads, 5000);
    check('autoplay ďalšieho videa bez dotyku: okno sa vráti na poslané', backAuto && !t.getLink().places.has('http://tube.test/watch?v=NEXT'), at());

    // A shared video or post shows alone; nothing else of the page is drawn or takes a click.
    const hit = (x, y) => run(`(() => { const e = document.elementFromPoint(${x}, ${y}); return e ? (e.id || e.tagName) : ''; })()`);
    const box = (sel) => run(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round).join(',') + ' ' + innerWidth + 'x' + innerHeight; })()`);
    const vis = (sel) => run(`getComputedStyle(document.querySelector(${JSON.stringify(sel)})).visibility`);
    await t.openLink('http://vid.test/watch?v=P');
    const player = await until(async () => at() === 'vid.test/watch?v=P' && (await run('document.documentElement.dataset.weftFocus')) === 'fill');
    await sleep(300);
    const pb = await box('#player');
    check('video: len prehrávač cez celé okno', player && pb.startsWith('0,0,') && pb.split(' ')[0].split(',').slice(2).join('x') === pb.split(' ')[1], pb);
    check('video: návrh vedľa ani názov v prehrávači nevidno', (await vis('#side')) === 'hidden' && (await vis('#ptitle')) === 'hidden' && (await vis('#v')) === 'visible');
    const sideAt = await centre(wc(), '#side');
    check('video: na mieste návrhu sa nedá kliknúť', (await hit(sideAt.x, sideAt.y)) !== 'side', await hit(sideAt.x, sideAt.y));
    await clickAt(wc(), sideAt.x, sideAt.y);
    await click('#pplay');
    await sleep(500);
    check('video: tlačidlo prehrávača funguje, klik mimo nikam', (await run('window.played')) === 1 && at() === 'vid.test/watch?v=P' && !hits.includes('vid.test/explore/'), `${await run('window.played')} ${at()}`);
    await shot('len-video');

    await t.openLink('http://vid.test/reel/R/');
    const reel = await until(async () => at() === 'vid.test/reel/R/' && (await run('document.documentElement.dataset.weftFocus')) === 'fill');
    await sleep(300);
    const rb = await box('#v');
    check('reel: len video cez celé okno, s ovládaním prehliadača', reel && rb.startsWith('0,0,') && (await run('document.querySelector("#v").controls')) === true && (await vis('#like')) === 'hidden' && (await vis('#side')) === 'hidden', rb);
    await click('#v');
    await sleep(200);
    for (let i = 0; i < 3; i++) { wc().sendInputEvent({ type: 'mouseWheel', x: 200, y: 200, deltaX: 0, deltaY: -300 }); await sleep(100); }
    wc().sendInputEvent({ type: 'keyDown', keyCode: 'Down' });
    wc().sendInputEvent({ type: 'keyUp', keyCode: 'Down' });
    await sleep(300);
    check('reel: klik, koliesko ani klávesy sa k stránke nedostanú (žiadny ďalší reel)', !(await run('window.wrapClicks')) && !(await run('window.wheels')) && !(await run('window.keys')) && !(await run('window.likes')),
      `${await run('[window.wrapClicks, window.wheels, window.keys, window.likes].join()')}`);

    // The page shows a poster first and puts the video in its place later.
    await t.openLink('http://vid.test/reel/late/');
    const late = await until(async () => at() === 'vid.test/reel/late/' && await run('!!document.querySelector("#late")?.hasAttribute("data-weft-fill")'), 8000);
    const lb = late ? await box('#late') : '';
    check('video po náhľade: dostane celé okno a ovládanie', late && lb.startsWith('0,0,') && (await run('document.querySelector("#late").controls')) === true, lb || at());

    await t.openLink('http://vid.test/p/I/');
    const pic = await until(async () => at() === 'vid.test/p/I/' && (await run('document.documentElement.dataset.weftFocus')) === 'on');
    await sleep(300);
    check('fotka: len fotka so šípkou karuselu', pic && (await run('document.querySelector("#frame").hasAttribute("data-weft-keep")')) && (await vis('#side')) === 'hidden' && (await vis('#img')) === 'visible');
    await click('#nextpic');
    const imgAt = await centre(wc(), '#img');
    wc().sendInputEvent({ type: 'mouseDown', x: imgAt.x, y: imgAt.y, button: 'left', clickCount: 2 });
    wc().sendInputEvent({ type: 'mouseUp', x: imgAt.x, y: imgAt.y, button: 'left', clickCount: 2 });
    await sleep(300);
    check('fotka: šípka funguje, dvojklik (páči sa mi) sa k stránke nedostane', (await run('window.slide')) === 2 && !(await run('window.liked')), `${await run('[window.slide, window.liked].join()')}`);
    await shot('len-fotka');

    t.getLink().wait = 1500;
    await t.openLink('http://vid.test/none/x');
    const whole = await until(async () => at() === 'vid.test/none/x' && await run('!!document.querySelector("#weft-focus-note") && !document.documentElement.hasAttribute("data-weft-focus")'), 6000);
    check('bez videa a príspevku: celá stránka s poznámkou', whole && (await vis('#plain')) === 'visible', await run('document.body.innerText').catch(() => ''));
    t.getLink().wait = 12000;

    // Signed out: the link's own load goes to sign in; after it the window goes back to the link, not the feed.
    await t.openOutside('http://gram.test/private/');
    await until(() => at().startsWith('gram.test/accounts/login/'));
    await click('#login');
    const priv = await until(async () => at() === 'gram.test/private/' && await run('!!document.querySelector("#private")'));
    check('po prihlásení späť na odkaz, nie na feed', priv, at());

    // Settings → Prístupnosť → „Odkazy a profily“ → „V prehliadači“: the browser, as before.
    await main.webContents.executeJavaScript(`localStorage.setItem('ep_browser', 'browser')`);
    external.length = 0;
    const shown = at();
    await click('#blocked', main.webContents);
    await until(() => external.length);
    check('„V prehliadači“: blokovaný odkaz ide do prehliadača, okno sa nezmení', external[0] === 'http://gram.test/reel/abc/?igsh=track' && at() === shown, `${external.join(' ')} ${at()}`);
    await main.webContents.executeJavaScript(`localStorage.removeItem('ep_browser')`);

    // The tunnel falling: the window says so, never goes direct.
    const linkWin = win();
    for (const child of t.tunnels) child.kill();
    const fell = await until(() => at() === 'data:', 5000);
    const fellText = fell ? await run('document.body.innerText') : '';
    check('tunel spadne: okno to povie, nikdy priamo', fell && win() === linkWin && /spadlo/.test(fellText) && (await route('link')) === 'nikam', `${at()} ${fellText}`);
    await t.openOutside('http://gram.test/reel/abc/');
    const again = await until(async () => win() && win() !== linkWin && at() === 'gram.test/reel/abc/' && (await route('link')) === 'tunel');
    check('ďalší klik postaví okno znova', again, at());

    await t.forgetCalls();
    await sleep(300);
    check('„Odhlásiť okno hovorov“ zavrie aj okno s odkazom', !t.getLink() && !t.callWindows('link').length);
  } catch (err) {
    check('beh testu', false, err.stack);
  } finally {
    server.close();
    for (const w of BrowserWindow.getAllWindows()) w.destroy();
    finish();
  }
};
