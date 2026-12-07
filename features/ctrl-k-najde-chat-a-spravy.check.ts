import { fail, until, type Weft } from './weft.ts';

export default async function ({ page, key }: Weft) {
  await key('Control+k');
  await page.waitForSelector('.cmdinput', { timeout: 5000 }).catch(() => fail('Ctrl+K neotvorí hľadanie'));
  await page.type('.cmdinput', 'kriv');
  await until(page, () => (document.querySelector('.cmd') as HTMLElement | null)?.innerText.includes('Výlet na Kriváň') ?? false, 'Ctrl+K nenájde chat Výlet na Kriváň');
  const text = await page.$eval('.cmd', (e) => (e as HTMLElement).innerText);
  if (!/Správy/.test(text)) fail('Ctrl+K neukáže časť Správy so správou, v ktorej je slovo');
}
