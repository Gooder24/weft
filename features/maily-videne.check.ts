import { fail, until, type Weft } from './weft.ts';

export default async function ({ page, key }: Weft) {
  const put = (type: string, content: unknown) => page.evaluate(async (t, c) => {
    await fetch(`/_matrix/client/v3/user/me/account_data/${t}`, { method: 'PUT', headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('ep_token')}` }, body: JSON.stringify(c) });
  }, type, content);
  const get = (type: string) => page.evaluate(async (t) => {
    const r = await fetch(`/_matrix/client/v3/user/me/account_data/${t}`, { headers: { authorization: `Bearer ${localStorage.getItem('ep_token')}` } });
    return r.ok ? r.json() : {};
  }, type);
  const arrive = () => page.evaluate(() => fetch('/_archive/test/arrive', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cid: 'kurz' }) }));
  const has = () => [...document.querySelectorAll<HTMLElement>('.sidelist .item')].some((e) => e.innerText.includes('Fotky z kurzu'));
  const hasNot = () => document.querySelectorAll('.sidelist').length > 0 && ![...document.querySelectorAll<HTMLElement>('.sidelist .item')].some((e) => e.innerText.includes('Fotky z kurzu'));
  const boxIs = (name: string) => page.waitForFunction((n) => (document.querySelector<HTMLElement>('.sidehead .boxname b')?.innerText || '') === n, { timeout: 8000 }, name).catch(() => fail(`zoznam nie je „${name}“`));
  const windowFrom = (start: number, end: number) => put('sk.karchi.window', { day: new Date().toLocaleDateString('sv'), start, end, used: 1, count: 3, minutes: 60 });
  const rules = await get('sk.karchi.mail.senders'), seen = await get('sk.karchi.mail.seen'), inbox = await get('sk.karchi.inbox');

  // No window runs; Martin's mail comes and is opened from „Všetky maily“ (Ctrl+é).
  const past = Date.now() - 500;
  await windowFrom(past - 500, past);
  await put('sk.karchi.mail.senders', { ...rules, 'martin.novotny@example.com': { kind: 'want', since: 0, after: 0 } });
  await until(page, () => !document.querySelector('.sidehead .reveal.on'), 'okno na čítanie neskončilo');
  await arrive();
  await key('Control+0');
  await boxIs('Všetky maily');
  await until(page, has, 'vo Všetkých mailoch nie je Martinov mail', 30000);
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.sidelist .item')].find((e) => e.innerText.includes('Fotky z kurzu'))!.click());
  await until(page, () => (document.querySelector<HTMLElement>('.detail')?.innerText || '').includes('Fotky z kurzu'), 'mail sa neotvoril');
  await page.evaluate(() => new Promise((r) => setTimeout(r, 800))); // his mark is saved a moment later
  await key('Escape');
  if (await page.evaluate(() => (document.querySelector<HTMLElement>('.sidehead .boxname b')?.innerText || '') !== 'Inbox')) await key('Control+0');
  await boxIs('Inbox');

  // A window starts: the mail was seen, so it is not there, nor among the read chats (Ctrl+Shift+S).
  await windowFrom(Date.now() - 1000, Date.now() + 3600e3);
  await page.waitForSelector('.sidehead .reveal.on, .mailbtn', { timeout: 10000 }).catch(() => fail('okno na čítanie nezačalo'));
  if (!(await page.evaluate(hasNot))) fail('mail otvorený mimo okna je v inboxe znova ako nový');
  for (const what of ['prvom', 'druhom']) { // once the unread ones only, once all of them
    if (!(await page.evaluate(hasNot))) fail('videný mail je v inboxe medzi prečítanými chatmi');
    if (await page.evaluate(() => document.querySelector<HTMLElement>('.sidehead')!.innerText.includes('Všetky'))) await page.screenshot({ path: 'features/out/maily-videne-inbox.png' });
    const n = await page.evaluate(() => document.querySelector<HTMLElement>('.sidehead')!.innerText.includes('Všetky'));
    await key('Control+Shift+S');
    await page.waitForFunction((was) => document.querySelector<HTMLElement>('.sidehead')!.innerText.includes('Všetky') !== was, { timeout: 8000 }, n).catch(() => fail(`Ctrl+Shift+S po ${what} stlačení nič neprepne`));
  }

  // A newer mail of his is new again.
  await arrive();
  await key('Control+0'); // reads the archive's list again at once
  await boxIs('Všetky maily');
  await key('Control+0');
  await boxIs('Inbox');
  await until(page, has, 'nový Martinov mail v inboxe nie je', 15000);

  // Videné for every sender in Maily: nothing is left to say over the inbox.
  await page.waitForSelector('.mailbtn', { timeout: 8000 }).catch(() => fail('nad inboxom nie je riadok Maily, hoci čakajú nové maily'));
  await page.$eval('.mailbtn', (e) => (e as HTMLElement).click());
  await page.waitForSelector('.mailsender', { timeout: 8000 }).catch(() => fail('Maily nemajú odosielateľov'));
  for (let i = 0; i < 12 && (await page.$('.mailsender')); i++) {
    await key('Control+E');
    await page.evaluate(() => new Promise((r) => setTimeout(r, 250)));
  }
  await until(page, () => !document.querySelector('.mailsender'), 'Videné nenechalo Maily prázdne');
  await key('Escape');
  await boxIs('Inbox');
  await until(page, () => !document.querySelector('.mailbtn'), 'všetko je videné, no riadok Maily nad inboxom ostal');
  await page.screenshot({ path: 'features/out/maily-videne-vsetko.png' });

  await put('sk.karchi.mail.senders', rules);
  await put('sk.karchi.mail.seen', seen);
  await put('sk.karchi.inbox', inbox);
}
