import { fail, until, type Weft } from './weft.ts';

export default async function ({ page, key, texts }: Weft) {
  // The Maily row is there only in a reading window (an earlier check may have ended it): one from a moment ago.
  await page.evaluate(async () => {
    const now = Date.now();
    await fetch('/_matrix/client/v3/user/me/account_data/sk.karchi.window', { method: 'PUT', headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('ep_token')}` },
      body: JSON.stringify({ day: new Date().toLocaleDateString('sv'), start: now - 1000, end: now + 3600e3, used: 1, count: 3, minutes: 60 }) });
  });
  await page.waitForSelector('.mailbtn', { timeout: 10000 }).catch(() => fail('nad inboxom nie je riadok Maily'));
  await page.$eval('.mailbtn', (e) => (e as HTMLElement).click());
  await page.waitForSelector('[data-key="sender:novinky@komponenty.example"]', { timeout: 8000 }).catch(() => fail('v Maily nie je odosielateľ E-shop Komponenty'));
  await page.$eval('[data-key="sender:novinky@komponenty.example"]', (e) => (e as HTMLElement).click());
  await key('n');
  await until(page, () => !document.querySelector('[data-key="sender:novinky@komponenty.example"]'), 'N neodložil odosielateľa: ostal v Maily');
  const note = (await texts('.mailflash')).join(' ');
  if (!note.includes('odhlási') || !note.includes('do koša') || !note.includes('aj staré')) fail(`správa po Nechcem nepovie, že sa Weft odhlási a maily pôjdu do koša: ${note}`);
  await page.waitForSelector('[data-key="sender:kniznica@mesto.example"]', { timeout: 8000 }).catch(() => fail('v Maily nie je Mestská knižnica'));
  await page.$eval('[data-key="sender:kniznica@mesto.example"]', (e) => (e as HTMLElement).click());
  await key('o');
  await until(page, () => !document.querySelector('.mailunsub') && !document.querySelector('[data-key="sender:kniznica@mesto.example"]'), 'O už nie je Nechcem: otvorilo okno alebo nechalo odosielateľa');
  await key('Escape');
  await key('Control+,');
  // Settings → Účty → Maily, a page of its own.
  await page.waitForSelector('.setnav [data-tab="accounts"]', { timeout: 5000 }).catch(() => fail('Ctrl+, neotvorí Nastavenia'));
  await page.$eval('.setnav [data-tab="accounts"]', (e) => (e as HTMLElement).click());
  await page.waitForSelector('[data-root="page:mail"]', { timeout: 5000 }).catch(() => fail('Nastavenia → Účty nemajú Maily'));
  await page.$eval('[data-root="page:mail"]', (e) => (e as HTMLElement).click());
  await page.waitForSelector('.mailset .chip[data-f="hide"]', { timeout: 5000 }).catch(() => fail('v Nastaveniach → Maily nie je filter Nechcem'));
  // A sender who writes through a discussion list: Nechcem here, by N on its row.
  await page.$eval('.mailset .srow[data-addr="studijne@skola.example"]', (e) => (e as HTMLElement).click()).catch(() => fail('v Nastaveniach → Maily nie je Študijné oddelenie'));
  await key('n');
  await page.$eval('.mailset .chip[data-f="hide"]', (e) => (e as HTMLElement).click());
  await until(page, () => [...document.querySelectorAll('.mailset .srow .strash')].filter((e) => !(e as HTMLElement).innerText.startsWith('odhlásenie o chvíľu')).length >= 3, 'pri Nechcem odosielateľoch nie je riadok, ako odhlásenie dopadlo');
  const lines = await texts('.mailset .srow .strash');
  if (!lines.some((t) => t.startsWith('odhlásené mailom') && t.includes('kôš'))) fail(`pri E-shope nie je „odhlásené mailom … kôš“: ${lines.join(' | ')}`);
  if (!lines.some((t) => t.startsWith('odhlásiť sa dá len na ich stránke'))) fail(`pri knižnici nie je, že sa dá odhlásiť len na ich stránke: ${lines.join(' | ')}`);
  if (!lines.some((t) => t.startsWith('skupina oznamy: Weft z nej sám neodíde'))) fail(`pri skupine nie je, že z nej Weft sám neodíde: ${lines.join(' | ')}`);
  await page.$eval('.mailset .srow[data-addr="studijne@skola.example"]', (e) => (e as HTMLElement).click());
  await page.evaluate(() => new Promise((r) => setTimeout(r, 300)));
  const acts = await texts('.mailset .srowwrap.on .sacts button span');
  if (!acts.includes('Odísť zo skupiny')) fail(`pri skupine nie je tlačidlo Odísť zo skupiny: ${acts.join(' | ')}`);
}
