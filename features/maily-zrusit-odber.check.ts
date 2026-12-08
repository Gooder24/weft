import { fail, until, type Weft } from './weft.ts';

export default async function ({ page, key, texts }: Weft) {
  await page.waitForSelector('.mailbtn', { timeout: 10000 }).catch(() => fail('nad inboxom nie je riadok Maily'));
  await page.click('.mailbtn');
  await page.waitForSelector('[data-key="sender:novinky@komponenty.example"]', { timeout: 8000 }).catch(() => fail('v Maily nie je odosielateľ E-shop Komponenty'));
  await page.click('[data-key="sender:novinky@komponenty.example"]');
  await key('o');
  await page.waitForSelector('.mailunsub [data-focus="mu:go"]:not([disabled])', { timeout: 8000 }).catch(() => fail('O neotvorí okno Zrušiť odber'));
  const how = (await texts('.mailunsub .muhow')).join(' ');
  if (!how.includes('Odhlásenie mailom') || !how.includes('do koša')) fail(`okno nepovie, ako sa odhlásim a že maily pôjdu do koša: ${how}`);
  await key('Escape');
  await until(page, () => !document.querySelector('.mailunsub') && !!document.querySelector('[data-key="sender:novinky@komponenty.example"]'), 'Esc v okne Zrušiť odber niečo rozhodol alebo okno nezavrel');
  await key('o');
  await page.waitForSelector('.mailunsub [data-focus="mu:go"]:not([disabled])', { timeout: 8000 }).catch(() => fail('O druhýkrát neotvorí okno'));
  await key('Enter');
  await until(page, () => !document.querySelector('[data-key="sender:novinky@komponenty.example"]'), 'Enter nezruší odber: odosielateľ ostal v Maily');
  const note = (await texts('.mailflash')).join(' ');
  if (!note.includes('odber zrušený')) fail(`po Enter nie je správa „odber zrušený“: ${note}`);
}
