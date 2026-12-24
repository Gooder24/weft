// What the rewrite checks share (behave.ts, noop-mutations.ts; run by tests/rewrite/run.sh on real data from asus): the
// login with LOGIN_TOKEN, Chromium, and a local origin that serves the staged client (STAGE) and passes reads on to
// BASE. Every write but login, logout and search is answered with `{}`; every request outside the local origin is
// aborted, so nothing reaches real people. Logs out in a finally.
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import puppeteer, { type Browser, type Page } from 'puppeteer-core';

const BASE = process.env.BASE || 'http://127.0.0.1:18080';
const CPU = Number(process.env.CPU || 1);
// Where a failed start leaves its screenshot: outside the repo, since it shows real chats.
const OUT = process.env.OUT || join(tmpdir(), 'weft-rewrite');
const ITEM = '.side .item';

// The page's test hook: run.sh appends it to the staged app.js, so these names are the bundle's top-level ones.
export type Ev = { event_id: string; type: string; sender: string; origin_server_ts: number; pending?: boolean; content?: { msgtype: string; body: string } };
export type Room = {
  version: number;
  events: Map<string, Ev>;
  members: Map<string, { membership: string }>;
  receipts: Map<string, string>;
  receiptAt: Map<string, number>;
  receiptAsk: boolean;
  receiptLog: { user: string; event: string; ts: number; event_ts: number; base: boolean }[] | null;
};
type SideRow = { key: string; room?: Room };
export type Dbg = {
  render(): void;
  select(id: string): void;
  togglePanel(name: string, tab?: string): void;
  sideLast(): { shown: SideRow[]; pool: SideRow[] };
  sideRange(n: number): [number, number];
  sideItems(): Node[];
  S: {
    box: string;
    selected: string | null;
    userId: string;
    setTab: string;
    rooms: Map<string, Room>;
    account: Record<string, { groups?: { id: string; rooms: string[] }[] } | undefined>;
  };
  hover(id: string | null): void;
};
declare global {
  interface Window {
    __dbg: Dbg;
    __keep?: Element | null;
  }
}

export type Ctx = { browser: Browser; page: Page; origin: string };
export type Local = { origin: string; close: () => void };

/**
 * The page's own origin on 127.0.0.1. GET serves the files of `stage` (normal HTTP caching) and the API is passed to
 * `base` for GET, HEAD, login and search; every other write is answered with `{}`.
 */
export async function localOrigin(stage: string, base: string): Promise<Local> {
  const types: Record<string, string> = { html: 'text/html', js: 'text/javascript', css: 'text/css', png: 'image/png', svg: 'image/svg+xml', ico: 'image/x-icon', json: 'application/json', webp: 'image/webp', woff2: 'font/woff2' };
  const srv = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://local');
    const file = `${stage}/${u.pathname === '/' ? 'index.html' : u.pathname.slice(1)}`;
    if (req.method === 'GET' && !u.pathname.startsWith('/_') && existsSync(file) && statSync(file).isFile()) {
      res.writeHead(200, { 'Content-Type': types[file.split('.').pop() ?? ''] || 'application/octet-stream', 'Cache-Control': u.pathname === '/' || file.endsWith('.html') ? 'no-cache' : 'max-age=3600' });
      return res.end(readFileSync(file));
    }
    if (!(req.method === 'GET' || req.method === 'HEAD' || /\/(login|search)$/.test(u.pathname))) {
      req.resume(); res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{}');
    }
    const up = request(base + req.url, { method: req.method, headers: { ...req.headers, host: new URL(base).host } }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res);
    });
    up.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    req.pipe(up);
    res.on('close', () => up.destroy());
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  return { origin: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, close: () => { srv.close(); } };
}

