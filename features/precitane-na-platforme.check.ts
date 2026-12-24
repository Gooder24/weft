import { fail, type Weft } from './weft.ts';

export default async function ({ page, base, key, openChat }: Weft) {
  // A moment apart: two messages of one millisecond are read together, like an album.
  const demo = async (what: string, q: Record<string, string>) => (await Bun.sleep(10), await fetch(`${base}/_demo/${what}?${new URLSearchParams(q)}`)).json() as Promise<Record<string, unknown>>;
  /** What the inbox says of a chat: 0 read, else how many are unread (a dot is 1). */
  const unread = (name: string) => page.evaluate((n) => {
    const row = [...document.querySelectorAll<HTMLElement>('.side .item')].find((e) => e.querySelector<HTMLElement>('.who > span')?.innerText === n);
    return row ? (row.classList.contains('unread') ? Number(row.querySelector<HTMLElement>('b.count')?.innerText || 1) : 0) : -1;
  }, name);
  const expect = async (name: string, n: number, when: string) => {
    let is = -1;
    for (let i = 0; i < 40; i++) { if ((is = await unread(name)) === n) break; await Bun.sleep(100); }
    if (is !== n) return fail(`${when}: ${name} má mať neprečítané ${n}, ukazuje ${is < 0 ? 'že v inboxe nie je' : is}`);
    await Bun.sleep(300); // and it stays so
    if ((is = await unread(name)) !== n) fail(`${when}: ${name} má mať neprečítané ${n}, po chvíli ukazuje ${is}`);
  };
  const seen = async (chat: string, text: string) => { if (!(await demo('seen', { chat, text })).taken) fail(`falošný server neprijal prečítanie po „${text}“`); };
  const account = (type: string, content: unknown) => page.evaluate(async ([t, c]) => (await fetch(`/_matrix/client/v3/user/me/account_data/${t}`, { method: 'PUT',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('ep_token')}` }, body: c })).status, [type, JSON.stringify(content)] as const);
  // The open chat reads itself, so the ones checked here are closed; read chats stay in the list.
  await page.evaluate(() => localStorage.setItem('ep_show_all', '1'));
  await page.reload();
  await page.waitForSelector('.side .item', { timeout: 10000 });
  const group = 'Výlet na Kriváň';
  await openChat(group);
  await Bun.sleep(500);
  await openChat('Rodina');

  // Three messages, read on the phone up to the first, then the second, then all.
  for (const text of ['Berieme aj stan?', 'Alebo chatu?', 'Rozhodnite dnes.']) await demo('say', { chat: 'krivan', who: 'peter', text });
  await expect(group, 3, 'po troch správach');
  await seen('krivan', 'Berieme aj stan?');
  await expect(group, 2, 'na mobile prečítaná prvá z troch');
  await page.screenshot({ path: 'features/out/precitane-na-platforme-cast.png' });
  await demo('say', { chat: 'krivan', who: 'zuzka', text: 'Som za chatu.' });
  await expect(group, 3, 'prišla ďalšia po tej prečítanej na mobile');
  await Bun.sleep(1000);
  await page.reload();
  await page.waitForSelector('.side .item', { timeout: 10000 });
  await expect(group, 3, 'po novom spustení');
  await seen('krivan', 'Som za chatu.');
  await expect(group, 0, 'na mobile prečítané všetko');
  // Older data of the network never brings it back.
  if ((await demo('seen', { chat: 'krivan', text: 'Berieme aj stan?' })).taken) fail('falošný server prijal staršie prečítanie');
  await expect(group, 0, 'po staršom údaji zo siete');

  // Weft closed for long: a real homeserver brings only the newest messages, the one he read up to is before them.
  await page.goto('about:blank');
  for (const text of ['Vlak ide o ôsmej.', 'Alebo až o deviatej.', 'Kúpim lístky.']) await demo('say', { chat: 'krivan', who: 'peter', text });
  await seen('krivan', 'Vlak ide o ôsmej.');
  await demo('edit', { text: 'Super, beriem jednu', to: 'Super, beriem dve' }); // his own edit of an old message reads nothing
  await demo('paged', { n: '3' });
  await page.goto(base);
  await page.waitForSelector('.side .item', { timeout: 10000 });
  await expect(group, 2, 'zatvorený Weft, na mobile prečítaná prvá z troch');
  await demo('paged', { n: '0' });
  await seen('krivan', 'Kúpim lístky.');
  await expect(group, 0, 'na mobile dočítané');
  // … and one more came after he read there: the server counts only that one. Opened, the chat goes back for the first
  // one he did not read.
  await page.goto('about:blank');
  for (const text of ['Zoberiem čaj.', 'Kto berie mapu?', 'Mapu mám.', 'A čelovky?']) await demo('say', { chat: 'krivan', who: 'peter', text });
  await seen('krivan', 'Zoberiem čaj.');
  await demo('say', { chat: 'krivan', who: 'zuzka', text: 'Čelovky mám.' });
  await demo('paged', { n: '3' });
  await page.goto(base);
  await page.waitForSelector('.side .item', { timeout: 10000 });
  await expect(group, 3, 'na mobile prečítaná prvá z piatich, posledná prišla potom');
  await openChat(group);
  await page.waitForFunction(() => {
    let el = document.querySelector('.cnew')?.nextElementSibling;
    while (el && !el.textContent?.trim()) el = el.nextElementSibling;
    return el?.textContent?.includes('Kto berie mapu?');
  }, { timeout: 8000 }).catch(() => fail('čiara „Nové správy“ nestojí nad prvou správou, ktorú na mobile nečítal'));
  await demo('paged', { n: '0' });
  await openChat('Rodina');
  await expect(group, 0, 'po otvorení');

  // His own „neprečítané“ is his: reading elsewhere does not take it off.
  await openChat(group);
  await page.waitForFunction((n) => document.querySelector('.side .item.sel .who > span')?.textContent === n, { timeout: 8000 }, group).catch(() => fail(`${group} sa neotvoril`));
  await Bun.sleep(300);
  await key('Control+Shift+U');
  await expect(group, 1, 'označené ako neprečítané');
  await openChat('Rodina');
  await demo('say', { chat: 'krivan', who: 'peter', text: 'Tak chata.' });
  await Bun.sleep(300);
  await seen('krivan', 'Tak chata.');
  await expect(group, 1, 'označené ako neprečítané a novšia prečítaná na mobile');

  // EduPage says only which important messages he confirmed there; a later answer is news again.
  const school = (n: number, when: string) => page.waitForFunction((want) => [...document.querySelectorAll<HTMLElement>('.side .item.unread')].filter((e) => /Súhlas s exkurziou|Doplnenie k exkurzii/.test(e.textContent || '')).length === want,
    { timeout: 8000 }, n).catch(() => fail(`${when}: správa z EduPage má byť ${n ? 'neprečítaná' : 'prečítaná'}`));
  const said = (await demo('say', { chat: 'edupage', who: 'teacher', text: 'Súhlas s exkurziou' })).said;
  await school(1, 'po správe z EduPage');
  await account('sk.karchi.edupage.read', { messages: [said] });
  await school(0, 'potvrdená v EduPage');
  await demo('say', { chat: 'edupage', who: 'teacher', text: 'Doplnenie k exkurzii', answer: 'Súhlas s exkurziou' });
  await school(1, 'nová odpoveď po potvrdení');

  // One person on two networks is one row: each network says its own.
  const person = 'Tomáš Hruška';
  await openChat(person);
  await Bun.sleep(500);
  await openChat('Rodina');
  await expect(person, 0, 'po otvorení');
  const rooms = await page.evaluate(async () => {
    const s = await fetch('/_matrix/client/v3/sync?timeout=0', { headers: { authorization: `Bearer ${localStorage.getItem('ep_token')}` } }).then((r) => r.json()) as { rooms: { join: Record<string, { state: { events: { type: string; state_key: string }[] } }> } };
    return Object.entries(s.rooms.join).filter(([, r]) => r.state.events.filter((e) => e.type === 'm.room.member').length === 2)
      .flatMap(([id, r]) => { const who = r.state.events.find((e) => e.type === 'm.room.member' && /facebook_100001|whatsapp_421900111222/.test(e.state_key)); return who ? [[id, who.state_key] as const] : []; });
  });
  if (rooms.length !== 2) return fail(`${person} nie je na dvoch sieťach (${rooms.length})`);
  for (const [chat, who] of rooms) await demo('say', { chat, who, text: `Ahoj z ${who.includes('facebook') ? 'Messengera' : 'WhatsAppu'}` });
  await expect(person, 2, 'správa z každej siete');
  await seen(rooms[0]![0], 'Ahoj z');
  await expect(person, 1, 'na mobile prečítaná jedna sieť');
  await seen(rooms[1]![0], 'Ahoj z');
  await expect(person, 0, 'na mobile prečítané obe siete');

  // Messages that wait for a reading window: what he read on the phone is read in it, the newer one is not.
  await openChat('Lucia');
  await Bun.sleep(500);
  await openChat('Rodina');
  const lucia = 'Lucia Králiková';
  await expect(lucia, 0, 'po otvorení');
  const day = new Date().toLocaleDateString('sv');
  const win = (start: number, end: number) => account('sk.karchi.window', { day, start, end, used: 1, count: 3, minutes: 10 });
  const closed = Date.now();
  if (await win(closed - 1000, closed) !== 200) fail('okno sa nedalo skončiť');
  await page.waitForFunction(() => !document.querySelector('.sidehead .reveal.on'), { timeout: 8000 }).catch(() => fail('okno na čítanie neskončilo'));
  await demo('say', { chat: 'lucia', who: 'lucia', text: 'Máš tie poznámky?' });
  await demo('say', { chat: 'lucia', who: 'lucia', text: 'Netreba, už ich mám.' });
  await seen('lucia', 'Máš tie poznámky?');
  await expect(lucia, 0, 'správy čakajú na okno');
  if (await win(Date.now(), Date.now() + 10 * 60e3) !== 200) fail('okno sa nedalo otvoriť');
  await expect(lucia, 1, 'v ďalšom okne');
}
