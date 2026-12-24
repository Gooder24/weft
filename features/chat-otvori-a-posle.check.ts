import { fail, until, type Weft } from './weft.ts';

export default async function ({ page, openChat, texts }: Weft) {
  await openChat('Výlet na Kriváň');
  if (!(await texts('[data-scroll=chat] [data-event]')).some((m) => m.includes('čelovku'))) fail('chat sa otvorí bez svojich správ');
  // The list of people opens over the field while he writes: the field keeps the keys, the marked name goes into it.
  const box = '.ccompose textarea', text = () => page.$eval(box, (e) => (e as HTMLTextAreaElement).value);
  await page.type(box, 'Ahoj @');
  await page.waitForSelector('.ccompose .mentions .res + .res', { timeout: 5000 }).catch(() => fail('po „@“ sa neukážu ľudia chatu'));
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  if (!/^Ahoj @\S.* $/.test(await text())) fail(`↓ a Enter v zozname ľudí nevložia meno, v poli je „${await text()}“`);
  await page.keyboard.type('Beriem aj termosku');
  if (!(await text()).endsWith(' Beriem aj termosku')) fail(`za menom sa nedá písať ďalej, v poli je „${await text()}“`);
  await page.keyboard.press('Enter');
  await until(page, () => [...document.querySelectorAll('[data-scroll=chat] [data-event]')].some((e) => (e as HTMLElement).innerText.includes('Beriem aj termosku')),
    'odoslaná správa sa v chate neukáže');
}