/** Logs in with LOGIN_TOKEN, starts Chromium and the local origin, runs `run`, then closes the browser and logs out. */
export async function withPage(run: (c: Ctx) => Promise<void>): Promise<void> {
  const STAGE = process.env.STAGE;
  if (!STAGE) throw new Error('STAGE is not set (the built client folder)');
  const login = (await (await fetch(`${BASE}/_matrix/client/v3/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'm.login.token', token: process.env.LOGIN_TOKEN, initial_device_display_name: 'overenie: meranie' }),
  })).json()) as { access_token?: string; user_id?: string };
  if (!login.access_token) throw new Error('login failed');
  const token: string = login.access_token;
  const browser = await puppeteer.launch({
    executablePath: '/usr/bin/chromium', headless: true,
    args: ['--no-sandbox', '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4'],
    defaultViewport: { width: 1366, height: 768 },
  });
  let sampler: ReturnType<typeof setInterval> | undefined;
  let local: Local | undefined;
  try {
    const page = await browser.newPage();
    page.on('pageerror', (e) => console.log('PAGE ERROR', String(e).slice(0, 300)));
    const cdp = await page.createCDPSession();
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });
    await cdp.send('Performance.enable');
    await page.evaluateOnNewDocument((t: string, user: string) => {
      localStorage.setItem('ep_token', t); localStorage.setItem('ep_user', user); localStorage.setItem('ep_show_all', '1');
    }, token, String(login.user_id));

    local = await localOrigin(STAGE, BASE);
    const origin = local.origin;
    // Nothing outside the local origin (no CDNs, no GIF service).
    await page.setRequestInterception(true);
    page.on('request', (r) => (r.url().startsWith(origin) || /^(data|blob):/.test(r.url()) ? r.continue() : r.abort()));
    await page.setCacheEnabled(true);

    // Memory over time: JS heap and DOM of the page, and resident memory of each Chromium process type (MEMLOG=1).
    const pid = browser.process()?.pid;
    sampler = setInterval(async () => {
      const m = Object.fromEntries((await cdp.send('Performance.getMetrics').catch((): { metrics: { name: string; value: number }[] } => ({ metrics: [] })))
        .metrics.map((x): [string, number] => [x.name, x.value]));
      let procs = '';
      try {
        const out = execSync(`ps -o rss=,args= --ppid ${pid}; ps -o rss=,args= -p ${pid}`).toString();
        const by: Record<string, number> = {};
        for (const l of out.trim().split('\n')) {
          const [rss, ...a] = l.trim().split(/\s+/);
          const t = a.join(' ').match(/--type=([\w-]+)/)?.[1] ?? 'browser';
          by[t] = (by[t] || 0) + Number(rss) / 1024;
        }
        procs = Object.entries(by).map(([k, v]) => `${k}=${Math.round(v)}`).join(' ');
      } catch { /* ps or the browser is gone: no sample */ }
      if (process.env.MEMLOG) console.log(`mem heap=${Math.round((m.JSHeapUsedSize || 0) / 1048576)}MB nodes=${m.Nodes} listeners=${m.JSEventListeners} docs=${m.Documents} | ${procs}`);
    }, 5000);
    sampler.unref();

    await run({ browser, page, origin });
  } finally {
    if (sampler) clearInterval(sampler);
    await browser.close();
    local?.close();
    await fetch(`${BASE}/_matrix/client/v3/logout`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
  }
}

/** Step 1 of both checks: navigation to the chat list, the time until ten rows are drawn, and the start line. */
export async function openStart(c: Ctx): Promise<void> {
  const t0 = Date.now();
  await c.page.goto(`${c.origin}/`, { waitUntil: 'domcontentloaded' });
  await c.page.waitForFunction((s) => document.querySelectorAll(s).length >= 10, { timeout: 60000 }, ITEM).catch(async (e: unknown) => {
    mkdirSync(OUT, { recursive: true });
    await c.page.screenshot({ path: join(OUT, 'start-failed.png') as `${string}.png` });
    console.log(await c.page.evaluate(() => [location.href, document.getElementById('app')?.className, [...new Set([...document.querySelectorAll('#app *')].map((e) => e.className).filter((n) => typeof n === 'string' && n !== ''))].slice(0, 40).join(' | ')]));
    throw e;
  });
  const start = await c.page.evaluate(() => performance.now());
  console.log(`start ${Math.round(start)} ms (wall ${Date.now() - t0} ms)`);
}
