#!/usr/bin/env bun
// Whether Weft stutters: every use Karchi has, driven in Chromium with the processor slowed down (4× by default) over a
// made-up account as large as a real one (big.ts), while messages arrive and the device takes its copies of the chats.
//
//   BROWSER_SLOT_MEM=4G tools/browser-slot bun tests/speed/speed.ts            the table
//   … --check                      a minute of the main uses; fails when one is over its limit (LIMITS) in every
//                                  round it gets (features/weft-sa-neseka runs it)
//   … --only typing,search         only these groups (start, typing, search, chat, views, away, labs, phone)
//   … --json out.json --rounds 3 --cpu 4 --stage <a built client>
//   … --profile search             writes a .cpuprofile of that group beside --json
//
// Two numbers for each use: the longest block (one task of the window's thread, so for how long Weft answers nothing)
// and the time from the key or click until its result is on the screen. For typing it is every key: from the press
// until its letter is painted. Chromium runs without the 60 Hz limit, so a number is what Weft takes, not the wait
// for the screen's next frame (up to 17 ms more on any program). The table's times are the clock's, so take them on a
// quiet machine; the check counts processor time (`cpu`). Nothing leaves 127.0.0.1.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, loadavg, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import puppeteer, { type CDPSession, type Page } from 'puppeteer-core';
import { buildApp, serve, type World } from '../fixtures/homeserver.ts';
import { HUGE_GROUP, LONG_CHAT, RARE, REAL, arrive, grow, growLabs } from './big.ts';

const { values: opt } = parseArgs({ options: { cpu: { type: 'string', default: '4' }, rounds: { type: 'string', default: '3' }, only: { type: 'string' }, json: { type: 'string' },
  stage: { type: 'string' }, check: { type: 'boolean' }, profile: { type: 'string' }, trace: { type: 'boolean' }, bare: { type: 'boolean' } } }); // --trace: what a start downloads; --bare: without the copies of whole histories
const CHROME = process.env.CHROME_PATH || ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'].find((p) => existsSync(p));
const cpu = Number(opt.cpu), rounds = Number(opt.rounds);
const wants = (group: string) => (opt.check ? group === 'check' : opt.only ? opt.only.split(',').includes(group) : group !== 'check');

/** What Karchi asked for (2026-12-24), in ms: `block` the longest block, `shown` until the result is seen, `p95` and
 *  `max` from a key to its letter. The numbers are with the processor `--cpu` times slower. The check counts `shown` as
 *  processor time, so waiting (a timer, a slow worker, asus) shows only by the clock: `wait`, loose, as other work
 *  on the machine is in it. */
const LIMITS: Record<string, { block?: number; shown?: number; wait?: number; p95?: number; max?: number }> = {
  'Písanie, kým chodia správy': { p95: 16, max: 50 },
  'Hľadanie chatu (Ctrl+K)': { shown: 100, wait: 1000, max: 50 },
  'Hľadanie slova v správach': { shown: 100, wait: 1000, max: 50 },
  'Otvorenie dlhého chatu': { shown: 100, wait: 1000 },
  'Prepnutie chatu': { shown: 100, wait: 1000 },
  'Listovanie do starej histórie': { block: 50 },
};
/** What a start with Weft already on the device may download, kB (2755 before). */
const START_KB = 700;

/** One use: what was measured of it, over all rounds. */
type Use = { group: string; name: string; blocks: number[]; shown: number[]; keys: number[] };
const uses = new Map<string, Use>();
const use = (group: string, name: string) => { let u = uses.get(name); if (!u) uses.set(name, u = { group, name, blocks: [], shown: [], keys: [] }); return u; };
const quant = (xs: number[], q: number) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(q * xs.length))]! : NaN);

// In the page, before its own scripts.
type Probe = { from: number; wait: (cond: string, ms: number) => Promise<number>; ready: Promise<number>; sample: (n: number) => Promise<void> };
function probe() {
  const P = ((window as unknown as { __speed: Probe }).__speed = { from: 0 } as unknown as Probe);
  let down = 0, n = Math.round(performance.timeOrigin % 1e7) * 1000; // no page has the marks of another
  // A mark stands in the frame itself: what is counted ends with that frame's task, not with whatever ran after it.
  const mark = (what: string, from: number, to: number) => { n++; performance.mark(`speed:${what}:${n}:a`, { startTime: from }); performance.mark(`speed:${what}:${n}:b`, { startTime: to }); };
  addEventListener('keydown', (e) => { down = e.timeStamp; if (!P.from) P.from = e.timeStamp; }, true);
  addEventListener('pointerup', (e) => { if (!P.from) P.from = e.timeStamp; }, true);
  addEventListener('wheel', (e) => { if (!P.from) P.from = e.timeStamp; }, true);
  // letters a key alone does not make (í, š) come without a keydown
  addEventListener('beforeinput', (e) => { down ||= e.timeStamp; }, true);
  addEventListener('input', () => {
    const at = down;
    down = 0;
    requestAnimationFrame(() => mark('key', at, performance.now()));
  }, true);
  // The sample work: rows built, laid out and taken away, names read and sorted, as Weft's own work goes. It is the same
  // in every build and page, so the time it takes says how fast the processor runs at the moment.
  const work = () => {
    const host = document.createElement('div'), root = host.attachShadow({ mode: 'open' }), names = new Map<string, number>();
    host.style.cssText = 'position:fixed;left:0;top:0;width:600px;height:10px;visibility:hidden;contain:strict';
    root.innerHTML = '<style>div{display:flex;gap:4px;padding:2px}b{font:700 11px monospace}span{flex:1;overflow:hidden}</style>';
    for (let i = 0; i < 120; i++) {
      const row = document.createElement('div'), b = document.createElement('b'), text = document.createElement('span');
      const name = `Vzorový riadok číslo ${i * 7919 % 1000}`;
      b.textContent = name; text.textContent = `${name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()} a jeho text`;
      row.append(b, text); root.append(row); names.set(name, i);
    }
    document.body.append(host);
    const high = root.lastElementChild!.getBoundingClientRect().height;
    const sorted = [...names.keys()].sort((x, y) => x.localeCompare(y)).map((x) => ({ x, high, at: names.get(x) }));
    host.remove();
    return JSON.stringify(sorted).length;
  };
  P.sample = async (times) => {
    for (let i = 0; i < times; i++) await new Promise<void>((done) => setTimeout(() => { const from = performance.now(); work(); mark('sample', from, performance.now()); done(); }));
  };
  // from the next key or click until `cond` holds and is painted
  P.wait = (cond, ms) => {
    P.from = 0;
    const is = new Function(`return !!(${cond})`) as () => boolean, t0 = performance.now();
    return (P.ready = new Promise<number>((done) => {
      // Looked at in the frame that draws each change, so work Weft leaves for after that frame does not count.
      let over = false, frame = 0;
      const end = (n: number) => { if (over) return; over = true; seen.disconnect(); done(n); };
      const look = () => {
        frame = 0;
        let ok = false;
        try { ok = P.from > 0 && is(); } catch { /* not there yet */ }
        if (ok) { mark('shown', P.from, performance.now()); end(performance.now() - P.from); }
      };
      const seen = new MutationObserver(() => { frame ||= requestAnimationFrame(look); });
      seen.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
      const again = () => { if (over) return; if (performance.now() - t0 > ms) return end(-1); frame ||= requestAnimationFrame(look); setTimeout(again, 50); };
      again();
    }));
  };
}

