import { fail, until, type Weft } from './weft.ts';

export default async function (w: Weft) {
  await loaded(w);
  await whole(w);
}

/** In the page: whether the device holds this chat whole (IndexedDB weft-offline). */
const holds = (room: string) => new Promise<boolean>((done) => {
  const req = indexedDB.open('weft-offline', 1);
  req.onerror = () => done(false);
  req.onsuccess = () => {
    const get = req.result.transaction('kv').objectStore('kv').get('hist-tip');
    get.onsuccess = () => { req.result.close(); done(!!(get.result || {})[room]); };
    get.onerror = () => done(false);
  };
});

/** An old message of a long chat that is not loaded: typing and Enter leave it alone, the button finds it. */
async function whole({ page, base, key, offline }: Weft) {
  const ALL = 'Hľadať v celej konverzácii';
  const state = () => page.$eval('.chatfind-n', (e) => (e as HTMLElement).innerText);
  const button = () => page.evaluate(() => (document.querySelector('.chatfind-all') as HTMLElement | null)?.innerText ?? '');
  const lit = (word: string, what: string) => page.waitForFunction((x) => {
    const e = document.querySelector<HTMLElement>('[data-scroll=chat] .msg.focus'), box = document.querySelector('[data-scroll=chat]')?.getBoundingClientRect(), at = e?.getBoundingClientRect();
    return !!e && !!box && !!at && e.innerText.includes(x) && !!e.querySelector('mark') && at.top >= box.top - 1 && at.bottom <= box.bottom + 1;
  }, { timeout: 15000 }, word).catch(async () => fail(`${what} (pole hovorí „${await state().catch(() => 'nič')}“)`));
  const open = async () => {
    await page.reload();
    await page.waitForSelector('.side .item', { timeout: 60000 });
    await Bun.sleep(2500); // the first sync and the archive's list are in
    await page.evaluate((r) => { location.hash = r; }, hash);
    await page.waitForSelector('[data-scroll=chat] [data-event]', { timeout: 10000 }).catch(() => fail('dlhý chat sa neotvoril'));
    await Bun.sleep(800);
    await key('Control+f');
    await page.waitForSelector('.chatfind input', { timeout: 5000 });
  };
  await key('Escape');
  await key('Control+Shift+S'); // read chats too
  const rows = await page.$$eval('.side .item[data-key]', (els) => els.map((e) => e.getAttribute('data-key') ?? ''));
  const room = rows.find((k) => k.includes('gen-')) ?? fail('vymyslený server nemá dlhý chat');
  await page.click(`.side .item[data-key="${room}"]`);
  await page.waitForSelector('[data-scroll=chat] [data-event]', { timeout: 10000 });
  const hash = await page.evaluate(() => location.hash);
  await fetch(`${base}/_demo/paged?n=40`);
  try {
    await open();
    // The chat's own pages; the copies' paging in the background asks for 500.
    const asked: string[] = [];
    page.on('request', (r) => { const u = new URL(r.url()); if (/\/rooms\/[^/]+\/(messages|context)/.test(u.pathname) && u.searchParams.get('limit') !== '500') asked.push(u.pathname + u.search); });
    await page.keyboard.type('kvetináčom');
    await until(page, () => /V novších nič/.test(document.querySelector('.chatfind-n')?.textContent ?? ''), 'pole nepovie, že v načítaných správach slovo nie je');
    for (let i = 0; i < 3; i++) { await key('Enter'); await Bun.sleep(300); }
    if (asked.length) fail(`Enter pri hľadaní sám načítava staršie správy: ${asked.join(', ')}`);
    if (await button() !== ALL) fail(`vedľa poľa nie je tlačidlo „${ALL}“ (je tam „${await button()}“)`);
    await page.screenshot({ path: `${import.meta.dir}/out/ctrl-f-v-chate-tlacidlo.png` });
    // the button changes nothing about the field's letters (a class of another view once made them twice as large)
    const letters = await page.evaluate(() => ['.chatfind input', '.chatfind-all', '.item .who span'].map((q) => getComputedStyle(document.querySelector(q)!).fontSize));
    if (new Set(letters).size > 1) fail(`písmo poľa, tlačidla a zoznamu chatov nie je rovnaké: ${letters.join(', ')}`);
    // on a phone's width all of the bar is in the window and the field can still be read
    const size = page.viewport();
    await page.setViewport({ width: 390, height: 844 });
    await Bun.sleep(400);
    const narrow = await page.evaluate(() => ({ out: [...document.querySelectorAll('.chatfind > *')].some((e) => { const r = e.getBoundingClientRect(); return r.left < 0 || r.right > innerWidth; }), field: document.querySelector('.chatfind input')!.getBoundingClientRect().width }));
    await page.screenshot({ path: `${import.meta.dir}/out/ctrl-f-v-chate-telefon.png` });
    if (narrow.out || narrow.field < 120) fail(`na telefóne sa pole hľadania s tlačidlom nezmestí (pole má ${Math.round(narrow.field)} px)`);
    await page.setViewport(size);
    await page.click('.chatfind-all');
    await lit('pod kvetináčom', 'tlačidlo nenájde v chate starú správu alebo ju neukáže');
    if (await state() !== '1 z 1') fail(`správa je v tomto chate jedna, pole hovorí „${await state()}“ (počíta aj iné chaty?)`);
    if (await button()) fail('po prehľadaní celej konverzácie tlačidlo ostalo');
    if (!(await page.evaluate(() => !!document.activeElement?.matches('.chatfind input')))) fail('po stlačení tlačidla nie je kurzor v poli hľadania');
    await page.screenshot({ path: `${import.meta.dir}/out/ctrl-f-v-chate-cela.png` });

    // From the device's copy, without the server: a word of old and new messages, by the keyboard alone.
    for (let i = 0; !(await page.evaluate(holds, room)); i++) { if (i > 100) fail('zariadenie si dlhý chat neuložilo celý'); await Bun.sleep(500); }
    await open();
    await offline(true);
    await page.keyboard.type('vylet');
    await until(page, () => /^1 z \d+\+$/.test(document.querySelector('.chatfind-n')?.textContent ?? ''), 'pole neukáže zhody v načítaných správach');
    const few = parseInt((await state()).split(' z ')[1]!);
    await key('Tab');
    if (!(await page.evaluate(() => !!document.activeElement?.matches('.chatfind-all')))) fail('Tab z poľa nejde na tlačidlo');
    await key('Enter');
    await until(page, () => /^1 z \d+$/.test(document.querySelector('.chatfind-n')?.textContent ?? ''), 'bez spojenia tlačidlo celú konverzáciu neprehľadá', 20000);
    const all = parseInt((await state()).split(' z ')[1]!);
    if (all <= few) fail(`v celej konverzácii je zhôd ${all}, v načítaných ${few}`);
    for (let i = 2; i <= all; i++) {
      await key('Enter');
      await page.waitForFunction((x) => document.querySelector('.chatfind-n')?.textContent === x, { timeout: 10000 }, `${i} z ${all}`).catch(async () => fail(`Enter nejde na ${i}. zhodu z ${all}: „${await state()}“`));
      await lit('výletu', `${i}. zhoda z ${all} sa v chate neukáže`);
    }
    await key('Shift+Enter');
    await page.waitForFunction((x) => document.querySelector('.chatfind-n')?.textContent === x, { timeout: 5000 }, `${all - 1} z ${all}`).catch(() => fail('Shift+Enter nejde na novšiu zhodu'));
    // other words: only the loaded messages again
    await page.keyboard.type('zzz');
    await until(page, () => !!document.querySelector('.chatfind-all'), 'po zmene slova sa tlačidlo nevráti');
  } finally {
    await offline(false);
    await fetch(`${base}/_demo/paged?n=0`);
  }
}

