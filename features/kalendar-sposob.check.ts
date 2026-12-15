import { fail, until, type Weft } from './weft.ts';

export default async function ({ page }: Weft) {
  await page.waitForSelector('.calnew', { timeout: 8000 }).catch(() => fail('kalendár nemá + Nová'));
  await page.click('.calnew');
  await page.waitForSelector('.caledit input[name=title]', { timeout: 5000 }).catch(() => fail('+ Nová neotvorí editor'));
  await page.type('.caledit input[name=title]', 'Porada so Zuzanou');
  // At 10:00, inside the hours the week draws whatever the time of the run.
  await page.click('[data-root=__calTime]');
  await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control');
  await page.keyboard.type('10:00');
  await page.keyboard.press('Tab');
  const how = await page.$('.caledit .calmode select');
  if (!how) fail('editor nemá pole Spôsob');
  await how!.select('video');
  await until(page, () => [...document.querySelectorAll('.caledit label')].some((l) => (l as HTMLElement).innerText.includes('Teams stretnutie')), 'pri videohovore editor neponúkne Teams stretnutie');
  await page.evaluate(() => [...document.querySelectorAll<HTMLLabelElement>('.caledit label')].find((l) => l.innerText.includes('Teams stretnutie'))!.querySelector('input')!.click());
  await page.$eval('.caledit', (f) => (f as HTMLFormElement).requestSubmit());
  await until(page, () => !document.querySelector('form.caledit'), 'Uložiť nezavrie editor (Teams stretnutie nevzniklo?)');
  await until(page, () => [...document.querySelectorAll('.calev')].some((e) => (e as HTMLElement).innerText.includes('Porada so Zuzanou')), 'uložená udalosť nie je v kalendári');
  await page.evaluate(() => ([...document.querySelectorAll<HTMLElement>('.calev')].find((e) => e.innerText.includes('Porada so Zuzanou'))!).click());
  await until(page, () => !!document.querySelector('.caldetail a.caljoin'), 'detail videohovoru nemá „Pripojiť sa“');
  const href = await page.$eval('.caldetail a.caljoin', (a) => (a as HTMLAnchorElement).href);
  if (!href.startsWith('https://teams.microsoft.com/')) fail(`„Pripojiť sa“ vedie na ${href}, nie na Teams stretnutie`);
  const rows = await page.$$eval('.caldetail .caldrow', (r) => r.map((x) => (x as HTMLElement).innerText));
  if (!rows.some((r) => r.includes('Videohovor'))) fail('detail neukazuje Spôsob: Videohovor');
}