// In the slot's own scope Chromium goes before the other work on the machine.
const scope = existsSync('/proc/self/cgroup') ? readFileSync('/proc/self/cgroup', 'utf8').trim().replace(/^0::/, '') : '';
if (/\/run-[^/]*\.scope$/.test(scope)) try { writeFileSync(`/sys/fs/cgroup${scope}/cpu.weight`, '5000'); } catch { /* no processor share to set there */ }

// On a processor with two kinds of cores it keeps to the fast ones: two of them on asus, as many as x270 has.
const speeds = cpus().map((_, i) => { try { return Number(readFileSync(`/sys/devices/system/cpu/cpu${i}/cpufreq/cpuinfo_max_freq`, 'utf8')); } catch { return 0; } });
const fast = speeds.flatMap((x, i) => (x > 0.95 * Math.max(...speeds) ? [i] : []));
if (fast.length > 1 && fast.length < speeds.length) Bun.spawnSync(['taskset', '-apc', fast.join(','), String(process.pid)]);

const stage = opt.stage ? resolve(opt.stage) : mkdtempSync(join(tmpdir(), 'weft-speed-app-'));
if (!opt.stage) buildApp(resolve(import.meta.dir, '..', '..'), stage);
let world!: World;
const demo = serve({ app: stage, answer: false, gzip: true, grow: (w) => { world = w; grow(w, opt.check ? { ...REAL, long: 6000, group: 4000, rest: 20_000 } : REAL); if (wants('labs') || wants('phone')) growLabs(w); } });
const browser = await puppeteer.launch({ executablePath: CHROME!, headless: true, defaultViewport: { width: 1366, height: 768 }, protocolTimeout: 600_000,
  args: ['--no-sandbox', '--password-store=basic', '--disable-frame-rate-limit', '--disable-gpu-vsync', '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4'] });

let page!: Page, cdp!: CDPSession;
const errors: string[] = [];
const open = async () => {
  page = await browser.newPage();
  cdp = await page.createCDPSession();
  page.on('pageerror', (e) => errors.push(String((e as Error).stack ?? e).split('\n').slice(0, 4).join(' ')));
  await page.evaluateOnNewDocument(probe);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
};
const slow = (rate: number) => cdp.send('Emulation.setCPUThrottlingRate', { rate: opt.check ? 1 : rate });
/* The table slows the page's thread down for real, which needs a quiet machine. The check runs it as fast as it goes and
 * multiplies the processor time it took by `cpu` and by how fast the processor ran (`P.sample` against SAMPLE_MS): under
 * other work asus runs at a third of its speed, changing many times a second. That only ever makes a number worse, so:
 * what happens once (a chat opened) counts by its best round, against the sample's fast runs; the worst of many (keys,
 * the wheel) by the best round too, but against the sample's slow runs, as one of many always meets a slow moment. On a
 * quiet machine the two are the same. */
