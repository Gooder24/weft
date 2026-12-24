import { fail, until, type Weft } from './weft.ts';

/** In the page: takes the mark „whole“ off one chat's copy (IndexedDB weft-offline), as if it were still being taken. */
const unmark = (room: string) => new Promise<boolean>((done) => {
  const req = indexedDB.open('weft-offline', 1);
  req.onerror = () => done(false);
  req.onsuccess = () => {
    const tx = req.result.transaction('kv', 'readwrite'), st = tx.objectStore('kv');
    const get = st.get('hist-whole');
    get.onsuccess = () => { const whole = { ...(get.result || {}) }; delete whole[room]; st.put(whole, 'hist-whole'); };
    tx.oncomplete = () => done(true);
    tx.onerror = () => done(false);
  };
});

/** In the page: how many chats' copies the device holds, and how many of those with the index Ctrl+K reads at a start. */
const indexes = () => new Promise<[number, number]>((done) => {
  const req = indexedDB.open('weft-offline', 1);
  req.onerror = () => done([1, 0]);
  req.onsuccess = () => {
    const st = req.result.transaction('kv').objectStore('kv'), a = st.count(IDBKeyRange.bound('hist:', 'hist:\uffff')), b = st.getAll(IDBKeyRange.bound('words:', 'words:\uffff'));
    b.onsuccess = () => { req.result.close(); done([a.result, b.result.filter((w) => typeof w === 'object').length]); };
  };
});

/** The desktop app (its own window, as on x270) reads the copies by itself: its Settings say that Ctrl+K searches on the
 *  device without Ctrl+K ever being pressed there. */
async function desktopApp(w: Weft) {
  const ctx = await w.page.browser().createBrowserContext();
  try {
    const page = await ctx.newPage();
    await page.setRequestInterception(true);
    page.on('request', (r) => void (/^(data|blob):/.test(r.url()) || r.url().startsWith(`${w.base}/`) ? r.continue() : r.abort()));
    await page.evaluateOnNewDocument(() => { (window as { desktop?: object }).desktop ||= {}; });
    await page.goto(`${w.base}/demo`);
    await page.waitForSelector('.side .item', { timeout: 20_000 }).catch(() => fail('desktopová appka sa neotvorila'));
    await page.keyboard.down('Control'); await page.keyboard.press(','); await page.keyboard.up('Control');
    await page.waitForSelector('[data-kept]', { timeout: 8000 }).catch(() => fail('Nastavenia desktopovej appky neukazujú „Správy v zariadení“'));
    await page.waitForSelector('[data-search=device]', { timeout: 70_000 }).catch(async () =>
      fail(`desktopová appka si kópie na hľadanie neprečítala sama: ${await page.$eval('[data-kept]', (e) => (e as HTMLElement).innerText)}`));
  } finally {
    await ctx.close();
  }
}

export default async function (w: Weft) {
  const desktop = desktopApp(w);
  desktop.catch(() => {});
  await inBrowser(w);
  await desktop;
}

/** With every chat whole on the device, Ctrl+K finds a message Weft has not loaded (an old one of a long chat, an old
 *  mail) in the device's copies: no search goes to asus, Enter opens it from the copy, and it is found offline too.
 *  While a chat is not whole, asus is asked as before. */
