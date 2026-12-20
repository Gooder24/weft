import { boxOf, fail, until, type Weft } from './weft.ts';

// Telegram messages through mautrix-telegram: the pretend server's chat „Miro Kráľ“ (m.bridge protocol „telegram“)
// and the Telegram login +421 900 111 222 under /_bridges/telegram/ (QR + phone login flows).
export default async function ({ page, openChat, key }: Weft) {
  const shot = (name: string) => page.screenshot({ path: `features/out/telegram-spravy-${name}.png` });
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.side .item')].some((e) => e.innerText.includes('Miro Kráľ')
    && !!e.querySelector('img[src*="telegram.svg"]')), 'Telegram chat „Miro Kráľ“ nie je v inboxe so značkou Telegramu');
  await openChat('Miro Kráľ');
  await page.waitForSelector('.ccompose textarea', { timeout: 5000 }).catch(() => fail('v Telegram chate nie je políčko na správu'));
  await page.focus('.ccompose textarea');
  await page.keyboard.type('stretneme sa o piatej');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => [...document.querySelectorAll('.msg.mine')].some((e) => e.textContent!.includes('stretneme sa o piatej') && !!e.querySelector('.mstate.sent')),
    { timeout: 8000 }).catch(() => fail('správa v Telegram chate neodišla so značkou ✓'));
  await shot('01-chat');

  await key('Control+,');
  await page.waitForSelector('.setnav [data-tab="accounts"]', { timeout: 8000 }).catch(() => fail('Ctrl+, neotvorí Nastavenia'));
  await page.$eval('.setnav [data-tab="accounts"]', (e) => (e as HTMLElement).click());
  await page.waitForSelector('[data-root="acct:telegram"]', { timeout: 5000 }).catch(() => fail('v Účtoch nie je Telegram'));
  const row = await page.$eval('[data-root="acct:telegram"]', (e) => (e as HTMLElement).innerText);
  if (!/^Telegram/.test(row.trim()) || !row.includes('+421 900 111 222')) fail(`riadok Telegram v Účtoch: „${row.replace(/\s+/g, ' ')}“`);
  await boxOf(page, '[data-root="acct:telegram"]');
  await shot('02-ucty');

  await page.$eval('[data-root="acct:telegram"]', (e) => (e as HTMLElement).click());
  await page.waitForSelector('[data-key="sub:telegram"] button.primary', { timeout: 5000 }).catch(() => fail('rozbalený Telegram nemá tlačidlo na pridanie účtu'));
  await page.$eval('[data-key="sub:telegram"] button.primary', (e) => (e as HTMLElement).click());
  await page.waitForSelector('img.qr', { timeout: 8000 }).catch(() => fail('prihlásenie Telegramu neukázalo QR kód'));
  const qrText = await page.$eval('.form.inpanel', (e) => (e as HTMLElement).innerText);
  if (!qrText.includes('Link Desktop Device')) fail(`QR krok Telegramu nemá návod pre Telegram: „${qrText.replace(/\s+/g, ' ')}“`);
  await shot('03-qr');

  const phoneBtn = await page.evaluate(() => {
    const b = [...document.querySelectorAll<HTMLButtonElement>('.form.inpanel button')].find((x) => x.innerText.includes('telefónne číslo'));
    if (b) b.click();
    return !!b;
  });
  if (!phoneBtn) fail('pri QR kóde Telegramu chýba prepnutie na telefónne číslo');
  await page.waitForSelector('input[type="tel"]', { timeout: 5000 }).catch(() => fail('prepnutie na telefónne číslo neukázalo vstup pre číslo'));
  await shot('04-telefon');
}
