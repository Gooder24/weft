// How responsive Weft is in a window: start, idle with sync running, switching chats, typing, search (Ctrl+K) and
// scrolling, input to next paint from Chromium's own Event Timing, and the memory of the window's processes.
// It speaks the DevTools protocol to the window, so the same run measures a plain Chromium, the Electron shell and
// the Tauri shell on WebView2 (docs/navrhy/2026-12-prepis, phase 5).
//
//   bun tests/bench/bench.ts --window tauri:<weft.exe> [--label tauri] [--cpu 1,4] [--csv out.csv]
//   bun tests/bench/bench.ts --window electron:<desktop dir with node_modules>     (the shell at tag electron-last)
//   bun tests/bench/bench.ts --window chromium:/usr/bin/chromium
//   bun tests/bench/bench.ts compare <csv> <base label> <new label>              fails when new is >10 % slower
//
// The server is the pretend one of tests/fixtures (made-up chats, `--extra` more of them) unless `--server <url>`
// names a real one (tests/bench/run.sh: a tunnel to asus, LOGIN_TOKEN). Then every write but login, logout and search
// is answered here with a fake, so nothing reaches real people. HTTPS and WSS requests (anywhere but the local origin) fail.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { buildApp, serve } from '../fixtures/homeserver.ts';

const ROOT = resolve(import.meta.dir, '..', '..');
const win = process.platform === 'win32';
const SEL = { item: '.side .item', chat: '[data-scroll=chat]', event: '[data-scroll=chat] [data-event]', composer: '.ccompose textarea', search: '.cmdinput' };

type Row = { target: string; cpu: number; metric: string; n: number; median: number; p95: number; max: number };
const quant = (xs: number[], q: number) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))] ?? NaN;
};

// ------------------------------------------------------------------ comparing two runs

// Timings that decide: medians at the slowest CPU in the file. Under one frame (16 ms) of difference is noise.
const GATED = ['start_ms', 'switch_ready_ms', 'switch_click_paint_ms', 'compose_key_paint_ms', 'search_key_paint_ms'];

function readCsv(file: string): Row[] {
  return readFileSync(file, 'utf8').trim().split('\n').slice(1).filter((l) => l.trim()).map((l) => {
    const [target = '', cpu, metric = '', n, median, p95, max] = l.split(',');
    return { target, cpu: Number(cpu), metric, n: Number(n), median: Number(median), p95: Number(p95), max: Number(max) };
  });
}

function compare(file: string, base: string, next: string): number {
  const rows = readCsv(file);
  const cpu = Math.max(...rows.map((r) => r.cpu));
  // each target may have run several rounds: its best median counts (CI runners are noisy)
  const best = (target: string, metric: string) => {
    const xs = rows.filter((r) => r.target === target && r.cpu === cpu && r.metric === metric && r.n > 0 && Number.isFinite(r.median)).map((r) => r.median);
    return xs.length ? Math.min(...xs) : NaN;
  };
  let fails = 0;
  console.log(`CPU ${cpu}x, best median of each: ${base} → ${next}`);
  const metrics = [...new Set(rows.map((r) => r.metric))];
  for (const m of metrics) {
    const a = best(base, m), b = best(next, m);
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    const gated = GATED.includes(m);
    const worse = gated && b > a * 1.1 && b - a > 16;
    if (worse) fails++;
    console.log(`${worse ? 'FAIL' : gated ? 'ok  ' : '    '} ${m.padEnd(24)} ${String(a).padStart(7)} → ${String(b).padStart(7)}${a ? ` (${b >= a ? '+' : ''}${Math.round(((b - a) / a) * 100)} %)` : ''}`);
  }
  for (const t of [base, next]) if (!rows.some((r) => r.target === t && r.cpu === cpu)) { console.log(`FAIL ${t} measured nothing`); fails++; }
  const missing = GATED.filter((m) => !Number.isFinite(best(next, m)) && Number.isFinite(best(base, m)));
  for (const m of missing) console.log(`FAIL ${m}: ${next} did not measure it`);
  return fails + missing.length;
}

if (process.argv[2] === 'compare') {
  const [file, base, next] = process.argv.slice(3);
  if (!file || !base || !next) { console.error('bench.ts compare <csv> <base label> <new label>'); process.exit(2); }
  process.exit(compare(file, base, next) ? 1 : 0);
}

// ------------------------------------------------------------------ the DevTools protocol, by hand

