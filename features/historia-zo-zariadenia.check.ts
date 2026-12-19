import { fail, type Weft } from './weft.ts';

/** In the page: of `keys` (rooms), those Weft's kept copy (IndexedDB weft-offline) holds whole with the message it is
 *  whole up to (hist-tip), each with how many messages its copy has; null before any is. */
const wholeOf = (keys: string[]) => new Promise<[string, number][] | null>((done) => {
  const req = indexedDB.open('weft-offline', 1);
  req.onerror = () => done(null);
  req.onsuccess = () => {
    try {
      const st = req.result.transaction('kv').objectStore('kv');
      const tips = st.get('hist-tip');
      tips.onerror = () => done(null);
      tips.onsuccess = () => {
        const whole = keys.filter((k) => (tips.result || {})[k]);
        const out: [string, number][] = [];
        if (!whole.length) return done(null);
        for (const k of whole) {
          const get = st.get(`hist:${k}`);
          get.onsuccess = () => { out.push([k, (get.result || []).length]); if (out.length === whole.length) done(out); };
          get.onerror = () => done(null);
        }
      };
    } catch { done(null); }
  };
});

/** Online, a chat the device holds whole scrolls up through its copy: no request for its messages goes to asus until
 *  the copy is read to its end, and then at most one (what is older than the copy). */
