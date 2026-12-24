#!/usr/bin/env bun
// The features Karchi uses in Weft, each checked the way he would see it (skill verify-weft, features/README.md).
//
//   bun features/run.ts                  every feature
//   bun features/run.ts ctrl-k chat      only these ids
//   bun features/run.ts --zmenene A..B   the features whose Oblasť the commits A..B touch (the pre-push hook)
//   bun features/run.ts --naozaj [ids]   the features marked `Naozaj: áno` against the real Weft on asus, as Karchi
//   bun features/run.ts --dielo 0/2      the first of two parts (every second feature in order); features.yml runs one per job
//
// --naozaj runs this checkout's client (built here, its files answered by Chromium) on the real data of Weft on asus.
// It signs in to Karchi's account as its own device „Weft: overenie“ (a one-time token from asus's minter,
// WEFT_NAOZAJ_MINT), lets only GET requests to that Weft through (any other is answered {} by Chromium: nothing is
// sent, read or changed) and logs the device out at the end. The address is WEFT_NAOZAJ or the asus of ~/.ssh/config,
// port 8443.
//
// It builds the client from app/src, serves it with the pretend server of tests/fixtures (made-up chats, one of them
// 200 messages long; not one request leaves 127.0.0.1) and drives Chromium. On Karchi's machines run it inside
// tools/browser-slot. Several features run at once, each with a server and a browser window of its own: half the
// machine's cores, at most 4 (WEFT_FEATURES_NARAZ=1 one by one, as --naozaj always does); what fails there is checked
// once more alone. Screenshots go to features/out/<id>.png (ignored by git).
// Exit 1 when a feature marked `Stav: funguje` fails. A feature marked `Stav: chýba` is reported, never fails the run,
// and says so when it starts to work.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import puppeteer from 'puppeteer-core';
import { buildApp, serve } from '../tests/fixtures/homeserver.ts';
import { weft, type Weft } from './weft.ts';

const DIR = import.meta.dir;
const ROOT = join(DIR, '..');
const OUT = join(DIR, 'out');
const NOT_FEATURES = new Set(['README.md', 'KANDIDATI.md']);
const CHROME = process.env.CHROME_PATH || ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'].find((p) => existsSync(p));

type Feature = { id: string; nazov: string; stav: 'funguje' | 'chýba'; oblast: string[]; kontrola: string; naozaj: boolean; sama: boolean };

/** Every features/<id>.md: its first `# ` line, and the lines `Stav:`, `Oblasť:`, `Kontrola:` and `Sama:` (`áno`: it measures
 *  time, so it runs before the others, alone). */
function features(): Feature[] {
  return readdirSync(DIR).filter((f) => f.endsWith('.md') && !NOT_FEATURES.has(f)).sort().map((f) => {
    const text = readFileSync(join(DIR, f), 'utf8');
    const line = (name: string) => new RegExp(`^${name}:\\s*(.+)$`, 'm').exec(text)?.[1]?.trim() ?? '';
    const id = f.slice(0, -3);
    const stav = line('Stav');
    if (stav !== 'funguje' && stav !== 'chýba') throw new Error(`features/${f}: Stav je „${stav}“, má byť funguje alebo chýba`);
    return { id, stav, nazov: /^# (.+)$/m.exec(text)?.[1] ?? id, oblast: line('Oblasť').split(',').map((s) => s.trim()).filter(Boolean),
      kontrola: line('Kontrola') || `${id}.check.ts`, naozaj: line('Naozaj') === 'áno', sama: line('Sama') === 'áno' };
  });
}

/** Files the commits of `range` change, relative to the repo. */
function changed(range: string) {
  const r = Bun.spawnSync(['git', 'diff', '--name-only', range], { cwd: ROOT });
  if (r.exitCode !== 0) throw new Error(`git diff ${range}: ${r.stderr.toString().trim()}`);
  return r.stdout.toString().split('\n').filter(Boolean);
}

