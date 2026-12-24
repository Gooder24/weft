import { fail, until, type Weft } from './weft.ts';

export default async function ({ page, key }: Weft) {
  await key('Control+k');
  await page.waitForSelector('.cmdinput', { timeout: 5000 }).catch(() => fail('Ctrl+K neotvorí hľadanie'));
  await page.type('.cmdinput', 'kriv');
  await until(page, () => (document.querySelector('.cmd') as HTMLElement | null)?.innerText.includes('Výlet na Kriváň') ?? false, 'Ctrl+K nenájde chat Výlet na Kriváň');
  const text = await page.$eval('.cmd', (e) => (e as HTMLElement).innerText);
  if (!/Správy/.test(text)) fail('Ctrl+K neukáže časť Správy so správou, v ktorej je slovo');
  // The list is always the one of what the field says: also for a letter deleted and typed again, and for Enter right after typing.
  const recent = () => document.querySelector('.cmd .results')?.textContent?.includes('Nedávne') ?? false;
  const typed = () => !!document.querySelector('.cmd .results .res') && !document.querySelector('.cmd .results')!.textContent!.includes('Nedávne');
  for (let i = 0; i < 4; i++) await key('Backspace');
  await until(page, recent, 'prázdne hľadanie neukáže nedávne chaty');
  await page.keyboard.type('k');
  await until(page, typed, 'jedno písmeno nič nenájde');
  await key('Backspace');
  await until(page, recent, 'po zmazaní písmena sa nevrátia nedávne chaty');
  await page.keyboard.type('k');
  await until(page, typed, 'zmazané a znova napísané písmeno ukazuje nedávne chaty, nie výsledky');
  await page.keyboard.type('riv');
  await key('Enter');
  await until(page, () => document.querySelector('.ctitle b')?.textContent === 'Výlet na Kriváň', 'Enter hneď po napísaní otvorí iný chat');
  // Opened this way and left at once, a chat marked as unread is read.
  const unread = () => [...document.querySelectorAll('.side .item.unread')].some((e) => e.textContent!.includes('Výlet na Kriváň'));
  await page.waitForFunction(`!(${unread})()`, { timeout: 5000 }).catch(() => fail('otvorený chat ostal v zozname neprečítaný')); // else the keys mark it as read
  await key('Control+Shift+U');
  await until(page, unread, 'chat sa neoznačil ako neprečítaný');
  await key('Control+k');
  await page.keyboard.type('kriv');
  await until(page, typed, 'Ctrl+K druhý raz nič nenašlo');
  await Bun.sleep(1000); // no news waits, so the chat is drawn before the list
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('.ctitle b')?.textContent === 'Výlet na Kriváň', { polling: 'mutation' });
  await page.keyboard.press('Escape');
  await Bun.sleep(1500);
  if (await page.evaluate(unread)) fail('chat otvorený cez Ctrl+K a hneď zavretý ostal neprečítaný');
}
