import { boxOf, fail, until, type Weft } from './weft.ts';

export default async function ({ page, base, key, openChat }: Weft) {
  await openChat('Jana Vargová');
  await until(page, () => document.querySelector<HTMLElement>('.mspres')?.innerText.trim() === 'na stretnutí', 'vedľa mena v Teams chate nestojí, že je človek na stretnutí');
  await page.screenshot({ path: 'features/out/teams-dostupnost-01.png' });
  await key('Control+,');
  await page.waitForSelector('.setnav [data-tab="accounts"]', { timeout: 8000 }).catch(() => fail('Ctrl+, neotvorí Nastavenia'));
  await page.$eval('.setnav [data-tab="accounts"]', (e) => (e as HTMLElement).click());
  await page.waitForSelector('[data-root="acct:teams"]', { timeout: 5000 }).catch(() => fail('v Účtoch nie je Teams'));
  await page.$eval('[data-root="acct:teams"]', (e) => (e as HTMLElement).click());
  const mine = 'select[aria-label="Môj stav v Teams"]';
  await page.waitForSelector(mine, { timeout: 8000 }).catch(() => fail('v Účty → Teams sa nedá nastaviť môj stav'));
  await page.select(mine, 'DoNotDisturb');
  for (let i = 0; ; i++) {
    const ops = await page.evaluate(async (u) => await (await fetch(u)).json() as { part?: string; status?: string }[], `${base}/_demo/mscal`);
    if (ops.some((o) => o.part === 'presence' && o.status === 'DoNotDisturb')) break;
    if (i > 50) fail('Teams sa nedozvie, že nechcem byť rušený');
    await Bun.sleep(100);
  }
  await until(page, () => document.querySelector<HTMLSelectElement>('select[aria-label="Môj stav v Teams"]')?.value === 'DoNotDisturb', 'vybraný stav v Nastaveniach neostane');
  await boxOf(page, mine);
}