async function loaded({ page, key, openChat }: Weft) {
  await openChat('Výlet na Kriváň');
  await key('Control+f');
  await Bun.sleep(400);
  const field = await page.evaluate(() => {
    const a = document.activeElement as HTMLElement | null;
    return a && /^(INPUT|TEXTAREA)$/.test(a.tagName) && !a.matches('.cmdinput, .ccompose textarea') ? 'ok' : a?.className || a?.tagName || 'nič';
  });
  if (field !== 'ok') fail(`Ctrl+F v chate neotvorí hľadanie v chate (fokus: ${field})`);
  await page.keyboard.type('čelovku');
  await until(page, () => [...document.querySelectorAll('[data-scroll=chat] mark')].some((m) => (m as HTMLElement).innerText.toLowerCase().includes('čelovku')),
    'slovo „čelovku“ nie je v chate zvýraznené');
  // The whole word is lit (a fill behind it), not a thin line under it.
  const lit = await page.evaluate(() => {
    const m = [...document.querySelectorAll<HTMLElement>('[data-scroll=chat] mark')].find((x) => x.innerText.toLowerCase().includes('čelovku'))!;
    const c = getComputedStyle(m);
    return !/^rgba\(0, 0, 0, 0\)$|^transparent$/.test(c.backgroundColor) && c.backgroundColor !== c.color;
  });
  if (!lit) fail('nájdené slovo v správe nie je vysvietené celé (nemá pozadie)');
  await page.screenshot({ path: `${import.meta.dir}/out/ctrl-f-v-chate-slovo.png` });
  await key('Escape');
  await until(page, () => !document.querySelector('.chatfind') && !!document.activeElement?.matches('.ccompose textarea'),
    'Esc nezavrie hľadanie v chate a nevráti kurzor do poľa správy');
  // Esc after a click on the bar's arrow (the keys are no longer in its field) still closes only the search.
  await key('Control+f');
  await page.keyboard.type('čelovku');
  await page.click('.chatfind button[aria-label]');
  await key('Escape');
  await until(page, () => !document.querySelector('.chatfind') && !!document.querySelector('[data-scroll=chat] [data-event]'),
    'Esc po kliknutí na šípku hľadania zavrie celý chat namiesto hľadania');
}
