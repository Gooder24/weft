import { fail, until, type Weft } from './weft.ts';

const box = '.ccompose textarea';

export default async function ({ page, openChat, key }: Weft) {
  await openChat('Výlet na Kriváň');
  const value = () => page.$eval(box, (b) => (b as HTMLTextAreaElement).value);

  // An empty box after sending: Ctrl+Z still edits the last message.
  await page.type(box, 'Beriem aj termosku');
  await page.keyboard.press('Enter');
  await until(page, () => [...document.querySelectorAll('[data-scroll=chat] [data-event]')].some((e) => (e as HTMLElement).innerText.includes('Beriem aj termosku')),
    'odoslaná správa sa v chate neukáže');
  await key('Control+z');
  await until(page, () => (document.querySelector('.ccompose textarea') as HTMLTextAreaElement).value === 'Beriem aj termosku',
    'Ctrl+Z v prázdnom poli po odoslaní neotvorí úpravu poslednej správy');
  await key('Escape');
  await until(page, () => (document.querySelector('.ccompose textarea') as HTMLTextAreaElement).value === '', 'Esc neskončí úpravu správy');

  // Text deleted by hand comes back with Ctrl+Z, instead of opening the last message.
  await page.focus(box);
  await page.type(box, 'Prídem o piatej');
  await key('Control+Shift+Backspace');
  if ((await value()) !== '') fail(`Ctrl+Shift+Backspace pole nevymaže („${await value()}“)`);
  await key('Control+z');
  await until(page, () => (document.querySelector('.ccompose textarea') as HTMLTextAreaElement).value === 'Prídem o piatej',
    'Ctrl+Z nevráti text zmazaný Ctrl+Shift+Backspace');
}
