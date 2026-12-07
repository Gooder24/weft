#!/usr/bin/env bun
// The features Karchi uses in Weft, each checked the way he would see it (skill verify-weft, features/README.md).
//
//   bun features/run.ts                  every feature
//   bun features/run.ts ctrl-k chat      only these ids
//   bun features/run.ts --zmenene A..B   the features whose Oblasť the commits A..B touch (the pre-push hook)
//
// It builds the client from app/src, serves it with the pretend server of tests/fixtures (made-up chats, one of them
// 200 messages long; not one request leaves 127.0.0.1) and drives Chromium. On Karchi's machines run it inside
// tools/browser-slot. Screenshots go to features/out/<id>.png (ignored by git).
// Exit 1 when a feature marked `Stav: funguje` fails. A feature marked `Stav: chýba` is reported, never fails the run,
// and says so when it starts to work.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import puppeteer from 'puppeteer-core';
import { buildApp, serve } from '../tests/fixtures/homeserver.ts';
import { weft, type Weft } from './weft.ts';

const DIR = import.meta.dir;
const ROOT = join(DIR, '..');
const OUT = join(DIR, 'out');
const NOT_FEATURES = new Set(['README.md', 'KANDIDATI.md']);
const CHROME = process.env.CHROME_PATH || ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'].find((p) => existsSync(p));

type Feature = { id: string; nazov: string; stav: 'funguje' | 'chýba'; oblast: string[]; kontrola: string };

/** Every features/<id>.md: its first `# ` line, and the lines `Stav:`, `Oblasť:` and `Kontrola:`. */
function features(): Feature[] {
  return readdirSync(DIR).filter((f) => f.endsWith('.md') && !NOT_FEATURES.has(f)).sort().map((f) => {
    const text = readFileSync(join(DIR, f), 'utf8');
    const line = (name: string) => new RegExp(`^${name}:\\s*(.+)$`, 'm').exec(text)?.[1]?.trim() ?? '';
    const id = f.slice(0, -3);
    const stav = line('Stav');
    if (stav !== 'funguje' && stav !== 'chýba') throw new Error(`features/${f}: Stav je „${stav}“, má byť funguje alebo chýba`);
    return { id, stav, nazov: /^# (.+)$/m.exec(text)?.[1] ?? id, oblast: line('Oblasť').split(',').map((s) => s.trim()).filter(Boolean),
      kontrola: line('Kontrola') || `${id}.check.ts` };
  });
}

/** Files the commits of `range` change, relative to the repo. */
function changed(range: string) {
  const r = Bun.spawnSync(['git', 'diff', '--name-only', range], { cwd: ROOT });
  if (r.exitCode !== 0) throw new Error(`git diff ${range}: ${r.stderr.toString().trim()}`);
  return r.stdout.toString().split('\n').filter(Boolean);
}

const args = process.argv.slice(2);
const at = args.indexOf('--zmenene');
let list = features();
if (at >= 0) {
  const files = changed(args[at + 1] ?? 'HEAD~1..HEAD');
  // a change to a feature's own files or to this runner checks that feature too
  list = list.filter((f) => files.some((file) => file.startsWith(`features/${f.id}.`) || file === 'features/run.ts' || file === 'features/weft.ts' ||
    f.oblast.some((glob) => new Bun.Glob(glob).match(file))));
  if (!list.length) { console.log('features: táto zmena sa nedotýka žiadnej funkcie zo zoznamu'); process.exit(0); }
} else if (args.length) {
  const want = new Set(args);
  list = list.filter((f) => want.has(f.id));
  for (const id of want) if (!list.some((f) => f.id === id)) { console.error(`features: neznáma funkcia ${id}`); process.exit(2); }
}
if (!CHROME) { console.error('features: chýba Chromium (/usr/bin/chromium alebo CHROME_PATH)'); process.exit(2); }

mkdirSync(OUT, { recursive: true });
const stage = mkdtempSync(join(tmpdir(), 'weft-features-'));
buildApp(ROOT, stage);
const demo = serve({ app: stage, extra: 1, perChat: 200 });
const browser = await puppeteer.launch({
  executablePath: CHROME, headless: true, defaultViewport: { width: 1366, height: 768 },
  args: ['--no-sandbox', '--password-store=basic', '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4'],
});
let broken = 0;
try {
  for (const f of list) {
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    const cut = { api: false };
    const outside: string[] = [];
    await page.setRequestInterception(true);
    page.on('request', (r) => {
      const u = r.url();
      if (/^(data|blob):/.test(u)) return void r.continue();
      if (!u.startsWith(`${demo.url}/`)) { outside.push(u); return void r.abort(); }
      if (cut.api && new URL(u).pathname.startsWith('/_')) return void r.abort('internetdisconnected');
      void r.continue();
    });
    const started = Date.now();
    let error = '';
    try {
      await page.goto(`${demo.url}/demo`);
      await page.waitForSelector('.side .item', { timeout: 20000 });
      await Bun.sleep(1000);
      const check = (await import(join(DIR, f.kontrola))).default as (w: Weft) => Promise<void>;
      await Promise.race([check(weft(page, demo.url, cut)), Bun.sleep(90_000).then(() => { throw new Error('kontrola nedobehla do 90 s'); })]);
      if (outside.length) error = `požiadavka mimo 127.0.0.1: ${outside[0]}`;
    } catch (e) {
      error = e instanceof Error ? e.message.split('\n')[0] ?? '' : String(e);
    }
    await page.screenshot({ path: join(OUT, `${f.id}.png`) as `${string}.png` }).catch(() => {});
    await ctx.close();
    const s = ((Date.now() - started) / 1000).toFixed(1);
    if (!error && f.stav === 'funguje') console.log(`ok      ${f.id} – ${f.nazov} (${s} s)`);
    else if (!error) console.log(`FUNGUJE ${f.id} – už funguje: zmeň v features/${f.id}.md Stav na funguje (${s} s)`);
    else if (f.stav === 'chýba') console.log(`chýba   ${f.id} – ${f.nazov}: ${error}`);
    else { broken++; console.log(`FAIL    ${f.id} – ${f.nazov}: ${error} (features/out/${f.id}.png)`); }
  }
} finally {
  await browser.close();
  demo.server.stop(true);
  rmSync(stage, { recursive: true, force: true });
}
console.log(broken ? `features: ${broken} z ${list.length} nefunguje` : `features: ${list.length} skontrolovaných, žiadna fungujúca sa nepokazila`);
process.exit(broken ? 1 : 0);