export default async function (w: Weft) {
  const { page, openChat, key } = w;
  if (!(await page.$eval('.side', (e) => (e as HTMLElement).innerText)).includes('Všetky')) await key('Control+Shift+S');
  const top = await page.$$eval('.side .item[data-key]', (els) => els.slice(0, 15).map((e) => [e.getAttribute('data-key') ?? '', e.querySelector('.who span')?.textContent?.trim() ?? ''] as const));
  const t0 = Date.now();
  const say = (s: string) => process.env.DEBUG_CHECK && console.error(`  ${((Date.now() - t0) / 1000).toFixed(1)} s ${s}`);
  // A chat long enough that scrolling needs older messages: all of the pretend one, 500 of Karchi's (its start is
  // left alone there: asus would ask the network for what is older).
  const enough = w.naozaj ? 600 : 150;
  let chat: readonly [string, string] | undefined, copy = 0;
  for (const until = Date.now() + (w.naozaj ? 400_000 : 60_000); !chat;) {
    const whole = (await page.evaluate(wholeOf, top.map(([k]) => k))) ?? [];
    const long = whole.filter(([, n]) => n >= enough).sort((a, b) => b[1] - a[1])[0];
    if (long) { chat = top.find(([k]) => k === long[0]); copy = long[1]; break; }
    if (Date.now() > until) fail(`Weft si do ${w.naozaj ? 400 : 60} s neuložil celý žiadny z top chatov s aspoň ${enough} správami`);
    await Bun.sleep(3000);
  }
  say(`celý v zariadení: ${w.naozaj ? 'chat' : chat![1]} (${copy} v kópii)`);

  // The messages as asus gave them, to compare with what the copy shows (the pretend chat: sync brought all of it).
  const shown = () => page.$$eval('[data-scroll=chat] [data-event]', (els) => [...new Set(els.map((e) => e.getAttribute('data-event') ?? ''))]);
  let first: string[] = [];
  if (!w.naozaj) {
    await openChat(chat![1]);
    for (let i = 0; i < 100 && !(await page.$('[data-scroll=chat] .cintro')); i++) { await page.$eval('[data-scroll=chat]', (e) => { e.scrollTop = 0; }); await Bun.sleep(150); }
    first = await shown();
    if (first.length < enough) fail(`chat zo servera ukazuje len ${first.length} správ`);
  }

  // Settings → Správy says how much the device holds.
  await key('Control+,');
  await page.waitForSelector('[data-kept]', { timeout: 8000 }).catch(() => fail('Nastavenia → Správy neukazujú „Správy v zariadení“'));
  const line = await page.$eval('[data-kept]', (e) => (e as HTMLElement).innerText);
  if (!/\d+ z \d+ chatov|Všetkých \d+ chatov/.test(line)) fail(`„Správy v zariadení“ nehovorí, koľko chatov je celých: ${line}`);
  say(line);
  await key('Escape');

  // A new start: the chat holds only what sync brings (the pretend server now gives the newest 40 and pages the
  // rest, as a homeserver does); the rest has to come from the copy.
  if (!w.naozaj) await fetch(`${w.base}/_demo/paged?n=40`);
  await page.reload();
  await page.waitForSelector('.side .item', { timeout: 60000 });
  await Bun.sleep(w.naozaj ? 8000 : 2500); // the first sync and the archive's list (its imports stamp) are in
  const asked: string[] = [];
  let receiptPages = 0;
  const room = encodeURIComponent(chat![0]);
  page.on('request', (r) => {
    const u = r.url();
    // Before „videné“ goes out while messages wait, Weft reads the timeline back to his last receipt (receiptSafe): it
    // asks for the event's place (context, limit 0) and then at most 10 pages of 100. Only those are not his history.
    const limit = new URL(u).searchParams.get('limit');
    if (limit === '0' && (u.includes(`/rooms/${room}/context/`) || u.includes(`/rooms/${chat![0]}/context/`))) { receiptPages = 10; return; }
    if (limit === '100' && receiptPages > 0) { receiptPages--; return; }
    if ((u.includes(`/rooms/${room}/messages`) || u.includes(`/rooms/${chat![0]}/messages`)) && !u.includes('stored=1')) asked.push(u.includes('/_archive/') ? 'archív' : 'homeserver');
  });
  await openChat(chat![1]);
  const want = w.naozaj ? 500 : Math.floor(copy * 0.9);
  let n = 0;
  for (let i = 0; i < 400; i++) {
    n = await page.$$eval('[data-scroll=chat] [data-event]', (els) => els.length);
    if (w.naozaj ? n >= want : await page.$('[data-scroll=chat] .cintro')) break;
    if (asked.includes('homeserver') || (w.naozaj && asked.length)) break; // it asked asus; and never on into Karchi's networks
    await page.$eval('[data-scroll=chat]', (e) => { e.scrollTop = 0; });
    await Bun.sleep(250);
  }
  const got = w.naozaj ? [] : await shown();
  say(`hore: ${n} správ, asus sa pýtal ${asked.length}× (${asked.join(', ')})`);
  if (asked.includes('homeserver')) fail('Weft si staré správy pýtal od servera, hoci chat má v zariadení celý');
  if (n < want) fail(`rolovaním hore je v chate len ${n} správ, kópia v zariadení ich má ${copy}`);
  say(`zo servera ${first.length} správ, z kópie ${got.length}`);
  const lost = first.filter((id) => !got.includes(id));
  if (lost.length) fail(`z kópie v zariadení chýba ${lost.length} správ, ktoré chat ukazoval zo servera`);
  if (got.filter((id) => first.includes(id)).join() !== first.join()) fail('správy z kópie v zariadení sú v inom poradí, než v akom ich chat ukazoval zo servera');
  if (asked.length > (w.naozaj ? 0 : 1)) fail(`Weft sa archívu na asuse pýtal ${asked.length}× skôr, než dočítal kópiu v zariadení`);
  if (w.naozaj) return;

  // Without asus: the newest messages come from the small copy Weft starts from, the rest from the whole one.
  const toStart = async () => { for (let i = 0; i < 200 && !(await page.$('[data-scroll=chat] .cintro')); i++) { await page.$eval('[data-scroll=chat]', (e) => { e.scrollTop = 0; }); await Bun.sleep(150); } };
  await w.offline(true);
  await page.reload();
  await page.waitForSelector('.side .item', { timeout: 20000 });
  await openChat(chat![1]);
  await toStart();
  const alone = await shown();
  say(`bez spojenia ${alone.length} správ`);
  if (alone.join() !== first.join()) fail('bez spojenia sú správy v inom poradí, než v akom ich chat ukazoval zo servera');
  await w.offline(false);

  // Without a copy the same messages come from the server by pages, newest first: the chat reads the same, also where
  // two messages were sent at the same time (the pretend chat has such pairs).
  await page.evaluate(() => new Promise<void>((done, no) => {
    const req = indexedDB.open('weft-offline', 1);
    req.onerror = () => no(new Error('kópia sa nedá otvoriť'));
    req.onsuccess = () => {
      const tx = req.result.transaction('kv', 'readwrite');
      tx.objectStore('kv').clear();
      tx.oncomplete = () => done();
      tx.onerror = () => no(new Error('kópia sa nedá zmazať'));
    };
  }));
  asked.length = 0;
  await page.reload();
  await page.waitForSelector('.side .item', { timeout: 60000 });
  await openChat(chat![1]);
  await toStart();
  const paged = await shown();
  say(`po stránkach zo servera ${paged.length} správ, pýtal sa ${asked.length}×`);
  if (!asked.includes('homeserver')) fail('kontrola nestránkovala staršie správy zo servera');
  if (paged.join() !== first.join()) fail('staršie správy stránkované zo servera sú v inom poradí, než v akom prišli');
}