const naozaj = process.argv.includes('--naozaj');
const raw = process.argv.slice(2).filter((a) => a !== '--naozaj');
const dielIdx = raw.indexOf('--dielo');
const spec = dielIdx >= 0 ? (raw[dielIdx + 1] ?? '').split('/').map(Number) : [0, 1];
const part = spec[0] ?? NaN;
const parts = spec[1] ?? NaN;
if (dielIdx >= 0 && !(Number.isInteger(part) && Number.isInteger(parts) && parts > 0 && part >= 0 && part < parts)) {
  console.error('features: --dielo má byť i/N, napríklad 0/2'); process.exit(2);
}
const args = dielIdx >= 0 ? raw.filter((_, k) => k !== dielIdx && k !== dielIdx + 1) : raw;
const at = args.indexOf('--zmenene');
let list = features().filter((_, k) => k % parts === part);
if (naozaj) list = list.filter((f) => f.naozaj);
if (at >= 0) {
  const files = changed(args[at + 1] ?? 'HEAD~1..HEAD');
  // a change to a feature's own files, to the steps it shares or to this runner checks that feature too
  const shares = (f: Feature) => files.some((file) => file.startsWith('features/') && readFileSync(join(DIR, f.kontrola), 'utf8').includes(`'./${file.slice(9)}'`));
  list = list.filter((f) => files.some((file) => file.startsWith(`features/${f.id}.`) || file === 'features/run.ts' || file === 'features/weft.ts' ||
    f.oblast.some((glob) => new Bun.Glob(glob).match(file))) || shares(f));
  if (!list.length) { console.log('features: táto zmena sa nedotýka žiadnej funkcie zo zoznamu'); process.exit(0); }
  // The machine's one browser slot is taken only now: a change that touches no feature never waits for it.
  if (!process.env.BROWSER_SLOT) {
    process.exit(Bun.spawnSync([join(ROOT, 'tools/browser-slot'), process.execPath, ...process.argv.slice(1)], { cwd: ROOT, stdio: ['inherit', 'inherit', 'inherit'] }).exitCode ?? 1);
  }
} else if (args.length) {
  const want = new Set(args);
  list = list.filter((f) => want.has(f.id));
  for (const id of want) if (!list.some((f) => f.id === id)) { console.error(`features: neznáma funkcia ${id}`); process.exit(2); }
}
if (!CHROME) { console.error('features: chýba Chromium (/usr/bin/chromium alebo CHROME_PATH)'); process.exit(2); }