type Pending = { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void };
class Cdp {
  private id = 0;
  private pending = new Map<number, Pending>();
  private listeners = new Map<string, ((p: Record<string, unknown>) => void)[]>();
  private constructor(private ws: WebSocket) {
    ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data)) as { id?: number; result?: Record<string, unknown>; error?: { message: string }; method?: string; params?: Record<string, unknown> };
      if (msg.id !== undefined) {
        const p = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) p?.reject(new Error(msg.error.message));
        else p?.resolve(msg.result ?? {});
      } else if (msg.method) for (const f of this.listeners.get(msg.method) ?? []) f(msg.params ?? {});
    };
  }
  static open(url: string) {
    const ws = new WebSocket(url);
    return new Promise<Cdp>((ok, fail) => { ws.onopen = () => ok(new Cdp(ws)); ws.onerror = () => fail(new Error(`cannot reach ${url}`)); });
  }
  send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve: resolve as (v: Record<string, unknown>) => void, reject }));
  }
  on(method: string, f: (p: Record<string, unknown>) => void) { this.listeners.set(method, [...(this.listeners.get(method) ?? []), f]); }
  close() { this.ws.close(); }
}

/** A JavaScript expression's value in the page (promises awaited). */
async function js<T>(cdp: Cdp, expr: string): Promise<T> {
  const r = await cdp.send<{ result: { value?: T }; exceptionDetails?: { text: string; exception?: { description?: string } } }>('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(`page: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
  return r.result.value as T;
}

/** Waits (each frame, or every 16 ms in a window that draws none) until `cond` is true in the page; false after `ms`.
 *  A page that navigates meanwhile (the start page goes on to the app) is asked again. */
async function until(cdp: Cdp, cond: string, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  for (;;) {
    const left = end - Date.now();
    if (left <= 0) return false;
    try {
      return await js<boolean>(cdp, `new Promise((done) => { const t0 = performance.now();
        const f = () => { let v = false; try { v = !!(${cond}); } catch {} if (v) done(true); else if (performance.now() - t0 > ${left}) done(false); else if (document.hidden) setTimeout(f, 16); else requestAnimationFrame(f); }; f(); })`);
    } catch (e) {
      if (!/navigated|context|destroyed/i.test(String(e))) throw e;
      await Bun.sleep(50);
    }
  }
}

const click = async (cdp: Cdp, x: number, y: number) => {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
};
const KEYS: Record<string, [string, number]> = { Escape: ['Escape', 27], Backspace: ['Backspace', 8], a: ['KeyA', 65], k: ['KeyK', 75] };
const press = async (cdp: Cdp, key: string, ctrl = false) => {
  const [code, vk] = KEYS[key] ?? [key, 0];
  const base = { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: ctrl ? 2 : 0 };
  if (ctrl) await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Control', code: 'ControlLeft', windowsVirtualKeyCode: 17, modifiers: 2 });
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  if (ctrl) await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Control', code: 'ControlLeft', windowsVirtualKeyCode: 17 });
};
const type = async (cdp: Cdp, text: string, delay: number) => {
  for (const ch of text) {
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch, unmodifiedText: ch });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch });
    await Bun.sleep(delay);
  }
};

// Runs in the page before its own scripts: long frames, slow input events and full rebuilds of #app, by phase.
function instrument() {
  type Perf = { phase: string; loaf: unknown[]; events: unknown[]; rebuilds: unknown[] };
  const P: Perf = ((window as unknown as { __perf: Perf }).__perf = { phase: 'boot', loaf: [], events: [], rebuilds: [] });
  type Loaf = PerformanceEntry & { blockingDuration: number; styleAndLayoutStart: number; scripts: { duration: number }[] };
  new PerformanceObserver((l) => { for (const e of l.getEntries() as Loaf[]) P.loaf.push({ phase: P.phase, start: e.startTime, duration: e.duration, script: e.scripts.reduce((a, x) => a + x.duration, 0) }); })
    .observe({ type: 'long-animation-frame', buffered: true });
  new PerformanceObserver((l) => { for (const e of l.getEntries()) P.events.push({ phase: P.phase, name: e.name, duration: e.duration, start: e.startTime }); })
    .observe({ type: 'event', durationThreshold: 16, buffered: true } as PerformanceObserverInit);
  const watch = (): unknown => {
    const root = document.getElementById('app');
    if (!root) return requestAnimationFrame(watch);
    new MutationObserver((recs) => { if (recs.some((r) => r.removedNodes.length)) P.rebuilds.push({ phase: P.phase, at: performance.now() }); }).observe(root, { childList: true });
  };
  document.addEventListener('DOMContentLoaded', watch);
  // when the last click was let go, by the page's clock (switch_ready_ms)
  addEventListener('pointerup', (e) => { (P as Perf & { up: number }).up = e.timeStamp; }, true);
}

