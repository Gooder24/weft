// Shared setup for the accessibility checks: serves the built client on 127.0.0.1 and runs Chromium so that nothing
// leaves the static server. Every request that is not to that origin is aborted; every write (non-GET) is answered
// with a fake.
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import puppeteer, { type HTTPRequest } from 'puppeteer-core';

// The client as built from app/src (WEFT_APP: one already built by `bun tools/build-app.ts --flat DIR`).
const APP = process.env.WEFT_APP ? resolve(process.env.WEFT_APP) : (() => {
  const dir = mkdtempSync(join(tmpdir(), 'weft-a11y-'));
  process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
  const built = Bun.spawnSync(['bun', 'tools/build-app.ts', '--flat', join(dir, 'app')], { cwd: resolve(import.meta.dir, '..', '..'), stdout: 'ignore', stderr: 'inherit' });
  if (!built.success) throw new Error('bun tools/build-app.ts failed');
  return join(dir, 'app');
})();
const CHROME_CANDIDATES = ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable'];
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.ico': 'image/x-icon',
  '.webp': 'image/webp' };

function chromePath(): string {
  const found = process.env.CHROME_PATH || CHROME_CANDIDATES.find((p) => existsSync(p));
  if (!found) throw new Error('No Chrome/Chromium found: set CHROME_PATH (checked ' + CHROME_CANDIDATES.join(', ') + ')');
  return found;
}

/** The static server on a free port of 127.0.0.1. */
function serveApp() {
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(req) {
      const url = new URL(req.url);
      let file = join(APP, decodeURIComponent(url.pathname));
      if (url.pathname.endsWith('/')) file = join(file, 'index.html');
      if (!file.startsWith(APP + sep) || !existsSync(file) || !statSync(file).isFile()) {
        return new Response('not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      }
      const headers = { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' };
      return new Response(req.method === 'HEAD' ? null : Bun.file(file), { headers });
    },
  });
  return { base: `http://127.0.0.1:${server.port}`, close: () => server.stop(true) };
}

/** Fake answer for a write. The login gets a refusal, so no session is ever created; everything else gets an empty success. */
function fakeWrite(req: HTTPRequest) {
  const url = new URL(req.url());
  if (url.pathname.endsWith('/login')) {
    return { status: 403, contentType: 'application/json', body: JSON.stringify({ errcode: 'M_FORBIDDEN', error: 'fake: login refused by test harness' }) };
  }
  return { status: 200, contentType: 'application/json', body: '{}' };
}

/** A page on the static app with interception on. */
export async function openApp() {
  const { base, close: closeServer } = serveApp();
  const browser = await puppeteer.launch({
    executablePath: chromePath(),
    headless: true,
    args: process.env.CI ? ['--no-sandbox', '--disable-dev-shm-usage'] : ['--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.setBypassServiceWorker(true);
  await page.setRequestInterception(true);
  const blocked: string[] = [];
  page.on('request', (req) => {
    const url = new URL(req.url());
    if (url.protocol === 'data:' || url.protocol === 'blob:') return void req.continue();
    if (url.origin !== base) { blocked.push(req.method() + ' ' + req.url()); return void req.abort('blockedbyclient'); }
    if (req.method() !== 'GET') return void req.respond(fakeWrite(req));
    return void req.continue();
  });
  const close = async () => { await browser.close(); await closeServer(); };
  return { browser, page, base, blocked, close };
}
