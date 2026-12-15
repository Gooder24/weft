// desktop/google-signin.js against a real Chromium: the first run stands for Karchi's sign-in (a page on 127.0.0.1
// named accounts.google.com sets Google's cookies, then the browser ends as when he closes the window), the headless
// second run must read them back from the same profile, and the throwaway profile must be gone. Closing it from Weft
// (the signal) ends a window still open.
//
//   bun desktop/tests/google-signin.ts [browser]      (default /usr/bin/chromium)
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';

const { googleSignIn } = createRequire(import.meta.url)('../google-signin.js') as {
  googleSignIn(url: string, opts?: { browser?: string; extraArgs?: string[]; signal?: AbortSignal }): Promise<{ name: string; value: string; domain: string; path: string }[]>;
};
const browser = process.argv[2] || '/usr/bin/chromium';
const profiles = () => readdirSync(tmpdir()).filter((n) => n.startsWith('weft-google-')).sort();
const before = profiles();
const fail = (what: string) => { console.error(`FAIL ${what}`); process.exitCode = 1; };

// google.com is HSTS-preloaded, so the page is https with a throwaway certificate the test browser is told to accept.
const certs = mkdtempSync(join(tmpdir(), 'google-signin-cert-'));
Bun.spawnSync(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=accounts.google.com',
  '-keyout', join(certs, 'key.pem'), '-out', join(certs, 'cert.pem')], { stderr: 'ignore' });
const server = Bun.serve({
  hostname: '127.0.0.1', port: 0, tls: { cert: readFileSync(join(certs, 'cert.pem'), 'utf8'), key: readFileSync(join(certs, 'key.pem'), 'utf8') },
  fetch: () => new Response('<p>signed in</p>', { headers: [['Content-Type', 'text/html'],
    ['Set-Cookie', 'SID=sid-value; Domain=.google.com; Path=/; Max-Age=3600; Secure'],
    ['Set-Cookie', 'LSID=lsid-value; Path=/; Max-Age=3600; Secure'],
    ['Set-Cookie', 'SESSION_ONLY=gone; Domain=.google.com; Path=/']] }),
});
const reach = ['--headless=new', '--no-sandbox', '--host-resolver-rules=MAP accounts.google.com 127.0.0.1', '--ignore-certificate-errors'];
const headless = [...reach, '--dump-dom'];
try {
  const got = await googleSignIn(`https://accounts.google.com:${server.port}/`, { browser, extraArgs: headless });
  const sid = got.find((c) => c.name === 'SID');
  const lsid = got.find((c) => c.name === 'LSID');
  if (sid?.value !== 'sid-value' || sid.domain !== '.google.com') fail(`SID read back: ${JSON.stringify(sid)}`);
  if (lsid?.value !== 'lsid-value' || lsid.domain !== 'accounts.google.com') fail(`LSID read back: ${JSON.stringify(lsid)}`);
  if (got.some((c) => !/(^|\.)(google|youtube)\.com$/.test(c.domain))) fail('a cookie of another site');
  if (JSON.stringify(profiles()) !== JSON.stringify(before)) fail('the profile was left behind');

  // A window still open, closed from Weft.
  const stop = new AbortController();
  const open = googleSignIn(`https://accounts.google.com:${server.port}/`, { browser, extraArgs: reach, signal: stop.signal });
  setTimeout(() => stop.abort(), 1500);
  const err = await open.then(() => null, (e: Error) => e.message);
  if (err !== 'Zrušené.') fail(`closing from Weft: ${err}`);
  if (JSON.stringify(profiles()) !== JSON.stringify(before)) fail('the profile was left behind after closing');
} finally {
  server.stop(true);
  rmSync(certs, { recursive: true, force: true });
}
if (!process.exitCode) console.log('ok google-signin: the sign-in is read back from the browser\'s own fresh profile, which is then gone');
