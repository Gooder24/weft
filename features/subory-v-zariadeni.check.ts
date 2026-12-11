import type { Page } from 'puppeteer-core';
import { fail, type Weft } from './weft.ts';

/** What the pretend server was asked for files and thumbnails (profile pictures aside); `reset` empties its list. */
async function asked(base: string, reset = false) {
  const res = await fetch(`${base}/_demo/media${reset ? '?reset=1' : ''}`);
  return ((await res.json()) as { asked: string[] }).asked.filter((p) => !/[?&]width=64\b/.test(p));
}
/** `[data-files]` of Settings → Správy: 'off', or 'done/all' chats. */
const filesLine = (page: Page) => page.$eval('[data-files]', (e) => e.getAttribute('data-files') ?? '').catch(() => '');
/** Clicks the switch, found and clicked in one step in the page: Settings is built again on every draw, and a click
 *  on a switch found a moment earlier would land on one that is gone. */
const toggle = (page: Page) => page.evaluate(() => document.querySelector<HTMLInputElement>('label:has([data-files]) input')!.click());
/** Waits until the open chat shows a picture that is drawn (the photo and the video's picture). */
const pictures = (page: Page, n: number, what: string) => page.waitForFunction((want) => [...document.querySelectorAll<HTMLImageElement>('[data-scroll=chat] .mimg img')]
  .filter((i) => i.complete && i.naturalWidth > 0).length >= want, { timeout: 10_000 }, n).catch(() => fail(what));

/** Waits until Settings → Správy says every chat's history is on the device. */
const historyWhole = (page: Page) => page.waitForFunction(() => { const [a, b] = (document.querySelector('[data-kept]')?.getAttribute('data-kept') ?? '').split('/'); return !!Number(b) && a === b; }, { timeout: 80_000, polling: 1000 })
  .catch(() => fail('Weft si do 80 s neuložil celú históriu chatov'));
/** Weft as the desktop app, in a profile of its own, with Settings → Správy open: the owner's, or with `guest` an
 *  invited person's, whose account the server gives no archive. `took` lists the files that window asked the server
 *  for, `archive` settles with the server's answer about the old chats (200, or 404 for the invited). */
async function desktopApp(w: Weft, guest: boolean) {
  const ctx = await w.page.browser().createBrowserContext();
  const page = await ctx.newPage();
  const took: string[] = [];
  const answered = Promise.withResolvers<number>();
  await page.setRequestInterception(true);
  page.on('request', (r) => {
    const u = r.url();
    if (/^(data|blob):/.test(u)) return void r.continue();
    if (!u.startsWith(`${w.base}/`)) return void r.abort();
    const path = new URL(u).pathname;
    if (path.includes('/media/download/') || path.startsWith('/_archive/media/')) took.push(path);
    void r.continue();
  });
  page.on('response', (r) => { if (new URL(r.url()).pathname === '/_archive/chats') answered.resolve(r.status()); });
  await page.evaluateOnNewDocument(() => { (window as { desktop?: object }).desktop ||= {}; });
  await page.goto(`${w.base}/demo${guest ? '?guest' : ''}`);
  await page.waitForSelector('.side .item', { timeout: 20_000 }).catch(() => fail(`desktopová appka${guest ? ' pozvaného človeka' : ''} sa neotvorila`));
  await page.keyboard.down('Control'); await page.keyboard.press(','); await page.keyboard.up('Control');
  await page.waitForSelector('[data-files]', { timeout: 8000 }).catch(() => fail('Nastavenia desktopovej appky nemajú „Držať v zariadení aj fotky, videá a súbory“'));
  return { page, took, archive: answered.promise, close: () => ctx.close() };
}

/** The device takes every file of the kept chats once it is told to, reads them from its copy with and without the
 *  server, never asks for a file asus has not, and drops the copy when told to. Against the pretend server only: the
 *  real one would take gigabytes. */
