import { fail, until, type Weft } from './weft.ts';

// The two mail threads by their subjects, as their inbox rows show them.
const CODE = 'Overenie prihlásenia';
const KURZ = 'Fotky z kurzu';
const inInbox = (subject: string) => [...document.querySelectorAll<HTMLElement>('.sidelist .item')].some((e) => e.innerText.includes(subject));

export default async function ({ page, key }: Weft) {
  const put = (type: string, content: unknown) => page.evaluate(async (t, c) => {
    const r = await fetch(`/_matrix/client/v3/user/me/account_data/${t}`, { method: 'PUT', headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('ep_token')}` }, body: JSON.stringify(c) });
    return r.status;
  }, type, content);
  const get = (type: string) => page.evaluate(async (t) => {
    const r = await fetch(`/_matrix/client/v3/user/me/account_data/${t}`, { headers: { authorization: `Bearer ${localStorage.getItem('ep_token')}` } });
    return r.ok ? r.json() : {};
  }, type);
  // A reading window runs (an earlier check may have ended it): from a moment ago, for an hour.
  const now = Date.now();
  await put('sk.karchi.window', { day: new Date().toLocaleDateString('sv'), start: now - 1000, end: now + 3600e3, used: 1, count: 3, minutes: 60 });
  // Chcem for Martin and for the account that sends codes (as Maily's C writes it, counting from the start).
  const rules = await get('sk.karchi.mail.senders');
  const seen = await get('sk.karchi.mail.seen'); // opening Maily below makes its first sender seen: put back at the end
  await put('sk.karchi.mail.senders', { ...rules, 'martin.novotny@example.com': { kind: 'want', since: 0, after: 0 }, 'no-reply@ucet.example': { kind: 'want', since: 0, after: 0 } });
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.sidelist .item')].some((e) => e.innerText.includes('Fotky z kurzu')), 'v okne nie je Martinov mail (Chcem) v inboxe', 10000);
  if (await page.evaluate(inInbox, CODE)) fail('mail s overovacím kódom je v inboxe, hoci ho Labs nepustili');

  // Settings → Labs lets code mails in.
  await key('Control+,');
  await page.waitForSelector('.setnav [data-tab="labs"]', { timeout: 5000 }).catch(() => fail('Nastavenia nemajú Labs'));
  await page.$eval('.setnav [data-tab="labs"]', (e) => (e as HTMLElement).click());
  await page.waitForSelector('[data-root="labs:codes"]', { timeout: 5000 }).catch(() => fail('Labs nemajú „Ukázať maily s kódom aj v inboxe“'));
  await page.$eval('[data-root="labs:codes"]', (e) => (e as HTMLElement).click());
  await key('Escape');
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.sidelist .item')].some((e) => e.innerText.includes('Overenie prihlásenia')), 'po zapnutí v Labs mail s kódom do inboxu nepríde');

  // The window ends; then the code account's mail comes again, newer than its end: it waits.
  const end = Date.now() - 500;
  await put('sk.karchi.window', { day: new Date().toLocaleDateString('sv'), start: end - 500, end, used: 1, count: 3, minutes: 60 });
  await until(page, () => !document.querySelector('.sidehead .reveal.on'), 'okno na čítanie neskončilo');
  await page.evaluate(() => fetch('/_archive/test/arrive', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cid: 'overenie' }) }));
  // Maily reads the archive's list again: open it and go back.
  await page.click('.mailbtn');
  await page.waitForSelector('.side .item.mailsender, .side .empty', { timeout: 8000 }).catch(() => fail('Maily sa neotvorili'));
  await key('Escape');
  await page.waitForSelector('.mailbtn', { timeout: 5000 }).catch(() => fail('Esc z Maily nevráti inbox'));
  await until(page, () => ![...document.querySelectorAll<HTMLElement>('.sidelist .item')].some((e) => e.innerText.includes('Overenie prihlásenia')), 'nový mail mimo okna je v inboxe', 30000);
  if (!(await page.evaluate(inInbox, KURZ))) fail('Martinov mail z času okna z inboxu zmizol');
  const note = await page.$eval('.mailbtn small', (e) => (e as HTMLElement).innerText).catch(() => '');
  if (!note.includes('Ctrl+é')) fail(`riadok Maily mimo okna neukazuje „Ctrl+é všetky maily“, ale „${note}“`);
  await page.screenshot({ path: 'features/out/maily-v-okne-mimo.png' });

  // Ctrl+é (Ctrl+0 by position on a Slovak keyboard): every mail, unfiltered, also with Labs off: the code mail, the
  // waiting one, a sender nobody decided on. Again: back to the inbox.
  const labsNow = await get('sk.karchi.labs');
  await put('sk.karchi.labs', { ...labsNow, codes: undefined });
  await key('Control+0');
  await until(page, () => (document.querySelector<HTMLElement>('.sidehead .boxname b')?.innerText || '') === 'Všetky maily', 'Ctrl+é neotvorí „Všetky maily“');
  const rows = () => [...document.querySelectorAll<HTMLElement>('.sidelist .item')].map((e) => e.innerText);
  await until(page, () => ['Overenie prihlásenia', 'Fotky z kurzu', 'Zľava 20 %'].every((t) => [...document.querySelectorAll<HTMLElement>('.sidelist .item')].some((e) => e.innerText.includes(t))),
    'Všetky maily neukážu každý mail (s kódom, čakajúci, od nerozhodnutého odosielateľa)');
  if ((await page.evaluate(rows)).some((r) => r.includes('Kurz kreslenia'))) fail('vo Všetkých mailoch je aj chat, nie len maily');
  await page.screenshot({ path: 'features/out/maily-v-okne-ctrl-e.png' });
  await key('Control+0');
  await until(page, () => !!document.querySelector('.mailbtn') && ![...document.querySelectorAll<HTMLElement>('.sidelist .item')].some((e) => e.innerText.includes('Overenie prihlásenia')),
    'druhé Ctrl+é nevráti inbox (bez mailu s kódom)');

  // The way back for the run's later checks: Labs off, the rules as they were.
  const labs = await get('sk.karchi.labs');
  await put('sk.karchi.labs', { ...labs, codes: undefined });
  await put('sk.karchi.mail.senders', rules);
  await put('sk.karchi.mail.seen', seen);
}
