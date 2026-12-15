// A Google sign-in in a real browser of this computer (Feed's YouTube; main.js 'google-signin'). Google refuses an
// embedded login window („This browser or app may not be secure“) and a browser that has DevTools open to a program,
// so the browser opens with a fresh profile of its own and nothing attached. Once that window is closed, the same
// profile opens headless with DevTools, its Google and YouTube cookies are read, and the profile is deleted.
// Never the browser's everyday profile. Check: `node desktop/tests/google-signin.test.js` (a real Chromium).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const BROWSERS = {
  linux: ['/usr/bin/helium-browser', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
    '/usr/bin/brave-browser', '/usr/bin/microsoft-edge'],
  darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'],
  win32: [
    ...['PROGRAMFILES', 'PROGRAMFILES(X86)', 'LOCALAPPDATA'].flatMap((v) => process.env[v] ? [
      path.join(process.env[v], 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(process.env[v], 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    ] : []),
  ],
};
/** The first Chromium-family browser installed here (SPRAVY_GOOGLE_BROWSER first, which the check sets). */
function findBrowser() {
  const list = [process.env.SPRAVY_GOOGLE_BROWSER, ...(BROWSERS[process.platform] || [])].filter(Boolean);
  return list.find((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } }) || null;
}

const KEEP_DOMAIN = /(^|\.)(google|youtube)\.com$/;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Opens `url` in the browser and resolves with [{ name, value, domain, path }] of google.com and youtube.com once
 *  its window is closed. `opts.signal` (an AbortSignal) closes it; `opts.extraArgs` go to the first run (the check). */
async function googleSignIn(url, opts = {}) {
  const exe = opts.browser || findBrowser();
  if (!exe) throw new Error('Na tomto počítači nie je Chrome, Chromium, Edge ani Helium.');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'weft-google-'));
  // Helium asks its first-run questions otherwise; other browsers ignore it.
  fs.mkdirSync(path.join(dir, 'Default'));
  fs.writeFileSync(path.join(dir, 'Default', 'Preferences'), JSON.stringify({ helium: { completed_onboarding: true } }));
  // The same cookie encryption in both runs, so the headless one reads what the window wrote.
  const common = [`--user-data-dir=${dir}`, '--password-store=basic', '--no-first-run', '--no-default-browser-check'];
  let child = null;
  const running = () => child && child.exitCode === null && child.signalCode === null;
  const stop = () => { if (running()) child.kill(); };
  opts.signal?.addEventListener('abort', stop);
  try {
    child = spawn(exe, [...common, ...(opts.extraArgs || []), '--new-window', url], { stdio: 'ignore' });
    await new Promise((ok, no) => { child.once('exit', ok); child.once('error', no); });
    if (opts.signal?.aborted) throw new Error('Zrušené.');
    child = spawn(exe, [...common, '--headless=new', '--remote-debugging-port=0', 'about:blank'], { stdio: 'ignore' });
    const exited = new Promise((ok) => child.once('exit', ok));
    let port = '';
    for (let i = 0; i < 60 && !port; i++) {
      try { port = fs.readFileSync(path.join(dir, 'DevToolsActivePort'), 'utf8').split('\n')[0].trim(); } catch { await wait(250); }
    }
    if (!port) throw new Error('Prehliadač sa na prečítanie prihlásenia nespustil.');
    const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    const ws = new WebSocket(webSocketDebuggerUrl);
    await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error('DevTools sa neotvorili.')); });
    const ask = (id, method) => new Promise((ok) => {
      ws.addEventListener('message', (e) => { const m = JSON.parse(String(e.data)); if (m.id === id) ok(m.result || {}); });
      ws.send(JSON.stringify({ id, method }));
    });
    const { cookies = [] } = await ask(1, 'Storage.getCookies');
    ask(2, 'Browser.close');
    await Promise.race([exited, wait(5000)]);
    ws.close();
    return cookies.filter((c) => KEEP_DOMAIN.test(c.domain) && c.value)
      .map(({ name, value, domain, path: p }) => ({ name, value, domain, path: p || '/' }));
  } finally {
    opts.signal?.removeEventListener('abort', stop);
    stop();
    if (running()) await new Promise((ok) => child.once('exit', ok));
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

module.exports = { googleSignIn, findBrowser };