export default async function (w: Weft) {
  const { page, key, base } = w;
  if (!(await page.$eval('.side', (e) => (e as HTMLElement).innerText)).includes('Všetky')) await key('Control+Shift+S');
  await asked(base, true);
  // An invited person's desktop app runs beside all of this, and is looked at in the end.
  const guest = desktopApp(w, true);
  guest.catch(() => {});
  try { await browserThenDesktop(w, guest); } finally { await guest.then((app) => app.close(), () => {}); }
}
async function browserThenDesktop(w: Weft, guest: ReturnType<typeof desktopApp>) {
  const { page, openChat, offline, key, base } = w;

  // A browser keeps no files until it is told to (the desktop app does by itself).
  await key('Control+,');
  await page.waitForSelector('[data-files]', { timeout: 8000 }).catch(() => fail('Nastavenia → Správy nemajú „Držať v zariadení aj fotky, videá a súbory“'));
  if (await filesLine(page) !== 'off') fail('v prehliadači je držanie súborov zapnuté bez toho, aby som ho zapol');
  await historyWhole(page);
  const early = (await asked(base)).filter((p) => p.includes('/download/') || p.startsWith('/_archive/media/'));
  if (early.length) fail(`vypnuté, a Weft aj tak sťahoval súbory: ${early.join(', ')}`);

  await toggle(page);
  await page.waitForFunction(() => { const [a, b] = (document.querySelector('[data-files]')?.getAttribute('data-files') ?? '').split('/'); return !!Number(b) && a === b; }, { timeout: 60_000, polling: 500 })
    .catch(async () => fail(`Weft si do 60 s nestiahol súbory všetkých chatov: ${await filesLine(page)}`));
  const line = await page.$eval('label:has([data-files])', (e) => (e as HTMLElement).innerText.replace(/\s+/g, ' '));
  if (!/Súbory všetkých \d+ chatov sú v zariadení/.test(line)) fail(`Nastavenia nehovoria, že súbory sú v zariadení: ${line}`);
  const took = await asked(base, true);
  const want: [string, RegExp][] = [['fotku', /\/download\/[^/]+\/foto1$/], ['náhľad fotky', /\/thumbnail\/[^/]+\/foto1\?width=480/], ['video', /\/download\/[^/]+\/video1$/],
    ['obrázok videa', /\/thumbnail\/[^/]+\/video1t\?width=480/], ['hlasovku', /\/download\/[^/]+\/hlas1$/], ['prílohu', /\/download\/[^/]+\/subor1$/],
    ['fotku z mailu', /^\/_archive\/media\/7001$/], ['náhľad fotky z mailu', /^\/_archive\/media\/7001\?w=480&fit=scale$/], ['prílohu z mailu', /^\/_archive\/media\/7002$/]];
  for (const [what, path] of want) if (!took.some((p) => path.test(p))) fail(`Weft si nestiahol ${what} (pýtal si: ${took.join(', ') || 'nič'})`);
  // a picture the archive makes no thumbnail of: its whole file is taken, and its chat still counts as done (above)
  if (!took.some((p) => /^\/_archive\/media\/7004$/.test(p))) fail(`Weft si nestiahol fotku, z ktorej asus nevie spraviť náhľad (pýtal si: ${took.join(', ')})`);
  if (took.some((p) => p.includes('7003'))) fail('Weft si pýtal súbor, ktorý asus nemá (archív by poň išiel na Discord)');
  if (new Set(took).size !== took.length) fail(`Weft si ten istý súbor pýtal dvakrát: ${took.filter((p, i) => took.indexOf(p) !== i).join(', ')}`);
  await key('Escape');

  // With the server there: the chat's files and the photo opened large come from the device, asus is not asked.
  await openChat('Tomáš Hruška');
  await pictures(page, 2, 'v chate s Tomášom sa neukázala fotka a obrázok videa');
  await page.click('[data-scroll=chat] .mimg:not(.video)');
  await page.waitForFunction(() => { const i = document.querySelector<HTMLImageElement>('img.vimg'); return !!i && i.complete && i.naturalWidth > 0; }, { timeout: 8000 })
    .catch(() => fail('fotka sa neotvorila veľká'));
  await Bun.sleep(500); // what the viewer fetches ahead (its neighbours) has gone out by now
  const again = await asked(base);
  if (again.length) fail(`Weft si pýtal zo servera súbory, ktoré má v zariadení: ${again.join(', ')}`);
  await key('Escape');

  // Without the server they are there too.
  await offline(true);
  await page.reload();
  await page.waitForSelector('.side .item', { timeout: 20_000 }).catch(() => fail('bez spojenia sa Weft neotvorí'));
  await openChat('Tomáš Hruška');
  await pictures(page, 2, 'bez spojenia sa fotka a obrázok videa v chate neukázali');
  await offline(false);
  await page.reload();
  await page.waitForSelector('.side .item', { timeout: 60_000 });

  // The way out: off deletes the copy.
  await key('Control+,');
  await page.waitForSelector('[data-files]', { timeout: 8000 });
  await toggle(page);
  await page.waitForFunction(() => document.querySelector('[data-files]')?.getAttribute('data-files') === 'off', { timeout: 5000 }).catch(() => fail('prepínač sa nedal vypnúť'));
  await page.waitForFunction(async () => !(await caches.has('weft-files-v1')), { timeout: 5000 }).catch(() => fail('po vypnutí ostali súbory v zariadení'));

  // By itself it is on only in the owner's desktop app: there the files come without a click.
  const mine = await desktopApp(w, false);
  try {
    for (const until = Date.now() + 40_000; !mine.took.some((p) => p.endsWith('/foto1')); await Bun.sleep(500)) {
      if (Date.now() > until) fail(`moja desktopová appka si sama nestiahla fotku z chatu: ${await filesLine(mine.page)}`);
    }
  } finally { await mine.close(); }
  // An invited person's stays off until they switch it on, and has asked for no file in all this time.
  const theirs = await guest;
  if (await Promise.race([theirs.archive, Bun.sleep(20_000).then(() => 0)]) !== 404) fail('pozvanému človeku server odpovedal na archív inak ako 404');
  if (await filesLine(theirs.page) !== 'off') fail('desktopová appka pozvaného človeka má držanie súborov zapnuté sama od seba');
  if (theirs.took.length) fail(`desktopová appka pozvaného človeka sťahovala súbory bez opýtania: ${theirs.took.join(', ')}`);
}
