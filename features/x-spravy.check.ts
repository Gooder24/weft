import { boxOf, fail, until, type Weft } from './weft.ts';

// X direct messages through mautrix-twitter: the pretend server's chat „Jakub Dev“ (m.bridge protocol „twitter“) and the
// X login @ty_demo under /_bridges/twitter/.
export default async function ({ page, openChat, key }: Weft) {
  const shot = (name: string) => page.screenshot({ path: `features/out/x-spravy-${name}.png` });
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.side .item')].some((e) => e.innerText.includes('Jakub Dev')
    && !!e.querySelector('img[src*="x.svg"]')), 'X chat „Jakub Dev“ nie je v inboxe so značkou X');
  await openChat('Jakub Dev');
  await page.waitForSelector('.ccompose textarea', { timeout: 5000 }).catch(() => fail('v X chate nie je políčko na správu'));
  await page.focus('.ccompose textarea');
  await page.keyboard.type('odkaz pošlem zajtra');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => [...document.querySelectorAll('.msg.mine')].some((e) => e.textContent!.includes('odkaz pošlem zajtra') && !!e.querySelector('.mstate.untold')),
    { timeout: 8000 }).catch(() => fail('správa v X chate neodišla so značkou ✓? (sieť, ktorá viac nehovorí)'));
  await shot('01-chat');

  await key('Control+,');
  await page.waitForSelector('.setnav [data-tab="accounts"]', { timeout: 8000 }).catch(() => fail('Ctrl+, neotvorí Nastavenia'));
  await page.$eval('.setnav [data-tab="accounts"]', (e) => (e as HTMLElement).click());
  await page.waitForSelector('[data-root="acct:x"]', { timeout: 5000 }).catch(() => fail('v Účtoch nie je X'));
  const row = await page.$eval('[data-root="acct:x"]', (e) => (e as HTMLElement).innerText);
  if (!/^X/.test(row.trim()) || !row.includes('@ty_demo')) fail(`riadok X v Účtoch: „${row.replace(/\s+/g, ' ')}“`);
  await boxOf(page, '[data-root="acct:x"]'); // in sight for the picture
  await shot('02-ucty');
}
