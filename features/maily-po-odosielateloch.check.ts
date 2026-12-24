import { readingWindow } from './pomoc.ts';
import { fail, until, type Weft } from './weft.ts';

export default async function ({ page, key, texts }: Weft) {
  // The Maily row is there only in a reading window (an earlier check may have ended it): one from a moment ago.
  await readingWindow(page, 3600e3);
  await page.waitForSelector('.mailbtn', { timeout: 10000 }).catch(() => fail('nad inboxom nie je riadok Maily'));
  await page.click('.mailbtn');
  await page.waitForSelector('.side .item.mailsender', { timeout: 8000 }).catch(() => fail('Maily neukážu odosielateľov'));
  const first = (await texts('.side .item.mailsender.sel .who span'))[0];
  if (!first) fail('v Maily nie je vybraný žiadny odosielateľ');
  await key('c');
  await page.waitForFunction((name) => ![...document.querySelectorAll('.side .item.mailsender .who span')].some((e) => (e as HTMLElement).innerText.trim() === name),
    { timeout: 8000 }, first!).catch(() => fail(`C (Chcem) nechá odosielateľa ${first} v zozname Maily`));
  await key('Escape');
  await until(page, () => !document.querySelector('.side .item.mailsender'), 'Esc z Maily nevráti inbox');
}