// ------------------------------------------------------------------ the window and its processes

const freePort = () => new Promise<number>((ok) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const a = s.address(); s.close(() => ok(typeof a === 'object' && a ? a.port : 0)); }); });

/** Resident memory of a process and everything under it, by kind (MB). */
function memory(pid: number): Record<string, number> {
  const by: Record<string, number> = {};
  if (win) {
    const out = spawnSync('powershell', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.WorkingSetSize) $($_.Name)" }'], { encoding: 'utf8' }).stdout ?? '';
    const procs = out.trim().split(/\r?\n/).map((l) => { const [p, pp, ws, ...name] = l.trim().split(' '); return { pid: Number(p), ppid: Number(pp), mb: Number(ws) / 1048576, name: name.join(' ') }; });
    const tree = new Set([pid]);
    for (let grew = true; grew;) { grew = false; for (const p of procs) if (!tree.has(p.pid) && tree.has(p.ppid)) { tree.add(p.pid); grew = true; } }
    for (const p of procs) if (tree.has(p.pid)) by[p.name] = (by[p.name] ?? 0) + p.mb;
  } else {
    const out = spawnSync('ps', ['-e', '-o', 'pid=,ppid=,rss=,args='], { encoding: 'utf8' }).stdout ?? '';
    const procs = out.trim().split('\n').map((l) => { const [p, pp, rss, ...a] = l.trim().split(/\s+/); const args = a.join(' '); return { pid: Number(p), ppid: Number(pp), mb: Number(rss) / 1024, kind: args.match(/--type=([\w-]+)/)?.[1] ?? 'main' }; });
    const tree = new Set([pid]);
    for (let grew = true; grew;) { grew = false; for (const p of procs) if (!tree.has(p.pid) && tree.has(p.ppid)) { tree.add(p.pid); grew = true; } }
    for (const p of procs) if (tree.has(p.pid)) by[p.kind] = (by[p.kind] ?? 0) + p.mb;
  }
  return by;
}

type Window = { proc: ChildProcess; port: number; profile: string };

