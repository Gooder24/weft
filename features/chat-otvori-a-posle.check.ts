import { readingWindow } from './pomoc.ts';
import { fail, until, type Weft } from './weft.ts';

export default async function ({ page, base, openChat, texts }: Weft) {
  await openChat('Výlet na Kriváň');
  if (!(await texts('[data-scroll=chat] [data-event]')).some((m) => m.includes('čelovku'))) fail('chat sa otvorí bez svojich správ');
  // The list of people opens over the field while he writes: the field keeps the keys, the marked name goes into it.
  const box = '.ccompose textarea', text = () => page.$eval(box, (e) => (e as HTMLTextAreaElement).value);
  await page.type(box, 'Ahoj @');
  await page.waitForSelector('.ccompose .mentions .res + .res', { timeout: 5000 }).catch(() => fail('po „@“ sa neukážu ľudia chatu'));
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  if (!/^Ahoj @\S.* $/.test(await text())) fail(`↓ a Enter v zozname ľudí nevložia meno, v poli je „${await text()}“`);
  await page.keyboard.type('Beriem');
  await fetch(`${base}/_demo/say?chat=krivan&who=peter&text=Idem`); // drawn between his letters: they stay in their place
  await Bun.sleep(700);
  await page.keyboard.type(' aj termosku');
  if (!(await text()).endsWith(' Beriem aj termosku')) fail(`za menom sa nedá písať ďalej, v poli je „${await text()}“`);
  await page.keyboard.press('Enter');
  await until(page, () => [...document.querySelectorAll('[data-scroll=chat] [data-event]')].some((e) => (e as HTMLElement).innerText.includes('Beriem aj termosku')),
    'odoslaná správa sa v chate neukáže');

  // Long messages have a height only once they are drawn: the chat stays on the newest one as they come and when it opens.
  await readingWindow(page, 600_000);
  const long = (n: number) => `Dlhá správa ${n}\n${'riadok\n'.repeat(18)}`;
  const atEnd = async (n: number, when: string) => {
    await page.waitForFunction((n) => [...document.querySelectorAll('[data-scroll=chat] [data-event]')].at(-1)?.textContent?.includes(`Dlhá správa ${n}`), { timeout: 8000 }, n)
      .catch(() => fail(`${when} nie je posledná v chate dlhá správa ${n}`));
    await Bun.sleep(400);
    const away = await page.$eval('[data-scroll=chat]', (e) => Math.round(e.scrollHeight - e.scrollTop - e.clientHeight));
    if (away > 2) fail(`${when} chat nie je na konci, chýba ${away} px`);
  };
  for (let n = 1; n <= 9; n++) {
    await fetch(`${base}/_demo/say?chat=krivan&who=peter&text=${encodeURIComponent(long(n))}`);
    if (n % 3 === 0) await atEnd(n, `keď prišla ${n}. dlhá správa,`);
  }
  await openChat('Kurz kreslenia');
  await page.reload();
  await until(page, () => document.querySelectorAll('.side .item').length > 3, 'po obnovení sa neukázal inbox');
  await openChat('Výlet na Kriváň');
  await atEnd(9, 'po otvorení');
}
