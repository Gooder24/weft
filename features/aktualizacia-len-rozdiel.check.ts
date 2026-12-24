import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { repin } from '../app/src/release-patch.ts';
import { serve } from '../tests/fixtures/homeserver.ts';
import { fail, until, type Weft } from './weft.ts';

const ROOT = resolve(import.meta.dir, '..');
const run = (...cmd: string[]) => { const r = Bun.spawnSync(['bun', ...cmd], { cwd: ROOT }); if (r.exitCode) throw new Error(r.stderr.toString()); return r.stdout.toString().trim(); };
const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : [p]; });

export default async function (weft: Weft) {
  const context = await weft.page.browser().createBrowserContext(); // a device of its own, with a server that has releases
  const page = await context.newPage();
  const dir = mkdtempSync(join(tmpdir(), 'weft-releases-')), app = join(dir, 'app');
  const first = run('tools/build-app.ts', app, '--commit', 'x');
  /** The next release goes out: the same client with one text changed, and the differences to it. */
  const publish = (from: string, id: string, title: string) => {
    const to = join(app, 'releases', id);
    cpSync(join(app, 'releases', from), to, { recursive: true });
    for (const p of [...walk(to), ...['index.html', 'sw.js', 'release.json'].map((n) => join(app, n))]) writeFileSync(p, repin(new Uint8Array(readFileSync(p)), from, id));
    const js = join(to, 'app.js');
    writeFileSync(js, `${readFileSync(js, 'utf8')}\nwindow.verzia=${JSON.stringify(title)};`);
    run('tools/release-patch.ts', join(app, 'releases'), id);
  };
  const demo = serve({ app, answer: false, gzip: true });
  const got = () => { const n = [...demo.sent].filter(([p]) => p === '/' || p === '/sw.js' || p.startsWith('/releases/')).reduce((a, [, b]) => a + b, 0); demo.sent.clear(); return Math.round(n / 1024); };
  const runs = (title: string, what: string) => page.waitForFunction((t) => (window as unknown as { verzia?: string }).verzia === t && !!document.querySelector('.side .item'), { timeout: 20000 }, title).catch(() => fail(what));
  /** The device has the release whole, and how many it has. */
  const kept = async (id: string) => {
    await page.waitForFunction(async (n) => !!(await caches.match('/', { cacheName: n })), { timeout: 20000 }, `weft-shell-${id}`).catch(() => fail(`v zariadení nie je celá verzia ${id}`));
    return page.evaluate(async () => (await caches.keys()).filter((k) => k.startsWith('weft-shell-')).length);
  };
  try {
    await page.goto(`${demo.url}/demo`);
    await until(page, () => !!document.querySelector('.side .item'), 'Weft sa neotvoril', 20000);
    await kept(first);
    const whole = got();

    // Open while the new one comes out: a click on the button.
    const b = 'b'.repeat(20), c = 'c'.repeat(20), d = 'd'.repeat(20), e = 'e'.repeat(20);
    publish(first, b, 'druhá');
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await until(page, () => !!document.querySelector('.update-app'), 'pri novej verzii nie je tlačidlo „Aktualizovať Weft“');
    await page.click('.update-app');
    await runs('druhá', 'po kliknutí nebeží nová verzia');
    await kept(b);
    let kb = got();
    if (kb > 60) fail(`aktualizácia stiahla ${kb} kB, najviac smie 60 (celá verzia má ${whole} kB)`);

    // Opened after it came out.
    publish(b, c, 'tretia');
    await page.goto(demo.url);
    await runs('tretia', 'po vydaní sa neotvorila nová verzia');
    await kept(c);
    kb = got();
    if (kb > 60) fail(`prvé otvorenie po vydaní stiahlo ${kb} kB, najviac smie 60 (celá verzia má ${whole} kB)`);

    // A difference that does not fit: all of it comes.
    publish(c, d, 'štvrtá');
    for (const p of walk(join(app, 'releases', 'patches', d))) writeFileSync(p, readFileSync(p).subarray(0, 500));
    await page.goto(demo.url);
    await runs('štvrtá', 's poškodeným rozdielom sa Weft neotvoril');
    await kept(d);
    if (got() < whole / 2) fail('s poškodeným rozdielom sa verzia nestiahla celá');
    publish(d, e, 'piata');
    await page.goto(demo.url);
    await runs('piata', 'po poškodenom rozdiele sa ďalšia verzia neotvorila');
    await kept(e);
    for (let i = 0; (await kept(e)) > 3; i++) { if (i > 40) fail(`v zariadení ostalo ${await kept(e)} verzií, majú byť najviac 3`); await Bun.sleep(100); }

    // Taken back (deploy-app --back): the one before runs again, and it is also what opens without the server.
    for (const n of ['index.html', 'sw.js', 'release.json']) writeFileSync(join(app, n), repin(new Uint8Array(readFileSync(join(app, n))), e, d));
    await page.goto(demo.url);
    await runs('štvrtá', 'po stiahnutí poslednej verzie nebeží tá pred ňou');
    await Bun.sleep(1500); // its worker takes over

    // Without the server, once the device has its copy of the inbox (within 15 s of a start).
    const copied = () => new Promise<boolean>((ok) => {
      const r = indexedDB.open('weft-offline', 1);
      r.onsuccess = () => { const g = r.result.transaction('kv').objectStore('kv').get('snap-head'); g.onsuccess = () => { r.result.close(); ok(!!g.result); }; };
    });
    for (let i = 0; !(await page.evaluate(copied)); i++) { if (i > 120) fail('Weft si do 30 s neuložil kópiu inboxu'); await Bun.sleep(250); }
    demo.server.stop(true);
    await page.goto(demo.url).catch(() => {});
    await runs('štvrtá', 'bez servera sa neotvorila verzia, ktorá platí');
  } finally {
    demo.server.stop(true);
    await context.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
