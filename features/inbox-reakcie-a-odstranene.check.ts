import { fail, until, type Weft } from './weft.ts';

// „Kurz kreslenia“ of the pretend server: Karchi read Dano's „Ja nie, požičiam si“, then Dano sent a message and
// deleted it (the server still counts it unread) and Jana reacted 👍 to Karchi's „Ja hej, mám dva“.
const NAME = 'Kurz kreslenia';
const READ = 'Ja nie, požičiam si';

export default async function ({ page, key }: Weft) {
  const row = () => page.evaluate((name) => {
    const e = [...document.querySelectorAll<HTMLElement>('.side .item')].find((x) => x.innerText.includes(name));
    return e ? { text: e.innerText.replace(/\s+/g, ' '), unread: e.classList.contains('unread') } : null;
  }, NAME);
  const account = (type: string, content?: unknown) => page.evaluate(async (type, content) => {
    const url = `/_matrix/client/v3/user/${encodeURIComponent(localStorage.getItem('ep_user')!)}/account_data/${type}`;
    const res = await fetch(url, { method: content === undefined ? 'GET' : 'PUT', headers: { Authorization: `Bearer ${localStorage.getItem('ep_token')}`, 'Content-Type': 'application/json' }, body: content === undefined ? undefined : JSON.stringify(content) });
    return res.json();
  }, type, content);
  const plain = async (where: string) => {
    await until(page, () => [...document.querySelectorAll<HTMLElement>('.side .item')].some((x) => x.innerText.includes('Kurz kreslenia') && x.innerText.includes('Ja nie, požičiam si')),
      `${where}: riadok ${NAME} neukazuje poslednú správu, ktorá ostala („${READ}“)`);
    const r = (await row())!;
    if (/odstránená|reakcia/.test(r.text)) fail(`${where}: riadok ukazuje reakciu alebo odstránenú správu, hoci to je vypnuté: ${r.text}`);
    if (r.unread) fail(`${where}: odstránená správa nechala chat ${NAME} neprečítaný`);
  };

  await until(page, () => !!document.querySelector('.side .item'), 'inbox je prázdny');
  await plain('Predvolene');

  // Settings → Správy → Inbox: reactions and deleted messages in the inbox.
  const toggle = async () => {
    await key('Control+,');
    await until(page, () => [...document.querySelectorAll('.setpane label')].some((l) => (l as HTMLElement).innerText.includes('Ukázať v inboxe aj reakcie')),
      'v Nastaveniach → Správy nie je „Ukázať v inboxe aj reakcie a odstránené správy“');
    await page.evaluate(() => ([...document.querySelectorAll('.setpane label')].find((l) => (l as HTMLElement).innerText.includes('Ukázať v inboxe aj reakcie'))!.querySelector('input') as HTMLInputElement).click());
    await key('Control+,');
  };
  await toggle();
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.side .item')].some((x) => x.innerText.includes('Kurz kreslenia') && x.innerText.includes('reakcia 👍 na „Ja hej, mám dva“')),
    `zapnuté: riadok ${NAME} neukáže „Jana: reakcia 👍 na „Ja hej, mám dva““`);
  if (!(await row())!.unread) fail(`zapnuté: odstránená správa nespraví chat ${NAME} neprečítaným`);
  await toggle();
  await plain('Znova vypnuté');

  // The window closed before Dano's deleted message and Jana's reaction: both wait, and the chat is not unread
  // (it stayed unread for good: the server counts the deleted message and no receipt passes what waits).
  // Weft takes only a window that starts later than the one it has: this one „starts“ now and ended 40 minutes ago.
  const window = await account('sk.karchi.window') as { start: number; end: number };
  try {
    const now = Date.now();
    await account('sk.karchi.window', { ...window, start: now, end: now - 40 * 60_000 });
    await until(page, () => !document.querySelector('.sidehead .reveal.on'), 'okno na čítanie sa nezavrelo');
    await Bun.sleep(300);
    await plain('Zatvorené okno');
  } finally {
    // Back as it was (an earlier check may have ended it), again with a later start.
    const open = window.start <= Date.now() && Date.now() < window.end;
    await account('sk.karchi.window', { ...window, start: Date.now() + 1 });
    if (open) await until(page, () => !!document.querySelector('.sidehead .reveal.on'), 'okno na čítanie sa znova neotvorilo');
  }
}
