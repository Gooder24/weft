import type { Page } from 'puppeteer-core';
import { fail, type Weft } from './weft.ts';


/** Scrolls the open chat up and counts its messages. Offline (`toStart`) until the chat's intro card shows above its
 *  first message: a long chat is drawn 25 messages at a time and a pause alone ends too soon. Online until no more
 *  come for three pauses (the pretend server never says a chat's history ended). */
async function scrollToTop(page: Page, pause = 600, toStart = false) {
  let last = -1;
  for (let same = 0, i = 0; i < 400 && (toStart || same < 3); i++) {
    if (toStart && await page.$('[data-scroll=chat] .cintro')) break;
    await page.$eval('[data-scroll=chat]', (e) => { e.scrollTop = 0; });
    await Bun.sleep(pause);
    const n = await page.$$eval('[data-scroll=chat] [data-event]', (els) => els.length);
    same = n === last ? same + 1 : 0;
    last = n;
  }
  if (toStart && !await page.$('[data-scroll=chat] .cintro')) fail('bez spojenia sa chat nedoroloval na svoj začiatok');
  return page.$$eval('[data-scroll=chat] [data-event]', (els) => els.length);
}

/** In the page: which of `keys` (rooms) Weft's kept copy (IndexedDB weft-offline) holds whole (hist-whole), once at
 *  least `need` of them are and, with `long`, one of them is kept with more than `long` messages; null before. */
const wholeOf = (keys: string[], need: number, long = 0) => new Promise<string[] | null>((done) => {
  const req = indexedDB.open('weft-offline', 1);
  req.onerror = () => done(null);
  req.onsuccess = () => {
    try {
      const st = req.result.transaction('kv').objectStore('kv');
      const get = st.get('hist-whole');
      get.onsuccess = () => {
        const whole = keys.filter((k) => Object.hasOwn(get.result || {}, k));
        if (whole.length < need) return done(null);
        if (!long) return done(whole);
        let left = whole.length, found = false;
        for (const k of whole) {
          const copy = st.get(`hist:${k}`);
          copy.onsuccess = () => { if ((copy.result || []).length > long) found = true; if (!--left) done(found ? whole : null); };
          copy.onerror = () => done(null);
        }
      };
      get.onerror = () => done(null);
    } catch { done(null); }
  };
});

/** In the page: the old chats only the archive has (asus's list) whose every message is not in Weft's kept copy yet;
 *  [] once all are whole, null while the list or the copy cannot be read. */
const oldMissing = async () => {
  const res = await fetch('/_archive/chats', { headers: { Authorization: `Bearer ${localStorage.getItem('ep_token')}` } }).catch(() => null);
  if (!res?.ok) return null;
  const ids = ((await res.json()) as { chats?: { id: string }[] }).chats?.map((c) => c.id) ?? [];
  return new Promise<string[] | null>((done) => {
    const req = indexedDB.open('weft-offline', 1);
    req.onerror = () => done(null);
    req.onsuccess = () => {
      try {
        const st = req.result.transaction('kv').objectStore('kv');
        const whole = st.get('hist-whole');
        const missing: string[] = [];
        let left = ids.length;
        if (!left) return done([]);
        whole.onerror = () => done(null);
        whole.onsuccess = () => {
          for (const id of ids) {
            const get = st.get(`hist:${id}`);
            get.onsuccess = () => {
              if (!Object.hasOwn(whole.result || {}, id) || !(get.result || []).length) missing.push(id);
              if (!--left) done(missing);
            };
            get.onerror = () => done(null);
          }
        };
      } catch { done(null); }
    };
  });
};

/** Karchi never scrolls most chats: online Weft keeps them whole by itself, and offline each one opens whole. No chat
 *  is opened online here; offline the top chats kept whole are counted against all they have. */
