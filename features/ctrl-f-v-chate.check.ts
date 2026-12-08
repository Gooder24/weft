import { fail, until, type Weft } from './weft.ts';

export default async function ({ page, key, openChat }: Weft) {
  await openChat('Výlet na Kriváň');
  await key('Control+f');
  await Bun.sleep(400);
  const field = await page.evaluate(() => {
    const a = document.activeElement as HTMLElement | null;
    return a && /^(INPUT|TEXTAREA)$/.test(a.tagName) && !a.matches('.cmdinput, .ccompose textarea') ? 'ok' : a?.className || a?.tagName || 'nič';
  });
  if (field !== 'ok') fail(`Ctrl+F v chate neotvorí hľadanie v chate (fokus: ${field})`);
  await page.keyboard.type('čelovku');
  await until(page, () => [...document.querySelectorAll('[data-scroll=chat] mark')].some((m) => (m as HTMLElement).innerText.toLowerCase().includes('čelovku')),
    'slovo „čelovku“ nie je v chate zvýraznené');
  await key('Escape');
  await until(page, () => !document.querySelector('.chatfind') && !!document.activeElement?.matches('.ccompose textarea'),
    'Esc nezavrie hľadanie v chate a nevráti kurzor do poľa správy');
}
