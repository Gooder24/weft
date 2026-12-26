import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import landing from '../server/landing/index.ts';
import { fail, until, type Weft } from './weft.ts';

// The page's own service (server/landing) with an empty waiting list; `/app` and `/prehlad/` stand for what Caddy serves there.
export default async function ({ page: weft }: Weft) {
  // a visitor's browser: a profile of its own, which never saw Weft
  const context = await weft.browser().createBrowserContext();
  const page = await context.newPage();
  await page.setViewport({ width: 1366, height: 768 });
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]); // no smooth scroll under a click
  const folder = mkdtempSync(join(tmpdir(), 'weft-verejna-'));
  const before = process.env.LANDING_DATA;
  process.env.LANDING_DATA = folder;
  const service = landing();
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: (req) => (['/app', '/prehlad/'].includes(new URL(req.url).pathname) ? new Response('<title>prihlásenie</title>', { headers: { 'Content-Type': 'text/html' } }) : service.fetch!(req)) });
  const base = `http://127.0.0.1:${server.port}`;
  const shot = (name: string) => page.screenshot({ path: `features/out/verejna-stranka-${name}.png` });
  try {
    await page.goto(`${base}/`, { waitUntil: 'networkidle0' });
    const text = await page.evaluate(() => document.body.innerText);
    for (const word of ['Stonebridge', 'Ropebridge', 'Windows', 'Mac', 'Android']) if (!text.includes(word)) fail(`na stránke chýba ${word}`);
    if (/prehľad sietí/i.test(text) || await page.$('a[href*=prehlad]')) fail('stránka prezrádza prehľad sietí, má byť len za tajnou niťou');
    if (!/zablokovať|block your account/.test(text)) fail('pri Ropebridge chýba, že sieť môže účet zablokovať');
    if (!await page.$('.devices a[href="/app"]')) fail('človek s pozvánkou nemá ako otvoriť Weft');
    if (!await page.$('.devices a[href$="/Weft-Setup.exe"]') || !await page.$('.devices a[href$="/Weft.dmg"]')) fail('appka pre Windows alebo Mac sa nedá stiahnuť');
    if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) fail('stránka sa posúva do strany');
    await shot('01-hore');

    await page.click('[data-want=android]');
    await until(page, () => !!document.querySelector<HTMLInputElement>('input[value=android]')?.checked && document.activeElement?.id === 'email', '„Daj mi vedieť“ pri Androide ho nezaškrtlo alebo nepripravilo e-mail');
    await page.keyboard.type('jana');
    await page.keyboard.press('Enter');
    await until(page, () => document.getElementById('say')!.classList.contains('bad'), 'zlý e-mail stránka zobrala');
    await page.keyboard.type('@example.org');
    await page.keyboard.press('Enter');
    await until(page, () => document.getElementById('say')!.innerText.includes('jana@example.org'), 'po zápise nie je vidno, kam napíšeme');
    await shot('02-zapis');
    await page.click('#say button');
    await until(page, () => !document.querySelector('#say button'), 'zápis sa nedá zrušiť');

    // On a Mac the button on top offers the Mac app.
    const windows = await page.evaluate(() => navigator.userAgent);
    await page.setUserAgent({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15' });
    await page.goto(`${base}/`, { waitUntil: 'networkidle0' });
    await until(page, () => document.querySelector<HTMLAnchorElement>('.does a[data-mac]')!.href.endsWith('/Weft.dmg'), 'na Macu horné tlačidlo nesťahuje appku pre Mac');
    await shot('04-mac');
    await page.evaluate(() => document.querySelector('.devices')!.scrollIntoView({ block: 'center' }));
    await shot('05-zariadenia');
    await page.setUserAgent({ userAgent: windows });

    // The loose thread looks like the others, also under the mouse: nothing of its own is drawn until it is pulled.
    await page.hover('.thread');
    const own = await page.evaluate(() => { const t = document.querySelector('.thread')!; return [getComputedStyle(t), getComputedStyle(t, '::before')].map((s) => `${s.backgroundColor} ${s.borderTopWidth}`); });
    if (own.some((s) => s !== 'rgba(0, 0, 0, 0) 0px')) fail(`voľná niť vyčnieva medzi ostatnými: ${own.join(', ')}`);
    await shot('03-nit');
    await page.click('.thread');
    await until(page, () => location.pathname === '/prehlad/', 'voľná niť neotvorila prehľad sietí');
    // Whoever has Weft here never stays on the page.
    await page.evaluate(() => localStorage.setItem('ep_token', 'x'));
    await page.goto(`${base}/`).catch(() => null);
    await until(page, () => location.pathname === '/app', 'prihlásený človek ostal na verejnej stránke');
  } finally {
    await context.close();
    server.stop(true);
    if (before === undefined) delete process.env.LANDING_DATA; else process.env.LANDING_DATA = before;
    rmSync(folder, { recursive: true, force: true });
  }
}
