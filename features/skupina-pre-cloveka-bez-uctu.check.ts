import { fail, until, type Weft } from './weft.ts';

type Ev = { type: string; sender: string; content: Record<string, unknown> };
const ME = '@you:demo.localhost', GROUP = '!krivan:demo.localhost', COPY = '!group1:demo.localhost';

export default async function ({ page, base, openChat, texts }: Weft) {
  const get = async <T>(path: string) => (await (await fetch(`${base}${path}`)).json()) as T;
  const say = (chat: string, who: string, text: string, answer = '') => get(`/_demo/say?chat=${encodeURIComponent(chat)}&who=${who}&text=${encodeURIComponent(text)}&answer=${encodeURIComponent(answer)}`);
  /** The texts sent in Karchi's name into a room. */
  const sent = async (room: string) => (await get<{ timeline?: Ev[] }>(`/_demo/room?id=${encodeURIComponent(room)}`)).timeline
    ?.filter((e) => e.sender === ME && e.type === 'm.room.message').map((e) => String(e.content.body)) ?? [];
  const waitSent = async (room: string, words: string, what: string) => {
    for (let i = 0; i < 60; i++) { if ((await sent(room)).some((x) => x.includes(words))) return; await Bun.sleep(100); }
    fail(`${what}; prišlo: ${(await sent(room)).join(' | ') || 'nič'}`);
  };
  const click = async (sel: string, words: string) => {
    const hit = await page.evaluate((s, w) => { const el = [...document.querySelectorAll<HTMLElement>(s)].find((e) => e.innerText.includes(w)); el?.click(); return !!el; }, sel, words);
    if (!hit) fail(`nie je tu „${words}“`);
  };
  const shot = (name: string) => page.screenshot({ path: `features/out/skupina-pre-cloveka-bez-uctu-${name}.png` });
  const asked: string[] = [];
  page.on('dialog', (d) => { asked.push(d.message()); void d.accept().catch(() => {}); });

  // The group's picture, as a bridge sets it.
  const PICTURE = 'mxc://demo.localhost/av-tomas-m';
  const set = await page.evaluate(async (room, url) => (await fetch(`/_matrix/client/v3/rooms/${encodeURIComponent(room)}/state/m.room.avatar`,
    { method: 'PUT', headers: { authorization: `Bearer ${localStorage.getItem('ep_token')}` }, body: JSON.stringify({ url }) })).status, GROUP, PICTURE);
  if (set !== 200) fail(`skúšobný server fotku skupiny nevzal (${set})`);
  /** A reading window from now until `left` ms later (negative: it is over). */
  const readingWindow = (left: number) => page.evaluate(async (ms) => {
    const end = Date.now() + ms;
    await fetch('/_matrix/client/v3/user/me/account_data/sk.karchi.window', { method: 'PUT', headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('ep_token')}` },
      body: JSON.stringify({ day: new Date().toLocaleDateString('sv'), start: Math.min(Date.now(), end) - 500, end, used: 1, count: 3, minutes: 10 }) });
  }, left);
  await readingWindow(600_000);
  await until(page, () => !!document.querySelector('.sidehead .reveal.on'), 'okno na čítanie sa neotvorilo');
  await openChat('Výlet na Kriváň');
  await page.click('.chead .more');
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.mi')].some((e) => e.innerText.includes('Pridať niekoho bez účtu')), 'menu skupiny nemá „Pridať niekoho bez účtu…“');
  await shot('01-menu');
  await click('.mi', 'Pridať niekoho bez účtu');
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.cmd.mirror .res')].some((e) => e.innerText.includes('Marek Bielik')), 'v zozname nie je Marek z WhatsAppu');
  const list = await texts('.cmd.mirror .res');
  if (list.some((x) => x.endsWith('Messenger'))) fail(`ponúka ľudí zo siete skupiny: ${list.join(' | ')}`);
  await page.keyboard.type('marek');
  await shot('02-vyber');
  await page.keyboard.press('Enter');
  await until(page, () => !!document.querySelector('.cmd.mirror .mirrorintro'), 'po výbere sa neukázalo nastavenie');
  await click('.cmd.mirror .set-toggle', 'Môže písať do skupiny');
  await until(page, () => document.querySelector<HTMLElement>('.cmd.mirror')!.innerText.includes('začne sa menom: „Marek: …“'), 'zapnuté písanie nehovorí, ako to skupina uvidí');
  await shot('03-nastavenie');
  if ((await get<{ groups: unknown[] }>('/_demo/groups')).groups.length) fail('skupina vznikla pred potvrdením');
  await click('.cmd.mirror .chip.go', 'Vytvoriť skupinu');
  await until(page, () => !!document.querySelector('.mirrorhint')?.textContent?.includes('Marek Bielik'), 'pod menom skupiny nie je „Vidí aj: Marek Bielik“');
  if (!asked[0]?.includes('Výlet na Kriváň')) fail('skupina vznikla bez otázky');
  const { groups } = await get<{ groups: { net: string; name: { name: string }; avatar?: { url?: string }; participants: string[] }[] }>('/_demo/groups');
  if (groups.length !== 1 || groups[0]!.net !== 'whatsapp' || groups[0]!.name.name !== 'Výlet na Kriváň' || groups[0]!.participants.length !== 1) fail(`vzniklo iné: ${JSON.stringify(groups)}`);

  if (groups[0]!.avatar?.url !== PICTURE) fail(`nová skupina nemá fotku pôvodnej: ${JSON.stringify(groups[0]!.avatar)}`);

  await waitSent(COPY, 'toto je skupina Výlet na Kriváň z Messengera', 'v kópii nie je prvá správa');
  await waitSent(GROUP, 'Marek tu nemá účet', 'skupina sa nedozvedela, že ju číta Marek');

  // Peter writes; Marek answers in his copy. Karchi has another chat open: Peter's message stays unread through it.
  await openChat('Lucia');
  await say('krivan', 'peter', 'Ideme o šiestej?');
  await waitSent(COPY, 'Peter: Ideme o šiestej?', 'Petrova správa neprišla do kópie s jeho menom');
  await say(COPY, 'marek', 'Ja som za siedmu', 'Ideme o šiestej');
  await waitSent(GROUP, 'Marek: Ja som za siedmu', 'Marekova odpoveď neprišla do skupiny');
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.side .item')].some((e) => e.innerText.includes('Kriváň') && e.innerText.includes('Marek: Ja som za siedmu') && e.classList.contains('unread')),
    'riadok skupiny neukazuje Marekove slová alebo Petrova správa nie je neprečítaná');
  await say('krivan', 'zuzka', 'Beriem čaj');
  await waitSent(COPY, 'Zuzana: Beriem čaj', 'Zuzkina správa neprišla do kópie');
  await Bun.sleep(400); // the page's own sync of it
  const order = await texts('.side .item');
  const group = order.findIndex((x) => x.includes('Kriváň') && x.includes('Beriem čaj')), copy = order.findIndex((x) => x.includes('Kriváň') && x.includes('Ja som za siedmu') && !x.includes('Beriem'));
  if (group < 0 || copy < 0 || copy < group) fail(`kópia v inboxe skočila pred skupinu alebo ukazuje prenesené správy: ${order.slice(0, 5).join(' | ')}`);
  if ((await sent(COPY)).filter((x) => x.includes('Ideme o šiestej')).length !== 1) fail('Petrova správa prišla do kópie viackrát');

  await openChat('Beriem čaj');
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.msg.mirrored .mthread')].some((e) => e.innerText.includes('Marek cez teba')), 'pri Marekovej správe nie je „Marek cez teba“');
  await shot('04-skupina');
  await click('.side .item', 'Ja som za siedmu');
  await until(page, () => !!document.querySelector('.mirrorhint')?.textContent?.includes('Kópia skupiny') && [...document.querySelectorAll<HTMLElement>('.msg.mirrored')].some((e) => e.innerText.includes('Zuzana: Beriem čaj')), 'kópia nehovorí, čoho je kópia');
  await shot('05-kopia');

  // Writing off: what Marek writes stays in the copy.
  await click('.mirrorhint .ghost', 'Upraviť');
  await until(page, () => !!document.querySelector('.cmd.mirror .set-toggle'), 'Upraviť neotvorilo nastavenie kópie');
  await shot('06-sprava');
  await click('.cmd.mirror .set-toggle', 'Môže písať do skupiny');
  await waitSent(COPY, 'Do skupiny sa už odtiaľto písať nedá', 'kópia nepovedala, že sa písať nedá');
  await say(COPY, 'marek', 'Toto už len tebe');
  await say('krivan', 'peter', 'Tak o pol siedmej');
  await waitSent(COPY, 'Peter: Tak o pol siedmej', 'po vypnutí písania prestali chodiť správy');
  if ((await sent(GROUP)).some((x) => x.includes('Toto už len tebe'))) fail('s vypnutým písaním prišla Marekova správa do skupiny');

  // Outside a reading window what the group says waits in its copy too, though it goes out in Karchi's name.
  await readingWindow(-500);
  await until(page, () => !document.querySelector('.sidehead .reveal.on'), 'okno na čítanie neskončilo');
  await say('krivan', 'peter', 'Toto má čakať');
  await waitSent(COPY, 'Peter: Toto má čakať', 'mimo okna na čítanie prestali chodiť správy Marekovi');
  await until(page, () => !!document.querySelector('.held'), 'kópia mimo okna nehovorí, že správa čaká');
  if ((await page.evaluate(() => document.body.innerText)).includes('Toto má čakať')) fail('mimo okna na čítanie vidno v kópii, čo v skupine ešte čaká');
  await readingWindow(600_000);
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.msg.mirrored')].some((e) => e.innerText.includes('Toto má čakať')), 'v okne na čítanie sa správa v kópii neukázala');

  // Paused, then ended.
  await click('.cmd.mirror .set-toggle', 'Posielať správy');
  await until(page, () => document.querySelector<HTMLElement>('.cmd.mirror')!.innerText.includes('Pozastavené'), 'prenos sa nepozastavil');
  await Bun.sleep(300); // the service takes the change with its next sync
  await say('krivan', 'peter', 'Toto nech nejde');
  await Bun.sleep(700);
  if ((await sent(COPY)).some((x) => x.includes('Toto nech nejde'))) fail('pozastavená kópia dostala správu');
  await click('.cmd.mirror .danger', 'Skončiť');
  await waitSent(COPY, 'Skupina sa sem už neprenáša', 'kópia sa nerozlúčila');
  await until(page, () => !document.querySelector('.mirrorhint') && !document.querySelector('.cmd.mirror'), 'po skončení ostalo označenie kópie');
}