/** What the sample work takes on asus when nothing else runs, ms of processor time. */
const SAMPLE_MS = 2.8;
type Run = { name: string; step: number; round: number; once: boolean; block: number; shown: number; wait: number; keys: number[]; samples: number[] };
const runs: Run[] = [];
let round = 0;
/** The check's numbers for one use, over the rounds it got (above). */
function judged(name: string) {
  const mine = runs.filter((r) => r.name === name), all = [...new Set(mine.map((r) => r.round))], fast = cpu * SAMPLE_MS / quant(runs.flatMap((r) => r.samples), 0.2);
  const slow = (rs: Run[]) => cpu * SAMPLE_MS / quant(rs.flatMap((r) => r.samples), 0.8);
  const best = (xs: number[]) => (xs.length ? Math.min(...xs) : NaN), worst = (xs: number[]) => (xs.length ? Math.max(...xs) : NaN);
  const steps = [...new Set(mine.map((r) => r.step))].map((n) => mine.filter((r) => r.step === n)), once = steps.filter((rs) => rs[0]!.once);
  const keys = all.map((n) => mine.filter((r) => r.round === n)).map((rs) => rs.flatMap((r) => r.keys).map((ms) => ms * slow(rs))).filter((ks) => ks.length);
  return { block: worst(steps.map((rs) => best(rs.map((r) => r.block * (r.once ? fast : slow([r])))))), shown: worst(once.map((rs) => best(rs.map((r) => r.shown * fast)))),
    wait: worst(once.map((rs) => best(rs.map((r) => r.wait)))),    p95: best(keys.map((ks) => quant(ks, 0.95))), max: best(keys.map(worst)) };
}
/** The limits a use is over, as they are said. */
const overOf = (name: string) => { const l = LIMITS[name] ?? {}, is = judged(name); return (Object.keys(l) as (keyof typeof l)[]).filter((k) => !(is[k] <= l[k]!)).map((k) => `${name}: ${WORDS[k]} ${Math.round(is[k])} ms, najviac smie ${l[k]} ms`); };
type Traced = { name: string; ph: string; pid: number; tid: number; ts: number; tdur?: number; dur?: number; args?: { name?: string } };
/** What the window's thread did while `run` went on: its longest task, and the work between two moments (marks). */
async function traced(run: () => Promise<unknown>) {
  await page.tracing.start({ categories: ['-*', 'disabled-by-default-devtools.timeline', 'blink.user_timing'] });
  let raw: Uint8Array | undefined;
  try { await sample(5); await run(); await sample(5); await page.evaluate(() => { performance.mark('speed:own'); }); } finally { raw = await page.tracing.stop(); }
  const events = (JSON.parse(new TextDecoder().decode(raw)) as { traceEvents: Traced[] }).traceEvents;
  // only Weft's own page (its marks say which): a browser's built-in extension has a thread of the same name
  const own = new Set(events.filter((e) => e.name.startsWith('speed:')).map((e) => e.pid));
  const main = new Set(events.filter((e) => e.name === 'thread_name' && e.args?.name === 'CrRendererMain' && own.has(e.pid)).map((e) => `${e.pid}/${e.tid}`));
  let tasks = events.filter((e) => e.name === 'RunTask' && e.ph === 'X' && main.has(`${e.pid}/${e.tid}`)).map((e) => ({ from: e.ts, to: e.ts + (e.dur ?? 0), ms: (e.tdur ?? e.dur ?? 0) / 1000 }));
  const marks = events.filter((e) => e.name.startsWith('speed:')).sort((a, b) => a.ts - b.ts);
  /** Pairs of marks `speed:<what>:<n>:a` and `…:b`: the thread's work from one to the other, a key's and a click's to the end of
   *  the frame that shows it; `clock`: the time between them instead. */
  const between = (what: string, clock = false) => marks.filter((m) => m.name.startsWith(`speed:${what}:`) && m.name.endsWith(':a')).flatMap((a) => {
    const b = marks.find((m) => m.name === `${a.name.slice(0, -1)}b`);
    if (!b) return [];
    const till = what === 'sample' ? b.ts : Math.max(b.ts, ...tasks.filter((t) => t.from <= b.ts && t.to > b.ts).map((t) => t.to));
    if (clock) return [(till - a.ts) / 1000];
    return [tasks.reduce((sum, t) => sum + (t.to > t.from ? t.ms * Math.max(0, Math.min(t.to, till) - Math.max(t.from, a.ts)) / (t.to - t.from) : 0), 0)];
  });
  const sampled = marks.filter((m) => m.name.startsWith('speed:sample:')).map((m) => m.ts), samples = between('sample');
  tasks = tasks.filter((t) => !sampled.some((at) => at >= t.from && at <= t.to));
  return { longest: Math.max(0, ...tasks.map((t) => t.ms)), between, samples };
}

const WORDS = { block: 'zablokovanie', shown: 'výsledok až po', wait: 'čakanie na výsledok', p95: 'od klávesu po znak (95 zo 100)', max: 'najpomalší kláves' };
/** Runs `act` as one use: its longest block, and with `until` the time to the visible result. */
async function measure(u: Use, act: () => Promise<unknown>, until = '', settle = 400) {
  let shown = 0;
  const did = await traced(async () => {
    if (until) await page.evaluate((c) => { void (window as unknown as { __speed: Probe }).__speed.wait(c, 20_000); }, until);
    await act();
    if (until) shown = await page.evaluate(() => (window as unknown as { __speed: Probe }).__speed.ready);
    await Bun.sleep(settle);
  });
  if (shown < 0) errors.push(`${u.name}: výsledok sa neukázal (${until})`);
  if (opt.check) {
    runs.push({ name: u.name, step: runs.filter((r) => r.name === u.name && r.round === round).length, round, once: !!until, block: did.longest, shown: shown < 0 ? 20_000 : did.between('shown')[0] ?? (until ? 20_000 : 0), wait: shown < 0 ? 20_000 : shown, keys: did.between('key'), samples: did.samples });
    return;
  }
  u.blocks.push(did.longest);
  if (until) u.shown.push(shown < 0 ? 20_000 : did.between('shown', true)[0] ?? shown);
  u.keys.push(...did.between('key', true));
}
const key = async (combo: string) => {
  const keys = combo.split('+');
  for (const k of keys.slice(0, -1)) await page.keyboard.down(k as 'Control');
  await page.keyboard.press(keys.at(-1) as 'k');
  for (const k of keys.slice(0, -1).reverse()) await page.keyboard.up(k as 'Control');
};
const sample = (times: number) => (opt.check ? page.evaluate((n) => (window as unknown as { __speed?: Probe }).__speed?.sample(n), times) : undefined);
/** Between keys the processor rests and slows down, so the check's sample work runs there too, not only before and after. */
const type = async (text: string, gap = 90) => {
  for (const [i, ch] of [...text].entries()) {
    await page.keyboard.type(ch);
    await Bun.sleep(i % 2 ? gap / 2 : gap);
    if (i % 2) { await sample(1); await Bun.sleep(gap / 2); }
  }
};
const there = (sel: string) => page.waitForSelector(sel, { timeout: 30_000 });
const BOX = '.ccompose textarea', CHAT = '[data-scroll=chat]';
const titled = (name: string) => `document.querySelector('.ctitle b')?.textContent === ${JSON.stringify(name)} && document.querySelectorAll('${CHAT} [data-event]').length > 5`;
/** The middle of the inbox row that reads `name`, or of the n-th one that is not open. */
/** Where a chat's row is, once it has stood there for a moment: messages coming in move the rows under the mouse. */
const rowAt = (what: string | number, mail = false) => page.evaluate(async (w, mail) => {
  const look = () => {
    const rows = [...document.querySelectorAll<HTMLElement>('.sidelist .item')];
    const e = typeof w === 'number' ? rows.filter((x) => !x.classList.contains('sel') && (mail || /^(!|merge:)/.test(x.dataset.key || '')))[w] : rows.find((x) => x.innerText.includes(w));
    if (!e) return null;
    e.scrollIntoView({ block: 'nearest' });
    const r = e.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, name: e.querySelector('b')?.textContent ?? '' };
  };
  let at = look();
  for (let i = 0; i < 10; i++) {
    await new Promise((done) => setTimeout(done, 150));
    const now = look();
    if (JSON.stringify(now) === JSON.stringify(at)) break;
    at = now;
  }
  return at;
}, what, mail);
const clickRow = async (what: string | number) => { const at = await rowAt(what); if (!at) throw new Error(`v inboxe nie je ${what}`); await page.mouse.click(at.x, at.y); };
const toTop = () => page.evaluate(() => { document.querySelector('.sidelist')!.scrollTop = 0; });
let news = 50_000;
/** Something new came to the chat, so its row stands among the first ones. */
const bump = async (name: string) => {
  const r = [...world.rooms.values()].find((x) => x.members.size === 2 ? [...x.members.values()].includes(name) : x.state.some((e) => e.content.name === name))!;
  arrive(world, ++news, r.id.slice(1).split(':')[0]);
  await toTop();
  await page.waitForFunction((n) => [...document.querySelectorAll<HTMLElement>('.sidelist .item')].slice(0, 9).some((x) => x.innerText.includes(n)), { timeout: 15_000 }, name);
};
const goTo = async (name: string) => { await bump(name); await clickRow(name); await page.waitForFunction(titled(name), { timeout: 30_000 }); await Bun.sleep(600); };
/** Ctrl+K lists something that reads `word`. */
const found = (n: string) => `document.querySelector('.cmdinput')?.value === ${JSON.stringify(n)} && [...document.querySelectorAll('.results .res')].some((x) => x.textContent.normalize('NFKD').replace(/[\\u0300-\\u036f]/g, '').toLowerCase().includes(${JSON.stringify(n.split(' ')[0])}))`;
const clear = async () => { await page.focus(BOX); await key('Control+a'); await key('Backspace'); await Bun.sleep(150); };