function openWindow(spec: string, url: string, port: number): Window {
  const [kind, ...rest] = spec.split(':');
  const target = rest.join(':');
  const profile = mkdtempSync(join(tmpdir(), 'weft-bench-'));
  const env: Record<string, string | undefined> = { ...process.env, SPRAVY_URL: url, SPRAVY_LOGIN_VIA: '' };
  let cmd: string, args: string[];
  if (kind === 'tauri') {
    cmd = target; args = [];
    env.SPRAVY_DEVTOOLS_PORT = String(port);
  } else if (kind === 'electron') {
    // the electron package names its binary in path.txt (its install script downloads it)
    const pkg = join(resolve(target), 'node_modules', 'electron');
    const named = existsSync(join(pkg, 'path.txt')) ? readFileSync(join(pkg, 'path.txt'), 'utf8').trim() : win ? 'electron.exe' : 'electron';
    cmd = join(pkg, 'dist', named);
    args = [target, `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`];
  } else if (kind === 'chromium') {
    cmd = target;
    args = [`--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--headless=new', '--no-first-run', '--window-size=1366,768',
      '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4', url];
    if (process.getuid?.() === 0) args.unshift('--no-sandbox');
  } else throw new Error(`--window ${spec}: tauri:<exe>, electron:<dir> or chromium:<path>`);
  if (!existsSync(cmd)) throw new Error(`${cmd} is not there`);
  const proc = spawn(cmd, args, { env, stdio: ['ignore', 'ignore', 'inherit'] });
  proc.on('error', (e) => console.log(`FAIL ${cmd}: ${e.message}`));
  return { proc, port, profile };
}

async function closeWindow(w: Window) {
  if (w.proc.exitCode === null) {
    w.proc.kill();
    await new Promise((r) => { w.proc.once('exit', r); setTimeout(r, 5000); });
  }
  for (let i = 0; i < 10; i++) { try { rmSync(w.profile, { recursive: true, force: true }); break; } catch { await Bun.sleep(500); } }
}

/** The window's page once it shows the origin: its DevTools connection. */
async function attach(port: number, origin: string): Promise<Cdp> {
  const end = Date.now() + 60_000;
  while (Date.now() < end) {
    try {
      const list = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { type: string; url: string; webSocketDebuggerUrl?: string }[];
      const page = list.find((t) => t.type === 'page' && t.url.startsWith(origin) && t.webSocketDebuggerUrl);
      if (page?.webSocketDebuggerUrl) return await Cdp.open(page.webSocketDebuggerUrl);
    } catch {}
    await Bun.sleep(250);
  }
  throw new Error(`no window with ${origin} on DevTools port ${port}`);
}

// ------------------------------------------------------------------ one measurement

async function measure(o: { window: string; label: string; cpu: number; origin: string; start: string; idleMs: number; rows: Row[]; writes: () => number }) {
  const port = await freePort();
  const w = openWindow(o.window, o.start, port);
  const rows: Row[] = [];
  const row = (metric: string, xs: number[]) => {
    const r = { target: o.label, cpu: o.cpu, metric, n: xs.length, median: Math.round(quant(xs, 0.5)), p95: Math.round(quant(xs, 0.95)), max: Math.round(xs.length ? Math.max(...xs) : NaN) };
    rows.push(r);
    console.log(`${metric.padEnd(24)} n=${String(r.n).padStart(3)} median=${r.median} p95=${r.p95} max=${r.max}`);
  };
  let cdp: Cdp | undefined;
  try {
    cdp = await attach(port, o.origin);
    const c = cdp;
    // the shell opened its start address; measure from a fresh load of it, instrumented and throttled
    await c.send('Page.enable');
    await c.send('Runtime.enable');
    await c.send('Performance.enable');
    await c.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${instrument.toString()})()` });
    // Every window lays out a page of one size. On the CI runner's small screen Electron's page was 1008x681 and
    // WebView2's 1028x749, so WebView2 drew more at each chat switch: 9-19 % slower, 0-2 % at one size.
    await c.send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 680, deviceScaleFactor: 1, mobile: false });
    await c.send('Emulation.setCPUThrottlingRate', { rate: o.cpu });
    await c.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
    // nothing outside the local origin (no CDNs, no GIF service): blocked in the browser itself, so no request waits
    // on a DevTools round trip (Fetch interception did, and WebView2's are slower). The page is plain HTTP on
    // 127.0.0.1 and asks no outside HTTP address on its own.
    await c.send('Network.enable');
    await c.send('Network.setBlockedURLs', { urls: ['https://*', 'wss://*'] });
    c.on('Runtime.exceptionThrown', (p) => console.log('PAGE ERROR', JSON.stringify(p.exceptionDetails).slice(0, 300)));
    const phase = (name: string) => { console.log(`-- ${name}`); return js(c, `window.__perf.phase = ${JSON.stringify(name)}`); };
    const ms = () => js<number>(c, 'performance.now()');

    // 1. start: navigation -> chat list on screen
    await c.send('Page.navigate', { url: o.start });
    // the page stamps the moment itself, so the DevTools round trip after it is not counted
    if (!(await until(c, `location.pathname === '/' && document.querySelectorAll(${JSON.stringify(SEL.item)}).length >= 10 && (window.__shown ??= performance.now(), true)`, 60_000))) {
      throw new Error(`the inbox did not show: ${await js(c, 'location.href + " " + document.getElementById("app")?.className').catch(String)}`);
    }
    row('start_ms', [await js<number>(c, 'window.__shown')]);

    // 2. idle with sync running: nothing is touched, so every long frame here is background work
    await phase('idle');
    const idleFrom = await ms();
    await Bun.sleep(o.idleMs);
    const idleTo = await ms();
    const mem = memory(w.proc.pid ?? 0);
    console.log(`memory after idle: ${Object.entries(mem).map(([k, v]) => `${k}=${Math.round(v)}`).join(' ')}`);
    row('rss_mb', [Object.values(mem).reduce((a, b) => a + b, 0)]);

    // 3. switch between the first 12 chats in the list
    await phase('switch');
    const ready: number[] = [];
    const count = Math.min(12, await js<number>(c, `document.querySelectorAll(${JSON.stringify(SEL.item)}).length`));
    for (let i = 0; i < count; i++) {
      // the client may rebuild its DOM at any moment, so click by position
      const pt = await js<{ x: number; y: number; hash: string }>(c, `(() => { const e = document.querySelectorAll(${JSON.stringify(SEL.item)})[${i}]; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, hash: location.hash }; })()`);
      // ready = from letting the button go, which is what opens a chat, until another chat is open (the address changed)
      // with its messages on screen, then two frames. The page watches for it before the click and by its own clock:
      // counted from the press, or watched for only after the click, it would hold the DevTools connection's round trips.
      await js(c, `{ const P = window.__perf; P.up = 0; const t0 = performance.now();
        P.ready = new Promise((done) => { const f = () => {
          if (P.up && location.hash !== ${JSON.stringify(pt.hash)} && (document.querySelectorAll(${JSON.stringify(SEL.event)}).length || document.querySelector('.detail .paper, .chat .empty')))
            requestAnimationFrame(() => requestAnimationFrame(() => done(performance.now() - P.up)));
          else if (performance.now() - t0 > 30000) done(null); else requestAnimationFrame(f); }; f(); }); 0 }`);
      await click(c, pt.x, pt.y);
      const took = await js<number | null>(c, 'window.__perf.ready');
      if (took !== null) ready.push(took);
      await Bun.sleep(1500); // let this chat's history and media arrive before the next click
    }

    // 4. typing in the composer of a chat
    await phase('compose');
    const box = await js<{ x: number; y: number } | null>(c, `(() => { const e = document.querySelector(${JSON.stringify(SEL.composer)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (box) {
      await click(c, box.x, box.y);
      await type(c, 'Toto je meranie rýchlosti písania, neposielať.', 60);
      await press(c, 'a', true);
      await press(c, 'Backspace');
    }

    // 5. search (Ctrl+K), typed letter by letter
    await phase('search');
    await press(c, 'k', true);
    await until(c, `document.querySelector(${JSON.stringify(SEL.search)})`, 5000);
    await type(c, 'ahoj kedy pride', 150);
    await Bun.sleep(1000);
    await press(c, 'Escape');

    // 6. scroll the open chat back through its history
    await phase('scroll');
    const pane = await js<{ x: number; y: number } | null>(c, `(() => { const e = document.querySelector(${JSON.stringify(SEL.chat)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (pane) for (let i = 0; i < 30; i++) { await c.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: pane.x, y: pane.y, deltaX: 0, deltaY: -300 }); await Bun.sleep(50); }
    await phase('end');
    await Bun.sleep(500);

    type Perf = { loaf: { phase: string; duration: number }[]; events: { phase: string; name: string; duration: number }[]; rebuilds: { phase: string }[] };
    const P = await js<Perf>(c, 'window.__perf');
    const loaf = (ph: string) => P.loaf.filter((e) => e.phase === ph).map((e) => e.duration);
    const ev = (ph: string, names: string[]) => P.events.filter((e) => e.phase === ph && names.includes(e.name)).map((e) => e.duration);
    const keys = ['keydown', 'keypress', 'keyup', 'input', 'beforeinput'];
    row('idle_rebuilds_per_min', [P.rebuilds.filter((r) => r.phase === 'idle').length / ((idleTo - idleFrom) / 60000)]);
    row('idle_long_frame_ms', loaf('idle'));
    row('switch_click_paint_ms', ev('switch', ['click', 'pointerdown', 'pointerup']));
    row('switch_ready_ms', ready);
    row('switch_rebuilds', [P.rebuilds.filter((r) => r.phase === 'switch').length / Math.max(1, count)]);
    row('compose_key_paint_ms', ev('compose', keys));
    row('compose_long_frame_ms', loaf('compose'));
    row('search_key_paint_ms', ev('search', keys));
    row('search_long_frame_ms', loaf('search'));
    row('scroll_long_frame_ms', loaf('scroll'));
    row('all_frames_over_50ms', [P.loaf.filter((e) => e.duration > 50).length]);
    const m = Object.fromEntries((await c.send<{ metrics: { name: string; value: number }[] }>('Performance.getMetrics')).metrics.map((x) => [x.name, x.value]));
    if (m.JSHeapUsedSize) row('js_heap_mb', [m.JSHeapUsedSize / 1048576]);
    if (m.Nodes) row('dom_nodes', [m.Nodes]);
    console.log(`writes the server took (all fake): ${o.writes()}`);
    o.rows.push(...rows);
  } finally {
    cdp?.close();
    await closeWindow(w);
  }
}

// ------------------------------------------------------------------ the server, real or pretend

const { values } = parseArgs({ options: {
  window: { type: 'string', multiple: true }, label: { type: 'string', multiple: true }, cpu: { type: 'string', default: '4' },
  csv: { type: 'string' }, stage: { type: 'string' }, server: { type: 'string' }, extra: { type: 'string', default: '150' },
  idle: { type: 'string', default: '30000' }, rounds: { type: 'string', default: '1' } } });
const windows = values.window ?? [];
if (!windows.length) { console.error('bench.ts --window tauri:<exe>|electron:<dir>|chromium:<path> [--window …] [--label …] [--cpu 1,4] [--csv file] [--server url] [--rounds n]'); process.exit(2); }
const labels = windows.map((w, i) => values.label?.[i] ?? w.split(':')[0] ?? w);

let stage = values.stage ? resolve(values.stage) : '';
const built = stage ? '' : mkdtempSync(join(tmpdir(), 'weft-bench-app-'));
if (!stage) { stage = join(built, 'app'); buildApp(ROOT, stage); }

let origin: string, start: string, writes: () => number, stop: () => void;
let logout = async () => {};
if (values.server) {
  // a real server: static files from the stage, the API through to it, writes faked
  const base = values.server.replace(/\/$/, '');
  const token = process.env.LOGIN_TOKEN;
  if (!token) { console.error('--server needs LOGIN_TOKEN (an m.login.token)'); process.exit(2); }
  const login = (await (await fetch(`${base}/_matrix/client/v3/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'm.login.token', token, initial_device_display_name: 'overenie: meranie' }) })).json()) as { access_token?: string; user_id?: string };
  if (!login.access_token) throw new Error('login failed');
  logout = async () => { await fetch(`${base}/_matrix/client/v3/logout`, { method: 'POST', headers: { Authorization: `Bearer ${login.access_token}` } }).catch(() => console.log('logout failed: tests/bench/run.sh cleans up')); };
  let faked = 0;
  const page = `<!doctype html><meta charset="utf-8"><script>localStorage.setItem('ep_token', ${JSON.stringify(login.access_token)}); localStorage.setItem('ep_user', ${JSON.stringify(login.user_id)}); localStorage.setItem('ep_show_all', '1'); location.replace('/');</script>`;
  const front = Bun.serve({ hostname: '127.0.0.1', port: 0, idleTimeout: 120, async fetch(req) {
    const u = new URL(req.url);
    if (u.pathname === '/bench') return new Response(page, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
    const file = join(stage, u.pathname === '/' ? 'index.html' : decodeURIComponent(u.pathname.slice(1)));
    if (req.method === 'GET' && !u.pathname.startsWith('/_') && resolve(file).startsWith(stage) && existsSync(file) && statSync(file).isFile()) {
      return new Response(Bun.file(file), { headers: { 'Cache-Control': file.endsWith('.html') ? 'no-cache' : 'max-age=3600' } });
    }
    if (!(req.method === 'GET' || req.method === 'HEAD' || /\/(login|search)$/.test(u.pathname))) { faked++; return Response.json({}); }
    const headers = new Headers(req.headers);
    headers.delete('host');
    return fetch(base + u.pathname + u.search, { method: req.method, headers, body: req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.arrayBuffer(), signal: req.signal });
  } });
  origin = `http://127.0.0.1:${front.port}`;
  start = `${origin}/bench`;
  writes = () => faked;
  stop = () => front.stop(true);
} else {
  const demo = serve({ app: stage, extra: Number(values.extra), perChat: 40, answer: false });
  origin = demo.url;
  start = `${origin}/demo`;
  writes = () => demo.world.writes;
  stop = () => demo.server.stop(true);
}

const rows: Row[] = [];
let failed = 0;
try {
  for (let round = 0; round < Number(values.rounds); round++) {
    for (const cpu of values.cpu.split(',').map(Number)) {
      for (const [i, w] of windows.entries()) {
        console.log(`== ${labels[i]}, CPU ${cpu}x${Number(values.rounds) > 1 ? `, round ${round + 1}` : ''}`);
        try { await measure({ window: w, label: labels[i] ?? w, cpu, origin, start, idleMs: Number(values.idle), rows, writes }); }
        catch (e) { console.log(`FAIL ${labels[i]}: ${e instanceof Error ? e.message : e}`); failed++; }
      }
    }
  }
} finally {
  stop();
  await logout();
  if (built) rmSync(built, { recursive: true, force: true });
}
if (values.csv && rows.length) {
  mkdirSync(dirname(resolve(values.csv)), { recursive: true });
  if (!existsSync(values.csv)) writeFileSync(values.csv, 'target,cpu,metric,n,median,p95,max\n');
  appendFileSync(values.csv, rows.map((r) => [r.target, r.cpu, r.metric, r.n, r.median, r.p95, r.max].join(',')).join('\n') + '\n');
}
process.exit(failed ? 1 : 0);