mkdirSync(OUT, { recursive: true });
const stage = mkdtempSync(join(tmpdir(), 'weft-features-'));
let real = '';
let login: Login | null = null;
buildApp(ROOT, stage);
if (naozaj) {
  real = realBase();
  login = await realLogin(real);
}
const atOnce = naozaj ? 1 : Math.max(1, Math.floor(Number(process.env.WEFT_FEATURES_NARAZ) || Math.min(4, availableParallelism() / 2)));
// Each feature gets a pretend server of its own, as made: what one check read, archived or sent never changes the next
// one's chats (a check after others that read its chat failed on 2026-12-17).
const browser = await puppeteer.launch({
  executablePath: CHROME, headless: true, defaultViewport: { width: 1366, height: 768 }, acceptInsecureCerts: naozaj,
  args: ['--no-sandbox', '--password-store=basic', '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4',
    // asus's Caddy has its own CA; without asus no name outside resolves, so a tab a feature opens (a profile on
    // instagram.com) keeps the address it was given: from GitHub's machines Instagram sends it on to its login page.
    ...(naozaj ? ['--ignore-certificate-errors'] : ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1 , EXCLUDE localhost'])],
});
let broken = 0;
const queue = list.filter((f) => !f.sama);
const again: Feature[] = []; // failed beside others: on a busy machine a check can miss its few seconds
try {
  for (const f of list) if (f.sama) await checkOne(f, list.length > 1);
  await Promise.all(Array.from({ length: Math.min(atOnce, list.length) }, async () => {
    for (let f = queue.shift(); f; f = queue.shift()) await checkOne(f, atOnce > 1 && list.length > 1);
  }));
  for (const f of again) await checkOne(f, false);
} finally {
  await browser.close();
  rmSync(stage, { recursive: true, force: true });
  if (login) await realLogout(real, login);
}
if (naozaj && !list.length) console.log('features: žiadna funkcia nemá Naozaj: áno');
console.log(broken ? `features: ${broken} z ${list.length} nefunguje` : `features: ${list.length} skontrolovaných, žiadna fungujúca sa nepokazila`);
process.exit(broken ? 1 : 0);

async function checkOne(f: Feature, more: boolean) {
  const demo = naozaj ? null : serve({ app: stage, extra: 1, perChat: 200 });
  const base = demo?.url ?? real;
  try {
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    const cut = { api: false };
    const outside: string[] = [];
    const blocked = new Set<string>();
    // The real Weft's service worker would fetch the client from asus past Chromium's answers (the live one, not
    // this checkout's); asus unreachable is still only the API cut below.
    if (naozaj) await page.setBypassServiceWorker(true);
    await page.setRequestInterception(true);
    page.on('request', (r) => {
      const u = r.url();
      if (/^(data|blob):/.test(u)) return void r.continue();
      if (!u.startsWith(`${base}/`)) { outside.push(u); return void r.abort(); }
      // Karchi's account: nothing is sent, marked read or changed. Weft hears „done“ (an aborted write is the
      // network gone to it, and it would go offline), but the request never leaves Chromium.
      if (naozaj && r.method() !== 'GET') {
        blocked.add(`${r.method()} …/${new URL(u).pathname.split('/').pop()}`);
        return void r.respond({ status: 200, contentType: 'application/json', body: '{}' });
      }
      const path = new URL(u).pathname;
      if (cut.api && path.startsWith('/_')) return void r.abort('internetdisconnected');
      if (naozaj && !path.startsWith('/_')) { // the client of this checkout; a file it does not have (gifs.json) from asus
        const f = Bun.file(join(stage, path === '/' ? 'index.html' : decodeURIComponent(path)));
        if (!path.includes('..')) return void f.arrayBuffer().then((b) => r.respond({ status: 200, contentType: f.type, body: Buffer.from(b) }), () => r.continue());
      }
      void r.continue();
    });
    const started = Date.now();
    let error = '';
    try {
      if (login) {
        await page.goto(`${base}/`);
        await page.evaluate((l) => { // signed in as /demo does it, the inbox listing every chat (not only unread ones)
          localStorage.setItem('ep_token', l.token); localStorage.setItem('ep_user', l.user); localStorage.setItem('ep_show_all', '1');
        }, login);
        await page.reload();
      } else await page.goto(`${base}/demo`);
      await page.waitForSelector('.side .item', { timeout: naozaj ? 120000 : 20000 });
      await Bun.sleep(1000);
      const check = (await import(join(DIR, f.kontrola))).default as (w: Weft) => Promise<void>;
      const limit = naozaj ? 600 : f.sama ? 180 : 90;
      await Promise.race([check(weft(page, base, cut, naozaj)), Bun.sleep(limit * 1000).then(() => { throw new Error(`kontrola nedobehla do ${limit} s`); })]);
      if (outside.length) error = `požiadavka mimo ${naozaj ? 'Weftu na asuse' : '127.0.0.1'}: ${outside[0]}`;
    } catch (e) {
      error = (e instanceof Error ? e.message.split('\n')[0] : String(e)) || 'chyba bez textu'; // an empty one would read as ok
    }
    await page.screenshot({ path: join(OUT, `${f.id}.png`) as `${string}.png` }).catch(() => {});
    await ctx.close();
    if (blocked.size) console.log(`        zastavené (nič neodišlo): ${[...blocked].join(', ')}`);
    const s = ((Date.now() - started) / 1000).toFixed(1);
    if (error && f.stav === 'funguje' && more) { again.push(f); console.log(`znova   ${f.id} – ${error} (na konci ešte raz sama)`); }
    else if (!error && f.stav === 'funguje') console.log(`ok      ${f.id} – ${f.nazov} (${s} s)`);
    else if (!error) console.log(`FUNGUJE ${f.id} – už funguje: zmeň v features/${f.id}.md Stav na funguje (${s} s)`);
    else if (f.stav === 'chýba') console.log(`chýba   ${f.id} – ${f.nazov}: ${error}`);
    else { broken++; console.log(`FAIL    ${f.id} – ${f.nazov}: ${error} (features/out/${f.id}.png)`); }
  } finally {
    demo?.server.stop(true);
  }
}

type Login = { token: string; user: string };

/** The real Weft: WEFT_NAOZAJ, or port 8443 of the asus that ~/.ssh/config names (the address stays out of git). */
function realBase() {
  if (process.env.WEFT_NAOZAJ) return process.env.WEFT_NAOZAJ.replace(/\/$/, '');
  const host = /^hostname (.+)$/m.exec(Bun.spawnSync(['ssh', '-G', 'asus']).stdout.toString())?.[1];
  if (!host) { console.error('features: --naozaj nevie adresu Weftu, nastav WEFT_NAOZAJ=https://…:8443'); process.exit(2); }
  return `https://${host}:8443`;
}

async function realCall(base: string, path: string, body: unknown, token?: string) {
  const res = await fetch(`${base}/_matrix/client/v3${path}`, {
    method: 'POST', body: JSON.stringify(body), tls: { rejectUnauthorized: false },
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  return { ok: res.ok, data: await res.json().catch(() => ({})) as { access_token?: string; user_id?: string; error?: string } };
}

/** Karchi's account as a device of its own: a one-time login token from asus (never printed, never stored). */
async function realLogin(base: string): Promise<Login> {
  const mint = Bun.spawnSync(['sh', '-c', process.env.WEFT_NAOZAJ_MINT || "ssh -o BatchMode=yes asus 'bun ~/matrix-spike/api/server/homeserver/mint-login-token.ts'"]);
  const once = mint.stdout.toString().trim();
  if (mint.exitCode !== 0 || !once) { console.error('features: --naozaj nedostal prihlasovací token z asusu'); process.exit(2); }
  const r = await realCall(base, '/login', { type: 'm.login.token', token: once, initial_device_display_name: 'Weft: overenie' });
  if (!r.ok || !r.data.access_token || !r.data.user_id) { console.error(`features: prihlásenie do Weftu zlyhalo: ${r.data.error ?? ''}`); process.exit(2); }
  return { token: r.data.access_token, user: r.data.user_id };
}

async function realLogout(base: string, l: Login) {
  const r = await realCall(base, '/logout', {}, l.token).catch(() => ({ ok: false }));
  if (!r.ok) console.error('features: zariadenie „Weft: overenie“ sa neodhlásilo, odhlás ho v Nastaveniach Weftu');
}
