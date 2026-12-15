import { fail, until, type Weft } from './weft.ts';

// The pretend server keeps a link „Konzultácia“ (slug demokonzult, video with Teams) and Eva's request that waits.
export default async function ({ page, base, key }: Weft) {
  // The visitor's page: free times only, a booking that waits.
  const visitor = await page.browser().newPage();
  try {
    await visitor.goto(`${base}/_calendar/book/demokonzult`);
    await visitor.waitForSelector('.slot', { timeout: 8000 }).catch(() => fail('stránka rezervácie neukáže ani jeden voľný čas'));
    const title = await visitor.$eval('h1', (e) => (e as HTMLElement).innerText);
    if (!title.includes('Konzultácia')) fail(`stránka rezervácie má nadpis „${title}“`);
    await visitor.click('.slot');
    await visitor.type('input[name=name]', 'Peter Skúšobný');
    await visitor.type('input[name=contact]', 'peter@example.org');
    await visitor.click('form.who button[type=submit]');
    await visitor.waitForSelector('.status.pending', { timeout: 8000 }).catch(() => fail('po rezervácii návštevník nevidí „Čaká na potvrdenie“'));
  } finally {
    await visitor.close();
  }

  // The request that waits is in the calendar, dashed.
  await until(page, () => [...document.querySelectorAll('.calev.booking')].some((e) => (e as HTMLElement).innerText.includes('Eva Nová')), 'čakajúca rezervácia Evy nie je v kalendári');

  // Settings → Kalendár: the link and the requests; Potvrdiť makes the Teams meeting and puts the event in.
  await key('Control+,');
  await page.waitForSelector('.setnav [data-tab="calendar"]', { timeout: 8000 }).catch(() => fail('Ctrl+, neotvorí Nastavenia'));
  await page.$eval('.setnav [data-tab="calendar"]', (e) => (e as HTMLElement).click());
  await until(page, () => [...document.querySelectorAll('.booktype')].some((e) => (e as HTMLElement).innerText.includes('Konzultácia')), 'v Nastaveniach → Kalendár nie je odkaz Konzultácia');
  await until(page, () => [...document.querySelectorAll('.bookreq')].some((e) => (e as HTMLElement).innerText.includes('Eva Nová')), 'v Nastaveniach nečaká rezervácia Evy');
  await page.$eval('[data-focus="book-yes:demoreq"]', (e) => (e as HTMLElement).click());
  await until(page, () => ![...document.querySelectorAll('.bookreq')].some((e) => (e as HTMLElement).innerText.includes('Eva Nová')), 'Potvrdiť nechá Evinu rezerváciu čakať');
  const doc = await page.evaluate(async () => (await (await fetch('/_calendar/doc', { headers: { Authorization: 'Bearer demo-token' } })).json()) as { doc: { calendars: { events: Record<string, unknown>[] }[] } });
  const ev = doc.doc.calendars.flatMap((c) => c.events).find((e) => e.uid === 'book-demoreq');
  if (!ev) fail('potvrdená rezervácia nie je v kalendári');
  if (ev!.title !== 'Konzultácia: Eva Nová') fail(`potvrdená udalosť sa volá „${ev!.title}“`);
  if (!String(ev!.joinUrl || '').startsWith('https://teams.microsoft.com/')) fail('potvrdený videohovor nemá odkaz na Teams stretnutie');
  if (ev!.mode !== 'video') fail('potvrdená udalosť nemá spôsob Videohovor');
}
