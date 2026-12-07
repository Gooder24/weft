import { fail, until, type Weft } from './weft.ts';

export default async function ({ page, openChat, texts }: Weft) {
  await openChat('Výlet na Kriváň');
  if (!(await texts('[data-scroll=chat] [data-event]')).some((m) => m.includes('čelovku'))) fail('chat sa otvorí bez svojich správ');
  await page.type('.ccompose textarea', 'Beriem aj termosku');
  await page.keyboard.press('Enter');
  await until(page, () => [...document.querySelectorAll('[data-scroll=chat] [data-event]')].some((e) => (e as HTMLElement).innerText.includes('Beriem aj termosku')),
    'odoslaná správa sa v chate neukáže');
}
