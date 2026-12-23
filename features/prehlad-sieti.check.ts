import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Katalog } from '../tools/prehlad/typy.ts';
import { clickText, fail, until, type Weft } from './weft.ts';

const TU = join(import.meta.dir, '..', 'tools', 'prehlad');

// The page as tools/prehlad/build.ts makes it, with the real catalog and the made-up live state (ukazka/stav.json).
export default async function ({ page: weft }: Weft) {
  const folder = mkdtempSync(join(tmpdir(), 'weft-prehlad-'));
  const built = Bun.spawnSync(['bun', join(TU, 'build.ts'), '--out', folder]);
  if (built.exitCode !== 0) fail(`stránka prehľadu sa nezostavila: ${built.stderr.toString().trim()}`);
  const stav = await Bun.file(join(TU, 'ukazka', 'stav.json')).json();
  await Bun.write(join(folder, 'stav.json'), JSON.stringify({ ...stav, cas: Date.now() })); // as if just collected
  const k = (await Bun.file(join(folder, 'siete.json')).json()) as Katalog;
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: async (req) => {
    const path = decodeURIComponent(new URL(req.url).pathname);
    const file = Bun.file(join(folder, path === '/' ? 'index.html' : path));
    return await file.exists() ? new Response(file) : new Response('', { status: 404 });
  } });
  const context = await weft.browser().createBrowserContext();
  const page = await context.newPage();
  await page.setViewport({ width: 1600, height: 900 });
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  const shot = (name: string) => page.screenshot({ path: `features/out/prehlad-sieti-${name}.png` });
  const text = (sel: string) => page.$eval(sel, (e) => (e as HTMLElement).innerText.replace(/\s+/g, ' '));
  try {
    await page.goto(`http://127.0.0.1:${server.port}/`, { waitUntil: 'networkidle0' });
    await until(page, () => document.querySelectorAll('#metody article.metoda').length > 5, 'časť Metódy je prázdna');

    // The three numbers add up to every network, and each method leads to the networks that come that way.
    const pocty = [...(await text('#metody .nadpis p')).matchAll(/\d+/g)].map(Number);
    if (pocty[0] !== k.siete.length || pocty[0] !== pocty.slice(1).reduce((a, b) => a + b, 0)) fail(`počty nad Metódami nesedia: ${pocty.join(', ')}, sietí je ${k.siete.length}`);
    const prva = k.metody![0]!;
    const jej = k.siete.filter((s) => s.metoda?.prijem.m === prva.id);
    const caka = jej.filter((s) => !['vo-wefte', 'vo-feede', 'nie'].includes(s.stav));
    await page.$eval(`#metoda-${prva.id}`, (e) => e.scrollIntoView({ block: 'start' }));
    await clickText(page, `#metoda-${prva.id} button`, `Čo treba prejsť (${caka.length})`);
    await until(page, () => document.querySelectorAll('.prejst-zoznam li').length > 0, '„Čo treba prejsť“ neukázalo siete');
    const riadky = await page.$$eval('.prejst-zoznam li', (els) => els.map((e) => [e.querySelector('button')?.textContent?.trim() ?? '', e.querySelector('.ticho')?.textContent?.trim() ?? '']));
    if (riadky.length !== caka.length || riadky.some(([meno, krok]) => !meno || !krok)) fail(`v zozname je ${riadky.length} sietí z ${caka.length}, alebo pri niektorej chýba, čo treba spraviť`);
    await shot('01-metody');

    // From the list to the network: how its messages come and go, and whether anybody saw it on the network's page.
    await page.click('.prejst-zoznam li button');
    await until(page, () => /Ako idú správy cez Matrix/i.test(document.querySelector<HTMLElement>('.detail')?.innerText ?? ''), 'klik na sieť neotvoril, ako idú jej správy cez Matrix');
    const detail = await text('.detail');
    for (const slovo of [/Príjem/i, /Odosielanie/i, /Čo treba spraviť/i, /Overené|Odhad/i]) if (!slovo.test(detail)) fail(`v detaile siete chýba ${slovo.source}`);
    await shot('02-detail');

    // Every row says both ways; the filter leaves only the networks of one method.
    const bez = await page.$$eval('#siete tr.s', (els) => els.filter((e) => e.querySelectorAll('td.metoda-b').length !== 2 || [...e.querySelectorAll('td.metoda-b')].some((c) => !c.textContent || c.textContent === '?' || getComputedStyle(c).display !== 'table-cell')).map((e) => (e as HTMLElement).dataset.s));
    if (bez.length) fail(`bez metódy v tabuľke alebo rozhádzaný riadok: ${bez.join(', ')}`);
    await page.select('#siete select[aria-label=Príjem]', 'zariadenie');
    const zariadeni = k.siete.filter((s) => s.metoda?.prijem.m === 'zariadenie').length;
    if (!(await text('#siete .nadpis p')).includes(`Ukazujem ${zariadeni} z ${k.siete.length}`)) fail(`filter Príjem ukázal niečo iné ako ${zariadeni} sietí s prepojeným zariadením`);
    await shot('03-filter');
    await clickText(page, '#siete button', 'Zrušiť filtre');

    // The x270's own width and a tablet's: the head with all its parts fits.
    for (const width of [1366, 1200, 800]) {
      await page.setViewport({ width, height: 768 });
      if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) fail(`pri šírke ${width} sa prehľad posúva do strany`);
      const broken = await page.evaluate(() => {
        const name = [...document.querySelector('.detail .titul')?.childNodes ?? []].find((n) => n.nodeType === Node.TEXT_NODE);
        return [...(name?.textContent ?? '').matchAll(/\S+/g)].filter((w) => {
          const r = document.createRange(); r.setStart(name!, w.index); r.setEnd(name!, w.index + w[0].length);
          return new Set([...r.getClientRects()].map((b) => Math.round(b.top))).size > 1;
        }).map((w) => w[0]);
      });
      if (broken.length) fail(`pri šírke ${width} sa v detaile láme názov siete: ${broken.join(', ')}`);
    }

    await page.setViewport({ width: 390, height: 844 });
    await page.goto(`http://127.0.0.1:${server.port}/`, { waitUntil: 'networkidle0' });
    await until(page, () => document.querySelectorAll('#metody article.metoda').length > 5, 'na mobile je časť Metódy prázdna');
    if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) fail('na mobile sa prehľad posúva do strany');
    await page.$eval('#metody', (e) => e.scrollIntoView({ block: 'start' }));
    await shot('04-mobil');
  } finally {
    await context.close();
    server.stop(true);
    rmSync(folder, { recursive: true, force: true });
  }
}