/** Messages come: one each `gap` ms into chats all over the account, every fourth into the open one. */
function incoming(gap: number, into: string) {
  let n = 0;
  const t = setInterval(() => { n++; arrive(world, n, n % 4 ? undefined : into); }, gap);
  return () => clearInterval(t);
}

/** The bytes a start takes from asus, compressed as Caddy sends them: until Weft asked for nothing new for 3 s. */
async function startBytes(go: () => Promise<unknown>) {
  demo.sent.clear();
  await go();
  let sum = -1;
  for (let i = 0; i < 40; i++) {
    const n = [...demo.sent].filter(([k]) => !k.startsWith('/_archive/rooms') && !k.includes('/messages')).reduce((a, [, b]) => a + b, 0);
    if (n === sum) break;
    sum = n;
    await Bun.sleep(3000);
  }
  if (opt.trace) console.log([...demo.sent].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, b]) => `  ${k} ${Math.round(b / 1024)} kB`).join('\n'));
  return sum;
}
const bytes: Record<string, number[]> = { first: [], again: [] };
const LISTED = `document.querySelectorAll('.sidelist .item').length >= 10`;

async function start(first: boolean) {
  const u = use('start', first ? 'Štart na novom zariadení' : 'Štart appky');
  await slow(cpu);
  const go = async () => {
    await cdp.send('Page.navigate', { url: first ? `${demo.url}/demo` : `${demo.url}/` });
    await page.waitForFunction(`location.pathname === '/' && ${LISTED} && (window.__shown ??= performance.now())`, { timeout: 120_000, polling: 30 });
    u.shown.push(await page.evaluate('window.__shown') as number);
  };
  u.blocks.push((await traced(async () => { bytes[first ? 'first' : 'again']!.push(await startBytes(go)); })).longest);
}

async function profiled(group: string, run: () => Promise<void>) {
  if (opt.profile !== group) return run();
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 500 });
  await cdp.send('Profiler.start');
  await run();
  const { profile } = await cdp.send('Profiler.stop');
  writeFileSync(`${opt.json ?? '/tmp/speed'}.${group}.cpuprofile`, JSON.stringify(profile));
}

