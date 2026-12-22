import type { Page } from 'puppeteer-core';
import { clickText, fail, until, type Weft } from './weft.ts';

export default async function ({ page, key }: Weft) {
  await page.waitForSelector('.calnew', { timeout: 8000 });
  await page.waitForFunction(() => [...document.querySelectorAll<HTMLElement>('.calev')].some((e) => e.innerText.includes('Porada tímu')), { timeout: 8000 }).catch(() => fail('Teams kalendár nie je v kalendári'));
  await page.click('.calnew');
  await page.waitForSelector('.caledit input[name=title]', { timeout: 5000 }).catch(() => fail('+ Nová neotvorí editor'));
  await page.type('.caledit input[name=title]', 'Porada k projektu');
  const teams = await page.$$eval('.caledit select[aria-label="Kalendár"] option', (o) => (o.find((x) => x.textContent === 'Teams kalendár') as HTMLOptionElement | undefined)?.value);
  await page.select('.caledit select[aria-label="Kalendár"]', teams ?? fail('nová udalosť sa nedá dať do Teams kalendára'));
  await page.waitForSelector('[data-root=__calPeople]', { timeout: 5000 }).catch(() => fail('pri Teams kalendári sa nedá nikto pozvať'));
  await time(page, '10:00');

  // A name is enough: the company's people come under the box, Enter takes the marked one.
  await page.type('[data-root=__calPeople]', 'varg');
  await until(page, () => document.querySelectorAll('.mswho li').length === 2, 'pri písaní mena Weft neponúkne ľudí z firmy');
  if (!(await page.$eval('.mswho', (e) => (e as HTMLElement).innerText)).includes('vargova@skola.example.org')) fail('pri ponúknutom človeku nie je adresa');
  await page.keyboard.press('Enter');
  await until(page, () => document.querySelector<HTMLInputElement>('[data-root=__calPeople]')!.value === 'vargova@skola.example.org, ' && !document.querySelector('.mswho'), 'Enter nevyberie ponúknutého človeka');

  // She is taken 9–12, so Weft says so and offers when both can.
  const row = (who: string, says: string) => page.waitForFunction((w, s) => [...document.querySelectorAll<HTMLElement>('.msfree-row')].some((e) => e.innerText.includes(w) && e.querySelector('b')?.textContent === s), { timeout: 8000 }, who, says)
    .catch(() => fail(`pri „${who}“ nestojí „${says}“`));
  await row('Jana Vargová', 'nemá čas');
  await until(page, () => !!document.querySelector('.msfree-offer button'), 'Weft neponúkne čas, keď môžu všetci');
  await page.type('[data-root=__calPeople]', 'eva@example.org');
  await row('eva@example.org', 'nevidno');
  await page.$eval('.msfree', (e) => e.scrollIntoView({ block: 'center' }));
  await page.screenshot({ path: 'features/out/kalendar-volno-kolegov-01.png' });
  await clickText(page, '.msfree-offer button', '');
  await row('Jana Vargová', 'má čas');
  await row('Ty', 'má čas');
  if (await page.$eval('[data-root=__calTime]', (e) => (e as HTMLInputElement).value) === '10:00') fail('ponúknutý čas sa do udalosti nedostal');
  await page.screenshot({ path: 'features/out/kalendar-volno-kolegov-02.png' });
  await clickText(page, '.caledit button', 'Zrušiť');

  // A new mail's Komu names the same people.
  await key('Control+j');
  await page.keyboard.type('Nový mail');
  await until(page, () => [...document.querySelectorAll('button')].some((e) => e.innerText.trim() === 'Nový mail'), 'Ctrl+J nepozná Nový mail');
  await page.keyboard.press('Enter');
  await page.waitForSelector('[data-root="mail:to"]', { timeout: 5000 }).catch(() => fail('nový mail sa neotvorí'));
  await page.type('[data-root="mail:to"]', 'jana v');
  await until(page, () => !!document.querySelector('.mswho li'), 'Komu v novom maile neponúkne ľudí z firmy');
  await page.screenshot({ path: 'features/out/kalendar-volno-kolegov-03.png' });
  await page.keyboard.press('Enter');
  await until(page, () => document.querySelector<HTMLInputElement>('[data-root="mail:to"]')!.value.startsWith('vargova@skola.example.org'), 'Enter v Komu nevyberie človeka');
}

async function time(page: Page, hm: string) {
  await page.click('[data-root=__calTime]');
  await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control');
  await page.keyboard.type(hm);
  await page.keyboard.press('Tab');
}