async function inBrowser(w: Weft) {
  const { page, key, offline } = w;
  const settings = async (what: string, ms: number) => {
    await key('Control+,');
    await page.waitForSelector('[data-kept]', { timeout: 8000 }).catch(() => fail('Nastavenia → Správy neukazujú „Správy v zariadení“'));
    await page.waitForFunction((sel) => !!document.querySelector(sel), { timeout: ms }, what).catch(async () =>
      fail(`Nastavenia → Správy: ${await page.$eval('[data-kept]', (e) => (e as HTMLElement).innerText)}`));
    const line = await page.$eval('[data-kept]', (e) => (e as HTMLElement).innerText);
    await key('Escape');
    return line;
  };
  const search = async (text: string) => {
    await key('Control+k');
    await page.waitForSelector('.cmdinput', { timeout: 5000 }).catch(() => fail('Ctrl+K neotvorí hľadanie'));
    await page.type('.cmdinput', text);
  };
  const found = (word: string, what: string, ms = 8000) => page.waitForFunction((x) => (document.querySelector('.cmd') as HTMLElement | null)?.innerText.includes(x) ?? false, { timeout: ms }, word).catch(() => fail(what));

  // Every chat whole on the device (Weft takes them by itself), then a new start with only the newest 40 messages of
  // each chat from the server, as a homeserver gives them: the old ones are in the copies alone.
  await page.waitForFunction(() => document.querySelectorAll('.side .item').length > 3, { timeout: 20000 });
  await page.evaluate(async () => { // the long chat is in the inbox's list; Settings counts the copies
    for (let i = 0; i < 400; i++) {
      const [whole, all] = await new Promise<[number, number]>((done) => {
        const req = indexedDB.open('weft-offline', 1);
        req.onerror = () => done([0, 1]);
        req.onsuccess = () => {
          const st = req.result.transaction('kv').objectStore('kv'), a = st.get('hist-whole'), b = st.getAllKeys(IDBKeyRange.bound('hist:', 'hist:￿'));
          b.onsuccess = () => done([Object.keys(a.result || {}).length, b.result.length]);
          b.onerror = () => done([0, 1]);
        };
      });
      if (whole >= 20 && whole >= all) return;
      await new Promise((ok) => setTimeout(ok, 500));
    }
  });
  await fetch(`${w.base}/_demo/paged?n=40`);
  try {
    await page.reload();
    await page.waitForSelector('.side .item', { timeout: 60000 });
    await Bun.sleep(2500); // the first sync and the archive's list are in

    // The copies are read at the first Ctrl+K; Settings says once Ctrl+K needs no server.
    await key('Control+k');
    await page.waitForSelector('.cmdinput', { timeout: 5000 }).catch(() => fail('Ctrl+K neotvorí hľadanie'));
    await key('Escape');
    const line = await settings('[data-search=device]', 40000);
    if (!line.includes('Ctrl+K hľadá staré správy v zariadení')) fail(`Nastavenia → Správy nehovoria, že Ctrl+K hľadá v zariadení: ${line}`);

    const asked: string[] = [];
    page.on('request', (r) => {
      const u = new URL(r.url());
      // not the copies' own paging in the background (bigger pages, only what asus has stored)
      if (u.searchParams.has('stored') || u.searchParams.get('limit') === '500') return;
      if (u.pathname.endsWith('/search') || /\/rooms\/[^/]+\/(messages|context)/.test(u.pathname)) asked.push(u.pathname);
    });
    const searches = () => asked.filter((p) => p.endsWith('/search'));

    // an old message of the long chat, 150 messages above what the server gave
    await search('kvetinac');
    await found('pod kvetináčom', 'Ctrl+K nenájde starú správu dlhého chatu, ktorú má zariadenie v kópii');
    if (searches().length) fail(`Weft sa na starú správu pýtal servera, hoci má všetky chaty v zariadení: ${searches().join(', ')}`);
    await key('Enter');
    await until(page, () => /pod kvetináčom/.test((document.querySelector('[data-scroll=chat] .msg.focus') as HTMLElement | null)?.innerText ?? ''), 'Enter na nájdenej starej správe ju v chate neukáže');
    const paging = asked.filter((p) => !p.endsWith('/search'));
    if (paging.length) fail(`nájdenú starú správu Weft neotvoril z kópie, pýtal si ju od servera: ${paging.join(', ')}`);

    // an old mail the inbox holds only as its last line
    await search('vypozick');
    await found('výpožička', 'Ctrl+K nenájde starý mail, ktorý má zariadenie v kópii');
    if (searches().length) fail(`Weft sa na starý mail pýtal servera: ${searches().join(', ')}`);
    asked.length = 0;
    await key('Enter');
    await until(page, () => /výpožička/.test((document.querySelector('[data-scroll=chat]') as HTMLElement | null)?.innerText ?? ''), 'Enter na nájdenom starom maile ho neotvorí');
    // only the mail's own thread: the chat opened before it may still ask for what is older than its copy
    const mail = asked.filter((p) => decodeURIComponent(p).includes('/rooms/archive:'));
    if (mail.length) fail(`nájdený starý mail Weft neotvoril z kópie, pýtal si ho od servera: ${mail.join(', ')}`);
    asked.length = 0;

    // two words, each the start of a word of the same message; and none when one of them is another message's
    await search('kluc kvet');
    await found('pod kvetináčom', 'Ctrl+K nenájde starú správu podľa dvoch slov');
    await key('Escape');
    await search('kvetinac fontan');
    await Bun.sleep(1200);
    if ((await page.$eval('.cmd', (e) => (e as HTMLElement).innerText)).includes('kvetináčom')) fail('Ctrl+K našiel správu, ktorá jedno z dvoch slov nemá');
    await key('Escape');
    if (searches().length) fail(`Weft sa pri hľadaní pýtal servera: ${searches().join(', ')}`);

    // without the server
    await offline(true);
    await search('kvetinac');
    await found('pod kvetináčom', 'bez spojenia Ctrl+K starú správu nenájde');
    await key('Escape');
    await offline(false);

    // What happens on the network to old messages that are not loaded, after their copies were written. A new start
    // first: the chat opened above holds only its newest 40 messages again.
    const shows = async (word: string) => (await page.$eval('.cmd', (e) => (e as HTMLElement).innerText)).includes(word);
    const demo = async (what: string) => Object.values((await (await fetch(`${w.base}/_demo/${what}`)).json()) as Record<string, number>)[0] || fail(`kontrola nevedela zmeniť správu (${what})`);
    /** Asked again until sync has brought the change and the word is found. */
    const comes = async (query: string, word: string, what: string) => {
      for (let i = 0; i < 8; i++) {
        await search(query);
        if (await page.waitForFunction((x) => (document.querySelector('.cmd') as HTMLElement | null)?.innerText.includes(x) ?? false, { timeout: 2000 }, word).then(() => true, () => false)) return;
        await key('Escape');
      }
      fail(what);
    };
    const start = async () => {
      await page.reload();
      await page.waitForSelector('.side .item', { timeout: 60000 });
      await Bun.sleep(2500);
      await key('Control+k');
      await page.waitForSelector('.cmdinput', { timeout: 5000 });
      await key('Escape');
      await settings('[data-search=device]', 40000); // the copies are read again, and hold everything
      const [copies, kept] = await page.evaluate(indexes);
      if (kept < copies) fail(`index starých správ ostal v zariadení len pre ${kept} z ${copies} chatov, ďalší štart by ostatné čítal celé znova`);
      asked.length = 0;
    };
    await start();
    await search('bicykel');
    await found('Bicykel je požičaný', 'Ctrl+K nenájde druhú starú správu dlhého chatu');
    await key('Escape');

    // A message edited long ago is found by its edit, which the copy holds too. The edit is removed while the list
    // shows the message by the edit's words: it goes from the list, and asus, asked now, finds it by what it says again.
    await search('povale');
    await found('Stan je na povale', 'Ctrl+K nenájde dávno upravenú starú správu podľa textu úpravy');
    if (searches().length) fail(`Weft sa po novom štarte pýtal servera, hoci má všetky chaty v zariadení: ${searches().join(', ')}`);
    await demo(`remove?text=${encodeURIComponent('Stan je na povale')}`);
    await until(page, () => !(document.querySelector('.cmd') as HTMLElement | null)?.innerText.includes('povale'), 'Ctrl+K ďalej ukazuje správu podľa úpravy, ktorú medzitým na sieti odstránili');
    await key('Escape');
    await search('pivnic');
    await found('Stan je v pivnici', 'Ctrl+K nenájde starú správu podľa textu, ktorý má znova po odstránení úpravy');
    await Bun.sleep(600); // asus is asked once the typing rests (250 ms); the device's own answer may come sooner
    if (!searches().length) fail('po odstránení úpravy, ktoré kópia ešte nemá, sa Weft servera na staré správy nespýtal');
    await key('Escape');

    // Karchi edits an old message of his from another device: sync brings the edit alone. Asus is asked until the copy
    // has it; the message is found by what it says now, as one message (not the edit's „* …“), not by what it said.
    asked.length = 0;
    await demo(`edit?text=${encodeURIComponent('Bicykel je požičaný')}&to=${encodeURIComponent('Kufor je požičaný u suseda do nedele.')}`);
    await comes('kufor', 'Kufor je požičaný', 'Ctrl+K nenájde starú správu podľa slova, ktoré má až po úprave');
    await Bun.sleep(600); // as above: found in what is loaded before the typing rested
    if (!searches().length) fail('po úprave, ktorú kópia ešte nemá, sa Weft servera na staré správy nespýtal');
    if (await shows('* Kufor')) fail('Ctrl+K ukazuje úpravu starej správy ako samostatnú správu s hviezdičkou');
    await key('Escape');
    await search('bicykel');
    await Bun.sleep(1500);
    if (await shows('Bicykel')) fail('Ctrl+K našiel upravenú starú správu podľa slova, ktoré už nemá');
    await key('Escape');

    // While asus is asked too, what it finds is read against the copies. It finds a message by what it said before
    // its edit: one edited long ago, the copy holding both, is listed only for what it says now.
    const asksAsus = async (query: string) => {
      asked.length = 0;
      await search(query);
      for (let i = 0; i < 50 && !searches().some((p) => p.includes('/_matrix/')); i++) await Bun.sleep(100);
      if (!searches().some((p) => p.includes('/_matrix/'))) fail(`Weft sa servera na „${query}“ nespýtal, hoci kópia poslednú zmenu ešte nemá`);
      await Bun.sleep(1200);
    };
    await search('dielni');
    await found('Lampa je v dielni', 'Ctrl+K nenájde dávno upravenú starú správu, keď sa pýta aj servera');
    await key('Escape');
    await asksAsus('sklade');
    if (await shows('Lampa')) fail('Ctrl+K našiel dávno upravenú starú správu podľa textu spred úpravy, ktorý vrátil server');
    await key('Escape');
    // One edited twice long ago, whose newer edit is removed now: it says what its older edit made of it.
    await demo(`remove?text=${encodeURIComponent('Kanvica je v aute')}`);
    await comes('komore', 'Kanvica je v komore', 'Ctrl+K nenájde dvakrát upravenú starú správu podľa staršej úpravy, keď novšiu odstránili');
    await key('Escape');
    await asksAsus('kuchyni');
    if (await shows('Kanvica')) fail('Ctrl+K našiel dvakrát upravenú starú správu podľa pôvodného textu, ktorý vrátil server');
    await key('Escape');
    // Nor is a reply listed for a word of the message it quotes, which asus finds it by.
    await asksAsus('karimatk');
    if (await shows('Dohodnuté')) fail('Ctrl+K našiel starú odpoveď podľa slova, ktoré je len v citovanej správe');
    await key('Escape');

    // At the next start the copies take what came (the edit, the removal), and Ctrl+K needs no server again.
    await start();
    await search('kufor');
    await found('Kufor je požičaný', 'Ctrl+K nenájde upravenú starú správu po novom štarte');
    if (searches().length) fail(`Weft sa pýtal servera, hoci kópia už úpravu má: ${searches().join(', ')}`);

    // That edit, loaded with the newest messages, is removed: its message, still not loaded, is found by what it
    // said before (asus is asked: the copy knows it only by the edit), not by the edit.
    await demo(`remove?text=${encodeURIComponent('Kufor je požičaný')}`);
    await until(page, () => !(document.querySelector('.cmd') as HTMLElement | null)?.innerText.includes('Kufor'), 'Ctrl+K ďalej ukazuje správu podľa úpravy, ktorú odstránili');
    await key('Escape');
    await comes('bicykel', 'Bicykel je požičaný', 'Ctrl+K nenájde starú správu podľa pôvodného textu, keď jej úpravu odstránili');
    await Bun.sleep(600); // asus is asked once the typing rests (250 ms); the device's own answer may come sooner
    if (!searches().length) fail('po odstránení načítanej úpravy sa Weft servera na staré správy nespýtal');
    await key('Escape');

    // Edited once more: Enter on the result shows the message in its chat.
    await demo(`edit?text=${encodeURIComponent('Bicykel je požičaný')}&to=${encodeURIComponent('Kufor je požičaný u suseda do nedele.')}`);
    await comes('kufor', 'Kufor je požičaný', 'Ctrl+K nenájde starú správu po druhej úprave');
    if (await shows('* Kufor')) fail('Ctrl+K ukazuje úpravu starej správy ako samostatnú správu s hviezdičkou');
    await key('Enter');
    await until(page, () => /Kufor je požičaný/.test((document.querySelector('[data-scroll=chat] .msg.focus') as HTMLElement | null)?.innerText ?? ''), 'Enter na upravenej starej správe ju v chate neukáže');

    // A chat that is not whole on the device: asus is asked again, as before.
    const room = await page.evaluate(() => [...document.querySelectorAll('.side .item[data-key]')].map((e) => e.getAttribute('data-key') ?? '').find((k) => k.startsWith('!')) ?? '');
    if (!room || !await page.evaluate(unmark, room)) fail('kontrola nevedela zobrať značku celého chatu');
    await page.reload();
    await page.waitForSelector('.side .item', { timeout: 60000 });
    await Bun.sleep(2500);
    asked.length = 0;
    await key('Control+k');
    await page.waitForSelector('.cmdinput', { timeout: 5000 });
    await Bun.sleep(2500); // the copies are read; only the missing mark keeps asus in
    await page.type('.cmdinput', 'kvetinac');
    await found('pod kvetináčom', 'Ctrl+K nenájde starú správu, keď jeden chat nie je v zariadení celý');
    for (let i = 0; i < 30 && !searches().length; i++) await Bun.sleep(100);
    if (!searches().some((p) => p.includes('/_archive/')) || !searches().some((p) => p.includes('/_matrix/'))) fail(`keď zariadenie nemá chat celý, Weft sa servera na staré správy nespýtal (${searches().join(', ') || 'nič'})`);
    await key('Escape');
    await search('kvetinac');
    await found('pod kvetináčom', 'Ctrl+K nenájde starú správu druhý raz');

    // The found old message is removed on the network while the list shows it: sync brings the removal, the copy
    // still holds its words, and Ctrl+K shows it no more, now or asked again.
    if (!((await (await fetch(`${w.base}/_demo/remove?text=${encodeURIComponent('pod kvetináčom')}`)).json()) as { removed?: number }).removed) fail('kontrola nevedela správu odstrániť');
    await until(page, () => !(document.querySelector('.cmd') as HTMLElement | null)?.innerText.includes('kvetináčom'), 'Ctrl+K ďalej ukazuje starú správu, ktorú medzitým na sieti odstránili');
    await key('Escape');
    await search('kvetinac');
    await Bun.sleep(1500);
    if ((await page.$eval('.cmd', (e) => (e as HTMLElement).innerText)).includes('kvetináčom')) fail('Ctrl+K našiel starú správu, ktorú medzitým na sieti odstránili');
    await key('Escape');
  } finally {
    await offline(false);
    await fetch(`${w.base}/_demo/paged?n=0`); // the pretend server as the other checks know it
  }
}