const groups: Record<string, () => Promise<void>> = {
  async typing() {
    const short = 'Ahoj, prídem o piatej.', long = 'Toto je dlhšia správa, ktorá sa zalomí na viac riadkov. '.repeat(3);
    await goTo([...world.rooms.get('!velky-2:demo.localhost')!.members.values()][1]!);
    await page.focus(BOX);
    await measure(use('typing', 'Písanie krátkej správy'), () => type(short));
    await clear();
    await measure(use('typing', 'Písanie dlhej správy'), () => type(long, 60));
    await clear();
    await goTo(HUGE_GROUP);
    await page.focus(BOX);
    await measure(use('typing', 'Písanie v obrovskej skupine'), () => type(short));
    await measure(use('typing', 'Odoslanie správy'), () => key('Enter'), `[...document.querySelectorAll('${CHAT} [data-event]')].at(-1)?.textContent.includes(${JSON.stringify(short)}) && !document.querySelector('${BOX}').value`, 900);
    await clear();
    const stop = incoming(400, 'skola');
    await measure(use('typing', 'Písanie, kým chodia správy'), () => type(long, 60));
    stop();
    await clear();
    // An answer to somebody's message: ↑ picks one, R answers it.
    await measure(use('typing', 'Odpoveď s citátom'), async () => { await key('ArrowUp'); await Bun.sleep(200); await key('r'); await Bun.sleep(300); await type(short); });
    await key('Escape');
    await clear();
    await measure(use('typing', 'Zmienka (@meno)'), async () => { await type('Pozri '); await type('@pet', 120); await Bun.sleep(200); await key('Enter'); await type(' dík'); });
    await clear();
    await measure(use('typing', 'Emoji (:sme)'), async () => { await type('Super '); await type(':sme', 120); await Bun.sleep(200); await key('Enter'); await type(' ok'); });
    await clear();
  },
  async search() {
    await key('Escape');
    const find = async (u: Use, word: string) => {
      await key('Control+k');
      await there('.cmdinput');
      await Bun.sleep(300);
      // the first letters fast, then the time from the last key until the rows answer the whole word
      const u2 = use('search', `${u.name}: písanie`);
      await measure(u2, () => type(word.slice(0, -1), 110), '', 0);
      await measure(u, () => page.keyboard.type(word.at(-1)!), found(word), 700);
      u.keys = [];
      await key('Escape');
      await Bun.sleep(250);
    };
    await find(use('search', 'Hľadanie chatu (Ctrl+K)'), 'zita');
    await find(use('search', 'Hľadanie slova v správach'), 'autobus');
    if (!opt.bare) await find(use('search', 'Hľadanie starej správy'), RARE.normalize('NFKD').replace(/[\u0300-\u036f]/g, ''));
    for (const name of [HUGE_GROUP, LONG_CHAT]) {
      await key('Control+k');
      await there('.cmdinput');
      await type(name, 60);
      await page.waitForFunction((n) => document.querySelector('.results .res.on')?.textContent?.includes(n), { timeout: 15_000 }, name);
      await Bun.sleep(500);
      await measure(use('search', 'Otvorenie chatu z hľadania'), () => key('Enter'), titled(name), 900);
    }
    await measure(use('search', 'Nová správa (Ctrl+N)'), () => key('Control+n'), `document.querySelectorAll('.cmd.new .res').length > 5`);
    await measure(use('search', 'Nová správa: písanie'), async () => { await type('zita', 110); for (let i = 0; i < 6; i++) { await key('ArrowDown'); await Bun.sleep(90); } }, '', 0);
    await key('Escape');
    await Bun.sleep(300);
    await goTo(LONG_CHAT);
    await key('Control+f');
    await there('.chatfind input');
    await measure(use('search', 'Hľadanie v chate (Ctrl+F)'), async () => { await type('autobu', 110); }, '', 0);
    await measure(use('search', 'Hľadanie v chate (Ctrl+F)'), () => page.keyboard.type('s'), `/\\d/.test(document.querySelector('.chatfind-n')?.textContent ?? '')`);
    await key('Escape');
  },
  async chat() {
    await key('Escape');
    for (const [label, name] of [['Otvorenie dlhého chatu', LONG_CHAT], ['Otvorenie obrovskej skupiny', HUGE_GROUP]] as const) {
      await bump(name);
      await Bun.sleep(500);
      const at = await rowAt(name);
      await measure(use('chat', label), () => page.mouse.click(at!.x, at!.y), titled(name), 900);
    }
    for (let i = 3; i < 11; i++) {
      const at = await rowAt(i);
      const was = await page.evaluate(() => location.hash);
      await measure(use('chat', 'Prepnutie chatu'), () => page.mouse.click(at!.x, at!.y), `location.hash !== ${JSON.stringify(was)} && document.querySelectorAll('${CHAT} [data-event]').length > 0`, 700);
    }
    const react = await page.evaluate((sel) => { const r = [...document.querySelectorAll(`${sel} [data-event]`)].at(-1)!.querySelector('.bubble')!.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, CHAT);
    await page.mouse.move(react.x, react.y);
    await Bun.sleep(300);
    const qr = await page.evaluate((sel) => { const r = [...[...document.querySelectorAll(`${sel} [data-event]`)].at(-1)!.querySelectorAll<HTMLElement>('.qr')].find((x) => x.offsetWidth)?.getBoundingClientRect(); return r && { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, CHAT);
    if (!qr) throw new Error('no reaction button on the last message');
    const reacts = await page.evaluate((sel) => [...document.querySelectorAll(`${sel} [data-event]`)].at(-1)!.querySelector('.reacts')?.innerHTML, CHAT); // the next round takes the reaction back
    await measure(use('chat', 'Reakcia'), () => page.mouse.click(qr.x, qr.y), `[...document.querySelectorAll('${CHAT} [data-event]')].at(-1)?.querySelector('.reacts')?.innerHTML !== ${JSON.stringify(reacts)}`, 900);
    for (const name of [LONG_CHAT, HUGE_GROUP]) {
      await goTo(name);
      const wheel = async (n: number, dy: number) => { for (let i = 0; i < n; i++) { await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 800, y: 400, deltaX: 0, deltaY: dy }); await Bun.sleep(60); } };
      await measure(use('chat', 'Listovanie do starej histórie'), () => wheel(70, -500));
      await measure(use('chat', 'Listovanie späť dole'), () => wheel(40, 700));
    }
    await toTop();
    await measure(use('chat', 'Listovanie zoznamu chatov'), async () => { for (let i = 0; i < 40; i++) { await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 150, y: 400, deltaX: 0, deltaY: 500 }); await Bun.sleep(60); } });
    await toTop();
  },
  async views() {
    await goTo(LONG_CHAT);
    await measure(use('views', 'Galéria'), () => key('Control+p'), `document.querySelectorAll('.gbody img').length > 3`);
    await key('Escape');
    await Bun.sleep(300);
    const pic = await page.evaluate(() => { const box = document.querySelector('[data-scroll=chat]')!; const e = [...box.querySelectorAll<HTMLElement>('.msg img')].findLast((x) => x.getBoundingClientRect().height > 60); e?.scrollIntoView({ block: 'center' }); const r = e?.getBoundingClientRect(); return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; });
    if (pic) { await Bun.sleep(200); await measure(use('views', 'Otvorenie fotky'), () => page.mouse.click(pic.x, pic.y), `document.querySelector('.viewer img, .overlay img, .image img')`); await key('Escape'); await Bun.sleep(200); }
    await measure(use('views', 'Feed'), () => key('Control+Shift+f'), `document.querySelectorAll('.feed-tile').length > 5`);
    await measure(use('views', 'Feed: listovanie'), async () => { for (let i = 0; i < 25; i++) { await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 900, y: 450, deltaX: 0, deltaY: 400 }); await Bun.sleep(60); } });
    await key('Escape');
    await Bun.sleep(300);
    await measure(use('views', 'Kalendár'), () => key('Control+d'), `document.querySelector('.home-calendar') && document.querySelectorAll('.home-calendar [data-uid], .home-calendar .ev, .home-calendar .calev').length > 5`);
    await measure(use('views', 'Kalendár: ďalší týždeň'), async () => { for (let i = 0; i < 4; i++) { await key('ArrowRight'); await Bun.sleep(250); } });
    await measure(use('views', 'Mapa ľudí'), () => key('Control+m'), `document.querySelectorAll('svg g').length > 100`);
    await key('Escape');
    await Bun.sleep(200);
    await key('Escape');
    await Bun.sleep(300);
    await measure(use('views', 'Nastavenia'), () => key('Control+,'), `document.querySelector('.setpane .setnav, .setnav')`);
    const tabs = await page.$$eval('.setnav [data-tab]', (xs) => xs.map((x) => (x as HTMLElement).dataset.tab!));
    for (const tab of tabs) {
      const at = await page.$eval(`.setnav [data-tab="${tab}"]`, (e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
      await measure(use('views', 'Nastavenia: záložky'), () => page.mouse.click(at.x, at.y), `document.querySelector('.setnav [data-tab="${tab}"].on, .setnav [data-tab="${tab}"][aria-selected=true], .setnav [data-tab="${tab}"][aria-current]')`, 200);
    }
    await key('Escape');
    await Bun.sleep(300);
    await measure(use('views', 'Všetky maily'), () => key('Control+0'), `document.querySelectorAll('.sidelist .item').length > 10 && [...document.querySelectorAll('.sidelist .item')].slice(0, 5).every((x) => !x.textContent.includes(${JSON.stringify(HUGE_GROUP)}))`);
    await toTop();
    await Bun.sleep(200);
    const mail = await rowAt(3, true);
    if (!mail) throw new Error('v mailoch nie je žiadny');
    await measure(use('views', 'Otvorenie mailu'), () => page.mouse.click(mail.x, mail.y), `document.querySelectorAll('${CHAT} [data-event], .detail .paper').length > 0`);
    await key('Escape');
    await key('Control+0');
    await Bun.sleep(300);
  },
  /** What Labs adds: „Bez odpovede“ counts in the foot of every draw, „Moje veci“ lists hundreds of things. */
  async labs() {
    await key('Escape');
    await key('Escape');
    await there('.feed-launch [data-key="lab:things"]');
    const stop = incoming(500, 'skola');
    await measure(use('labs', 'Doma, chodia správy'), () => Bun.sleep(8000));
    stop();
    await measure(use('labs', 'Moje veci'), () => page.click('.feed-launch [data-key="lab:things"]'), `document.querySelectorAll('.labs .res').length > 20`);
    await measure(use('labs', 'Moje veci: téma'), () => page.click('.labs [data-key="shelf:app"]'), `document.querySelector('.labs [data-key="shelf:app"].on')`);
    await page.focus('.labs .cmdinput');
    await measure(use('labs', 'Moje veci: hľadanie'), () => type('autobus vlak', 110), '', 300);
    await key('Escape');
    await Bun.sleep(300);
    await measure(use('labs', 'Bez odpovede'), () => page.click('.sidefoot [data-key="lab:replies"]'), `document.querySelectorAll('.labs .res').length > 3`);
    await key('Escape');
    await Bun.sleep(300);
  },
  /** A small phone (320 × 568, an iPhone 5s) under a finger: the two pages, a chat and back. */
  async phone() {
    await page.setViewport({ width: 320, height: 568, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await page.waitForFunction(LISTED, { timeout: 120_000 });
    await slow(cpu);
    await there('.phonetabs');
    await Bun.sleep(4000);
    const swipe = (y: number, times: number) => (async () => { for (let i = 0; i < times; i++) await cdp.send('Input.synthesizeScrollGesture', { x: 160, y: 300, yDistance: y, speed: 2400, gestureSourceType: 'touch' }); })();
    const tab = (n: number) => page.tap(`.phonetabs button:nth-child(${n})`);
    const seen = (sel: string) => `document.querySelector('${sel}')?.offsetHeight`;
    for (let i = 0; i < 2; i++) {
      await measure(use('phone', i ? 'Telefón: Kalendár' : 'Telefón: prvý raz Kalendár'), () => tab(2), `${seen('.home-calendar')} && ${seen('.sidefoot')}`);
      await measure(use('phone', 'Telefón: Správy'), () => tab(1), `${seen('.sidelist')} && !${seen('.home-calendar')}`);
    }
    const stop = incoming(500, 'skola');
    await measure(use('phone', 'Telefón: zoznam, chodia správy'), () => Bun.sleep(6000));
    stop();
    await measure(use('phone', 'Telefón: listovanie zoznamu'), () => swipe(-450, 8));
    await toTop();
    await bump(HUGE_GROUP);
    await Bun.sleep(500);
    const at = await rowAt(HUGE_GROUP);
    await measure(use('phone', 'Telefón: otvorenie chatu'), () => page.touchscreen.tap(at!.x, at!.y), titled(HUGE_GROUP), 900);
    await measure(use('phone', 'Telefón: listovanie v chate'), () => swipe(450, 8));
    await page.focus(BOX);
    const more = incoming(400, 'skola');
    await measure(use('phone', 'Telefón: písanie, chodia správy'), () => type('Ahoj, prídem o piatej a potom ideme.', 60));
    more();
    await clear();
    await measure(use('phone', 'Telefón: späť na zoznam'), () => page.tap('.chat .back'), `${seen('.sidelist')} && !document.querySelector('.chat')`);
    await tab(2);
    await Bun.sleep(400);
    await measure(use('phone', 'Telefón: Moje veci'), () => page.tap('.feed-launch [data-key="lab:things"]'), `document.querySelectorAll('.labs .res').length > 20`);
    await measure(use('phone', 'Telefón: Moje veci, listovanie'), () => swipe(-300, 5));
    await key('Escape');
    await tab(1);
    await page.setViewport({ width: 1366, height: 768 });
    await page.waitForFunction(LISTED, { timeout: 120_000 });
    await slow(cpu);
  },
  /** The uses with a limit, in about twenty seconds. */
  async check() {
    // The first opening is the first one after the start; the chat was left before each of the others.
    for (let i = 0; i < 3; i++) {
      await key('Escape');
      await bump(LONG_CHAT);
      await Bun.sleep(400);
      const at = await rowAt(LONG_CHAT);
      await measure(use('check', 'Otvorenie dlhého chatu'), () => page.mouse.click(at!.x, at!.y), titled(LONG_CHAT), i < 2 ? 200 : 900);
    }
    await measure(use('check', 'Listovanie do starej histórie'), async () => { for (let i = 0; i < 35; i++) { await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 800, y: 400, deltaX: 0, deltaY: -500 }); await Bun.sleep(60); } });
    for (let i = 3; i < 7; i++) {
      const to = await rowAt(i), was = await page.evaluate(() => location.hash);
      await measure(use('check', 'Prepnutie chatu'), () => page.mouse.click(to!.x, to!.y), `location.hash !== ${JSON.stringify(was)} && document.querySelectorAll('${CHAT} [data-event]').length > 0`, 500);
    }
    for (const [name, word] of [['Hľadanie chatu (Ctrl+K)', 'zita'], ['Hľadanie slova v správach', 'autobus']] as const) {
      await key('Control+k');
      await there('.cmdinput');
      await Bun.sleep(300);
      await measure(use('check', name), () => type(word.slice(0, -1), 110), '', 0);
      await measure(use('check', name), () => page.keyboard.type(word.at(-1)!), found(word));
      await key('Escape');
      await Bun.sleep(250);
    }
    await goTo(HUGE_GROUP);
    await page.focus(BOX);
    const stop = incoming(400, 'skola');
    await measure(use('check', 'Písanie, kým chodia správy'), () => type('Ahoj, prídem o piatej a potom ideme.', 60));
    stop();
    await clear();
  },
  async away() {
    await goTo(HUGE_GROUP);
    // Hours with Weft open, in short: messages come, the copies are written, nobody touches it.
    let stop = incoming(500, 'skola');
    await measure(use('away', 'Otvorený Weft, chodia správy'), () => Bun.sleep(20_000));
    stop();
    // The network goes and comes back with what came meanwhile.
    demo.cut(true);
    await page.evaluate(() => dispatchEvent(new Event('offline')));
    await Bun.sleep(1500);
    for (let i = 0; i < 60; i++) arrive(world, 1000 + i, i % 6 ? undefined : 'skola');
    demo.cut(false);
    const last = `Prišla správa číslo 9999 a je v nej pár slov navyše.`;
    arrive(world, 9999, 'skola');
    await measure(use('away', 'Obnovenie po výpadku siete'), async () => { await key('Shift'); await page.evaluate(() => dispatchEvent(new Event('online'))); }, `document.querySelector('${CHAT}')?.textContent.includes(${JSON.stringify(last)})`, 1500);
    // Asleep: the page is frozen, messages come, it wakes.
    await cdp.send('Page.setWebLifecycleState', { state: 'frozen' });
    for (let i = 0; i < 80; i++) arrive(world, 2000 + i, i % 8 ? undefined : 'skola');
    arrive(world, 9998, 'skola');
    await Bun.sleep(3000);
    await cdp.send('Page.setWebLifecycleState', { state: 'active' });
    await measure(use('away', 'Prebudenie zo spánku'), () => key('Shift'), `document.querySelector('${CHAT}')?.textContent.includes('číslo 9998')`, 1500);
    await page.focus(BOX);
    stop = incoming(400, 'skola');
    await measure(use('typing', 'Písanie po hodinách a prebudení'), () => type('Som späť pri počítači a píšem ďalej.', 80));
    stop();
    await clear();
  },
};