export default async function (w: Weft) {
  const { page, openChat, offline, key } = w;
  if (!(await page.$eval('.side', (e) => (e as HTMLElement).innerText)).includes('Všetky')) await key('Control+Shift+S'); // all chats, not only unread
  await page.waitForFunction(() => document.querySelector('.side')?.textContent?.includes('Všetky'), { timeout: 5000 }).catch(() => fail('Ctrl+Shift+S neukázal všetky chaty'));
  const rows = 15; // the inbox's top chats, the ones Weft pages first
  // Chats only: an EduPage thread (key `$event`, e.g. one an earlier check sent on the shared pretend server) is no room
  // the kept copy pages.
  const top = await page.$$eval('.side .item[data-key]:not([data-key^="$"])', (els, n) => els.slice(0, n).map((e) => [e.getAttribute('data-key') ?? '', e.querySelector('.who span')?.textContent?.trim() ?? ''] as const), rows);
  const t0 = Date.now();
  const say = (s: string) => process.env.DEBUG_CHECK && console.error(`  ${((Date.now() - t0) / 1000).toFixed(1)} s ${s}`);
  // Karchi's real chats are counted by asus's archive (scrolling online to a long chat's start asks the bridges and
  // takes many minutes): every top chat kept whole has to have offline what the archive has, one of them over 80.
  if (w.naozaj) {
    const total = new Map<string, number>(); // name -> the archive's count, for each top chat kept whole
    const until = Date.now() + 400_000;
    const long = () => [...total.values()].some((n) => n > 80);
    const want = Number(process.env.WEFT_NAOZAJ_CHATS) || 5; // that many whole chats, or all that came in time; one over 80
    while (!long() || (total.size < want && Date.now() < until)) {
      if (Date.now() > until) fail(`Weft si do 400 s neuložil celú históriu žiadneho z top ${rows} chatov s viac ako 80 správami`);
      const keys = (await page.evaluate(wholeOf, top.map(([k]) => k), 1)) ?? [];
      for (const [k, n] of top) if (keys.includes(k) && n && !total.has(n)) total.set(n, await page.evaluate(async (room) => {
        const res = await fetch(`/_archive/stats?room=${encodeURIComponent(room)}`, { headers: { Authorization: `Bearer ${localStorage.getItem('ep_token')}` } });
        return res.ok ? ((await res.json()) as { total?: number }).total ?? 0 : 0;
      }, k));
      await Bun.sleep(5000);
    }
    say(`celé (archív): ${[...total].map(([n, c]) => `${n} ${c}`).join(', ')}`);
    await offline(true);
    await page.reload();
    await page.waitForSelector('.side .item', { timeout: 20000 }).catch(() => fail('bez spojenia sa Weft neotvorí'));
    for (const [name, all] of total) {
      if (!await openChat(name).then(() => true, () => false)) continue; // a calendar event or a mail, not a chat
      const n = await scrollToTop(page, 300, true); // offline the kept copy answers at once
      say(`${name}: ${n} z ${all}`);
      // the archive also counts a few Matrix events Weft never draws as a message, online neither
      if (n < all - Math.max(3, all * 0.05)) fail(`bez spojenia je v chate ${name} ${n} správ z ${all}, ktoré má archív na asuse`);
    }
    return;
  }

  // The pretend chats: wait for most of the top ten, then for a long one, which the runs before this one may have pushed
  // below them (each chat they wrote in moves up). Then the longest kept whole against itself online.
  const ten = top.slice(0, 10).map(([k]) => k);
  const whole = new Set(await page.waitForFunction(wholeOf, { timeout: 60_000, polling: 2000 }, ten, 8)
    .then((h) => h.jsonValue() as Promise<string[]>, () => fail('Weft si do 60 s neuložil celú históriu 8 z top 10 chatov')));
  const longOne = async () => { for (const [k] of top) if (await page.evaluate(wholeOf, [k], 1, 80)) return k; return null; };
  let long = await longOne();
  for (const until = Date.now() + 20_000; !long; long = await longOne()) {
    if (Date.now() > until) fail(`Weft si neuložil celú históriu žiadneho z top ${rows} chatov s viac ako 80 správami`);
    await Bun.sleep(1000);
  }
  whole.add(long);
  const names = top.filter(([k, n]) => whole.has(k) && n).map(([, n]) => n);
  say(`celé: ${names.join(', ')}`);
  // The old chats and mail threads only the archive has are kept whole too, not only the chats of the inbox.
  for (const until = Date.now() + 40_000; ;) {
    const missing = await page.evaluate(oldMissing);
    if (missing && !missing.length) break;
    if (Date.now() > until) fail(`Weft si do 40 s neuložil staré chaty z archívu: chýba ${missing ? missing.length : 'zoznam'}`);
    await Bun.sleep(2000);
  }
  say('staré chaty z archívu sú v zariadení celé');
  await offline(true);
  await page.reload();
  await page.waitForSelector('.side .item', { timeout: 20000 }).catch(() => fail('bez spojenia sa Weft neotvorí'));
  let chat = '', left = 0;
  for (const name of names) {
    if (!await openChat(name).then(() => true, () => false)) continue;
    const n = await scrollToTop(page, 300, true);
    say(`${name}: ${n}`);
    if (n > left) { chat = name; left = n; }
  }
  if (left <= 80) fail(`bez spojenia má najdlhší z celých top chatov len ${left} správ (Weft drží vždy posledných 80)`);
  await offline(false);
  await page.reload();
  await page.waitForSelector('.side .item', { timeout: 60000 });
  await openChat(chat);
  const online = await scrollToTop(page);
  say(`${chat} so spojením: ${online}`);
  if (left < online * 0.95) fail(`bez spojenia je v chate ${chat} ${left} správ z ${online}, ktoré má so spojením`);
}
