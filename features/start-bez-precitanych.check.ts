import { fail, until, type Weft } from './weft.ts';

const COPY = `new Promise((ok) => { const r = indexedDB.open('weft-offline', 1); r.onerror = () => ok(0); r.onupgradeneeded = () => r.transaction.abort();
  r.onsuccess = () => { try { const g = r.result.transaction('kv').objectStore('kv').get('snapshot'); g.onsuccess = () => { r.result.close(); ok(g.result?.at || 0); }; g.onerror = () => ok(0); } catch { r.result.close(); ok(0); } }; })`;
const names = () => [...document.querySelectorAll<HTMLElement>('.side .item.unread')].map((e) => e.querySelector<HTMLElement>('.who > span')!.innerText);

export default async function ({ page, base, key, openChat, offline }: Weft) {
  // From every start on: what the list showed, from its first frame, and asus's slow answer while `slow` is set.
  await page.evaluateOnNewDocument(() => {
    const w = window as unknown as { shown: Set<string>; waited: boolean };
    w.shown = new Set(); w.waited = false;
    const look = () => {
      for (const e of document.querySelectorAll<HTMLElement>('.side .item.unread .who > span:first-child')) w.shown.add(e.innerText);
      if (document.querySelector<HTMLElement>('.side .sidelist .empty')?.innerText.includes('Sťahujem')) w.waited = true;
    };
    new MutationObserver(look).observe(document, { childList: true, subtree: true, attributes: true });
    const real = window.fetch;
    window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (sessionStorage.getItem('slow') && /\/sync\?/.test(String(input))) { sessionStorage.removeItem('slow'); await new Promise((r) => setTimeout(r, 2500)); }
      if (sessionStorage.getItem('ended') && /account\/whoami/.test(String(input))) { // the session ended while the copy already shows
        sessionStorage.removeItem('ended');
        while (!document.querySelector('.side .sidelist')) await new Promise((r) => setTimeout(r, 50));
        return Response.json({ errcode: 'M_UNKNOWN_TOKEN' }, { status: 401 });
      }
      if (sessionStorage.getItem('unsent') && /\/receipt\/m\.read\//.test(String(input))) throw new TypeError('disconnected');
      return real(input, init);
    }) as typeof fetch;
  });
  await page.evaluate(() => localStorage.setItem('ep_show_all', '0'));
  await page.reload();
  await until(page, () => document.querySelectorAll('.side .item.unread').length > 5, 'v inboxe nie sú neprečítané chaty');
  const demo = async (what: string, q: Record<string, string>) => { await Bun.sleep(10); await fetch(`${base}/_demo/${what}?${new URLSearchParams(q)}`); };
  // More than the copy holds of a chat (about 80), so that the first one is not in it.
  const flood = async (first: string) => { for (const text of [first, ...Array.from({ length: 90 }, (_, i) => `Vezmi si dáždnik, ${i + 1}. raz.`)]) await demo('say', { chat: 'hermes', who: 'hermes', text }); };
  await flood('Zajtra prší.');
  const copied = async () => {
    const started = await page.evaluate(() => Date.now());
    for (let i = 0; !((await page.evaluate(COPY)) as number > started - 1000); i++) { if (i > 120) fail('Weft si do 30 s neuložil kópiu inboxu'); await Bun.sleep(250); }
  };
  await copied();
  await page.bringToFront();
  const before = await page.evaluate(names);
  const archived = before[before.indexOf('Hermes') + 1]!; // the one after it opens next; Hermes stays for later
  await openChat(archived);
  await key('Control+E'); // the next chat opens by itself, so it is read
  await Bun.sleep(400);
  const still = await page.evaluate(names);
  const read = before.find((n) => n !== archived && !still.includes(n));
  if (!read) return fail('po archivovaní sa neotvoril a neprečítal ďalší chat');
  // A chat of one network (a merged person's has two rooms to read).
  const phone = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.side .item.unread')].find((e) => e.dataset.key!.startsWith('!') && !e.innerText.includes('Hermes'))!.querySelector<HTMLElement>('.who > span')!.innerText);
  const rest = still.filter((n) => n !== phone && n !== 'Hermes');
  // Read on the phone: the receipt reaches asus, not through this window.
  await page.evaluate(async (name) => {
    const row = [...document.querySelectorAll<HTMLElement>('.side .item')].find((e) => e.innerText.includes(name))!;
    const auth = { authorization: `Bearer ${localStorage.getItem('ep_token')}`, 'content-type': 'application/json' };
    const room = row.dataset.key!;
    const sync = await fetch('/_matrix/client/v3/sync?timeout=0', { headers: auth }).then((r) => r.json()) as { rooms: { join: Record<string, { timeline: { events: { event_id: string }[] } }> } };
    const last = sync.rooms.join[room]!.timeline.events.at(-1)!.event_id;
    await fetch(`/_matrix/client/v3/rooms/${encodeURIComponent(room)}/receipt/m.read/${encodeURIComponent(last)}`, { method: 'POST', headers: auth, body: '{}' });
  }, phone);
  await Bun.sleep(400);

  // Closed at once and started again, asus slow.
  await page.evaluate(() => sessionStorage.setItem('slow', '1'));
  await page.reload();
  await page.waitForSelector('.side .sidelist', { timeout: 10000 });
  await until(page, () => (window as unknown as { waited: boolean }).waited, 'kým asus neodpovedal, inbox nepovedal „Sťahujem správy…“');
  await page.screenshot({ path: 'features/out/start-bez-precitanych-cakanie.png' });
  await until(page, () => document.querySelectorAll('.side .item.unread').length > 2, 'po odpovedi asusu neprišli neprečítané chaty', 15000);
  await Bun.sleep(500);
  let shown = await page.evaluate(() => [...(window as unknown as { shown: Set<string> }).shown]);
  for (const [n, what] of [[read, 'prečítaný'], [archived, 'archivovaný'], [phone, 'na mobile prečítaný']] as const) if (shown.includes(n)) fail(`po spustení sa ukázal ${what} chat ${n}`);
  for (const n of rest) if (!shown.includes(n)) fail(`po spustení chýba neprečítaný chat ${n}`);

  // Read and closed at once, then started without asus: the copy shows, without that chat.
  const [second, ...left] = rest as [string, ...string[]];
  const third = 'Hermes'; // asus has no receipt of his there yet
  await openChat(second);
  await Bun.sleep(300);
  await offline(true);
  await page.reload();
  await until(page, () => document.querySelectorAll('.side .item.unread').length > 1, 'bez siete inbox neukáže neprečítané chaty z kópie', 20000);
  shown = await page.evaluate(() => [...(window as unknown as { shown: Set<string> }).shown]);
  for (const n of [read, archived, second]) if (shown.includes(n)) fail(`po spustení bez siete sa ukázal už prečítaný chat ${n}`);
  if (!shown.includes(third)) fail(`bez siete chýba neprečítaný chat ${third}`);
  // Read without a network, closed, and started with it: its receipt goes out then.
  await openChat(third);
  await Bun.sleep(300);
  await page.goto('about:blank');
  await demo('seen', { chat: 'hermes', text: 'Zajtra prší.' }); // the phone tells of an older message later
  await offline(false);
  await page.goto(`${base}/`);
  await until(page, () => document.querySelectorAll('.side .item.unread').length > 0, 'po návrate siete neprišli neprečítané chaty', 20000);
  await Bun.sleep(1500);
  const now = await page.evaluate(names);
  if (now.includes(third)) fail(`chat ${third} prečítaný bez siete je po spustení so sieťou znova neprečítaný`);
  for (const n of left) if (!now.includes(n)) fail(`po návrate siete chýba neprečítaný chat ${n}`);

  // The same once more, but messages came after what was read here and its receipt does not get through: they are unread.
  await flood('Kedy prídeš?');
  await copied();
  await offline(true);
  await openChat(third);
  await page.evaluate(() => sessionStorage.setItem('unsent', '1'));
  await page.goto('about:blank');
  for (const text of ['Čakám ťa o šiestej.', 'Alebo radšej o siedmej?']) await demo('say', { chat: 'hermes', who: 'hermes', text });
  await demo('seen', { chat: 'hermes', text: 'Kedy prídeš?' });
  await offline(false);
  await page.goto(`${base}/`);
  await until(page, () => document.querySelectorAll('.side .item.unread').length > 0, 'po návrate siete neprišli neprečítané chaty', 20000);
  await Bun.sleep(1500);
  if (!(await page.evaluate(names)).includes(third)) fail(`správy, ktoré prišli do chatu ${third} po prečítaní bez siete, nie sú neprečítané`);
  await page.evaluate(() => sessionStorage.removeItem('unsent'));

  // Archived and closed at once, another chat archived on the phone meanwhile: both stay archived.
  const [mine, theirs] = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.side .item.unread')].filter((e) => e.dataset.key!.startsWith('!')).map((e) => [e.dataset.key!, e.querySelector<HTMLElement>('.who > span')!.innerText])) as [[string, string], [string, string]];
  const auth = await page.evaluate(() => ({ authorization: `Bearer ${localStorage.getItem('ep_token')}`, 'content-type': 'application/json' }));
  const url = `${base}/_matrix/client/v3/user/me/account_data/sk.karchi.inbox`;
  await openChat(mine[1]);
  await key('Control+E');
  await page.goto('about:blank');
  const inbox = await fetch(url, { headers: auth }).then((r) => (r.ok ? r.json() : {})) as Record<string, unknown>;
  if (inbox[mine[0]]) fail('kontrola zavrela Weft neskoro, archivovanie už odišlo'); // the case is a window closed before it
  await fetch(url, { method: 'PUT', headers: auth, body: JSON.stringify({ ...inbox, [theirs[0]]: { done: Date.now() } }) });
  await page.goto(`${base}/`);
  await page.waitForSelector('.side .sidelist', { timeout: 10000 });
  await Bun.sleep(2500);
  const after = await fetch(url, { headers: auth }).then((r) => r.json()) as Record<string, { done?: number }>;
  if (!after[mine[0]]?.done) fail(`archivovanie ${mine[1]} tesne pred zavretím sa stratilo`);
  if (!after[theirs[0]]?.done) fail(`archivovanie ${theirs[1]} na mobile sa pri štarte prepísalo`);

  // Signed out by asus right after the copy showed, and signed in again in the same window: every chat comes, not only what is new.
  await page.evaluate(() => localStorage.setItem('ep_show_all', '1'));
  await page.reload();
  await until(page, () => document.querySelectorAll('.side .item').length > 15, 'v inboxe nie sú všetky chaty', 15000);
  const all = await page.$$eval('.side .item', (l) => l.length);
  await copied();
  await page.evaluate(() => sessionStorage.setItem('ended', '1'));
  // EduPage had more news meanwhile than one answer of the server brings.
  await page.goto('about:blank');
  const news = ['Zber papiera', 'Plavecký kurz', 'Školský ples'];
  for (const text of news) await demo('say', { chat: 'edupage', who: 'teacher', text });
  await demo('paged', { n: '1' });
  await page.goto(base);
  await page.waitForSelector('input[name=password]', { timeout: 10000 }).catch(() => fail('po skončení relácie sa neukázalo prihlásenie'));
  await page.evaluate(() => localStorage.setItem('ep_show_all', '1'));
  await page.type('input[name=user]', 'you');
  await page.type('input[name=password]', 'x');
  await page.keyboard.press('Enter');
  await page.waitForFunction((n) => document.querySelectorAll('.side .item').length >= n, { timeout: 15000 }, all)
    .catch(async () => fail(`po novom prihlásení je v inboxe ${await page.$$eval('.side .item', (l) => l.length)} chatov z ${all}`));
  await page.waitForFunction((want) => { const side = document.querySelector<HTMLElement>('.side')!.innerText; return want.every((x) => side.includes(x)); }, { timeout: 8000 }, news)
    .catch(() => fail('po novom prihlásení chýbajú staršie správy z EduPage'));
}