/** What a device holds after weeks of use: every chat's whole history (main/03-offline.ts), so the search of old
 *  messages runs on the device. Written straight into the browser, as the paging takes hours at Weft's own pace. */
async function seed() {
  const rooms = [...world.rooms.values()].filter((r) => !r.id.startsWith('!edupage'));
  const olds = world.more.chats.map((c) => String(c.id));
  const cors = { 'Access-Control-Allow-Origin': '*' };
  const feed = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch(req) {
    const i = Number(new URL(req.url).searchParams.get('i')), old = i - rooms.length;
    if (old < 0) return Response.json([[rooms[i]!.id, rooms[i]!.timeline]], { headers: cors });
    return Response.json(olds.slice(old, old + 200).map((id) => [id, world.more.messages!(id)!.map((m) => ({ event_id: m.id, room_id: id, sender: m.me ? '@you:demo.localhost' : `@archive/${m.sender}`, origin_server_ts: m.ts, type: 'm.room.message', content: { msgtype: 'm.text', body: m.body }, archived: true }))]), { headers: cors });
  } });
  const at = [...rooms.keys(), ...Array.from({ length: Math.ceil(olds.length / 200) }, (_, k) => rooms.length + k * 200)];
  await page.setBypassServiceWorker(true);
  await page.goto(`${demo.url}/icon.svg`);
  await page.evaluate(async (base, at) => {
    const db = await new Promise<IDBDatabase>((ok, no) => { const r = indexedDB.open('weft-offline', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    const whole: Record<string, number> = {}, tips: Record<string, string> = {};
    const put = (fill: (st: IDBObjectStore) => void) => new Promise<void>((ok, no) => { const tx = db.transaction('kv', 'readwrite'); fill(tx.objectStore('kv')); tx.oncomplete = () => ok(); tx.onerror = () => no(tx.error); });
    for (const i of at) {
      const got = await (await fetch(`${base}?i=${i}`)).json() as [string, { event_id: string; origin_server_ts: number; type: string }[]][];
      await put((st) => { for (const [id, events] of got) { st.put(events, `hist:${id}`); whole[id] = events.at(-1)!.origin_server_ts; tips[id] = events.at(-1)!.event_id; } });
    }
    await put((st) => { st.put(whole, 'hist-whole'); st.put(tips, 'hist-tip'); st.put({ v: 3, imports: '0' }, 'hist-stamp'); });
    db.close();
  }, feed.url.href, at);
  await page.setBypassServiceWorker(false);
  feed.stop(true);
}

try {
  await open();
  const t0 = Date.now(), said = (what: string) => console.error(`${String(Math.round((Date.now() - t0) / 1000)).padStart(5)} s  ${what}`);
  if (wants('start')) { said('štart na novom zariadení'); await start(true); await page.close(); await open(); }
  if (!opt.bare && !opt.check) { said('kópie správ do zariadenia'); await seed(); }
  await page.goto(`${demo.url}/demo`);
  await page.waitForFunction(LISTED, { timeout: 120_000 });
  // the copy for the next start is written, the service worker has the app
  const kept = async () => {
    await page.waitForFunction(() => new Promise<boolean>((done) => {
      const r = indexedDB.open('weft-offline', 1);
      r.onsuccess = () => { const q = r.result.transaction('kv').objectStore('kv').getKey('snapshot'); q.onsuccess = () => { r.result.close(); done(q.result !== undefined); }; };
      r.onerror = () => done(false);
    }), { timeout: 60_000, polling: 1000 });
    await Bun.sleep(1500);
  };
  if (!opt.check) await kept();
  if (!opt.check && !opt.bare && wants('search')) {
    // the first Ctrl+K of all makes the index of old messages and keeps it on the device; it is read there from then on
    said('index starých správ');
    await key('Control+k');
    await page.waitForFunction(() => new Promise<boolean>((done) => {
      const r = indexedDB.open('weft-offline', 1);
      r.onsuccess = () => {
        const st = r.result.transaction('kv').objectStore('kv'), n = (kind: string) => st.count(IDBKeyRange.bound(`${kind}:`, `${kind}:\uffff`)), hist = n('hist'), words = n('words');
        words.onsuccess = () => { r.result.close(); done(words.result >= hist.result); };
      };
      r.onerror = () => done(false);
    }), { timeout: 30_000, polling: 500 }).catch(() => said('klient index neukladá'));
    await key('Escape');
  }
  // The check goes on to another round only while something is over its limit: what is slow in every round is Weft, not the machine.
  for (; round < rounds && (!round || !opt.check || (Date.now() - t0 < 60_000 && Object.keys(LIMITS).some((n) => overOf(n).length))); round++) {
    said(`kolo ${round + 1} z ${rounds}: štart`);
    if (wants('start') || (round === 0 && !opt.check)) { await page.close(); await open(); await start(false); }
    await slow(cpu);
    for (const [name, run] of Object.entries(groups)) if (wants(name)) { said(name); await profiled(name, run).catch((e) => { errors.push(`${name}: ${e}`); }); }
    if (opt.check) for (const n of Object.keys(LIMITS)) { const over = overOf(n); if (over.length) said(`  ${over.join('; ')} (nameraných ${runs.filter((r) => r.name === n && r.round === round).map((r) => `${r.shown ? `${r.shown.toFixed(0)}: ` : ''}${r.block.toFixed(0)}, vzorka ${quant(r.samples, 0.5).toFixed(1)}`).join(' | ')})`); }
  }
  // The check's start comes last: the uses before it were the time the device's copy takes to be written.
  if (opt.check) { said('štart'); await slow(1); await kept(); await page.close(); await open(); await start(false); }
  said('hotovo');
} finally {
  await browser.close();
  demo.server.stop(true);
  if (!opt.stage) rmSync(stage, { recursive: true, force: true });
}

// Other work on the machine makes every number worse: it stands beside them.
const load = `${loadavg()[0]!.toFixed(1)} na ${cpus().length} jadrách`;
const fmt = (x: number) => (Number.isFinite(x) ? String(Math.round(x)) : '');
const rows = [...uses.values()].map((u) => (opt.check && runs.some((r) => r.name === u.name) ? (({ block, shown, p95, max }) => ({ group: u.group, name: u.name, block, shown, shownMax: shown, keyP95: p95, keyMax: max, keys: max > 0 ? 1 : 0 }))(judged(u.name)) : { group: u.group, name: u.name, block: Math.max(...u.blocks), shown: quant(u.shown, 0.5), shownMax: u.shown.length ? Math.max(...u.shown) : NaN,
  keyP95: quant(u.keys, 0.95), keyMax: u.keys.length ? Math.max(...u.keys) : NaN, keys: u.keys.length }));
if (opt.check) { const all = runs.flatMap((r) => r.samples); console.log(`\nVzorová práca: ${[0.05, 0.2, 0.5, 0.8, 0.95].map((q) => quant(all, q).toFixed(1)).join(' ')} ms (v pokoji ${SAMPLE_MS})`); }
console.log(`\nProcesor ${cpu}× pomalší, ${opt.check ? round : rounds} kolá. Časy v ms;. Záťaž stroja ${load}.\n`);
console.log('| Použitie | najdlhšie blokovanie | výsledok viditeľný (stred / najhorší) | kláves → znak (p95 / najhorší) |\n|---|---|---|---|');
for (const r of rows) console.log(`| ${r.name} | ${fmt(r.block)} | ${r.shownMax >= 0 ? `${fmt(r.shown)} / ${fmt(r.shownMax)}` : ''} | ${r.keys ? `${fmt(r.keyP95)} / ${fmt(r.keyMax)}` : ''} |`);
const kB = (xs: number[]) => (xs.length ? Math.round(Math.max(...xs) / 1024) : NaN);
console.log(`\nStiahnuté pri štarte: ${fmt(kB(bytes.again!))} kB (na novom zariadení ${fmt(kB(bytes.first!))} kB)`);
if (errors.length) console.log(`\nChyby:\n${[...new Set(errors)].slice(0, 12).map((e) => `- ${e.slice(0, 300)}`).join('\n')}`);
if (opt.json) writeFileSync(opt.json, JSON.stringify({ cpu, rounds, load, rows, bytes }, null, 1));
if (opt.check) {
  const kb = kB(bytes.again!), over = [...Object.keys(LIMITS).flatMap(overOf), ...(kb > START_KB ? [`Štart stiahol ${kb} kB, najviac smie ${START_KB} kB`] : []),
    ...Object.keys(LIMITS).filter((name) => !runs.some((r) => r.name === name)).map((name) => `${name}: nezmerané`)];
  console.log(over.length ? `\nSEKÁ SA\n${over.join('\n')}` : '\nOK: nič neprekročilo limit');
  if (over.length) process.exit(1);
}
process.exit(errors.length ? 1 : 0);
