import { clickText, fail, until, type Weft } from './weft.ts';

/** How it looks on a real iOS: tests/iphone (GitHub's Mac). Here: what the page does, in Chromium. */
export default async function ({ page, base }: Weft) {
  await page.setViewport({ width: 375, height: 667, hasTouch: true, isMobile: true });
  const signedOut = async () => { await page.evaluate(() => localStorage.clear()); await page.goto(`${base}/`); await page.waitForSelector('.form', { timeout: 20000 }); };
  const offer = () => page.$$eval('.form button', (all) => all.some((b) => b.textContent === 'Prihlásiť ma bez hesla'));

  await signedOut();
  await Bun.sleep(500);
  if (await offer()) fail('Cudzie zariadenie vidí tlačidlo na prihlásenie bez hesla');

  await fetch(`${base}/_demo/phone`);
  await page.reload();
  await until(page, () => [...document.querySelectorAll('.form button')].some((b) => b.textContent === 'Prihlásiť ma bez hesla'), 'V prehliadači telefónu chýba tlačidlo Prihlásiť ma bez hesla');
  await clickText(page, '.form button', 'Prihlásiť ma bez hesla');
  await page.waitForSelector('.side .item', { timeout: 20000 }).catch(() => fail('Tlačidlo bez hesla neprihlásilo'));

  // from the icon: iOS starts it with a storage of its own, so signed out
  const icon = await page.evaluateOnNewDocument(() => Object.defineProperty(navigator, 'standalone', { value: true }));
  await page.evaluate(() => localStorage.clear());
  await page.goto(`${base}/`);
  await page.waitForSelector('.side .item', { timeout: 20000 }).catch(() => fail('Weft z plochy sa neprihlásil sám'));

  // back from another app after a while: it asks for news at once, not when the dead connection gives up
  await Bun.sleep(1500);
  let asked = 0;
  page.on('request', (r) => { if (r.url().includes('/sync?')) asked++; });
  await page.evaluate(() => {
    const at = Date.now, set = (hidden: boolean) => { Object.defineProperty(document, 'hidden', { value: hidden, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); };
    set(true);
    Date.now = () => at() + 20000;
    set(false);
  });
  await Bun.sleep(1000);
  if (!asked) fail('Po návrate do Weftu sa hneď neopýta na nové správy');

  // signed out by himself: it stays so, one tap brings him back
  page.on('dialog', (d) => void d.accept());
  await page.evaluate(() => localStorage.setItem('ep_signed_out', '1'));
  await page.evaluate(() => { localStorage.removeItem('ep_token'); localStorage.removeItem('ep_user'); });
  await page.reload();
  await until(page, () => [...document.querySelectorAll('.form button')].some((b) => b.textContent === 'Prihlásiť ma bez hesla'), 'Po odhlásení chýba tlačidlo na prihlásenie');
  await Bun.sleep(700);
  if (await page.$('.side .item')) fail('Po odhlásení sa Weft prihlásil sám');
  await page.removeScriptToEvaluateOnNewDocument(icon.identifier);

  const bad = await page.evaluate(async () => {
    const link = (rel: string) => document.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`)?.href ?? '';
    const size = async (src: string) => { const i = new Image(); i.src = src; await i.decode(); return i.naturalWidth; };
    const m = await (await fetch(link('manifest'))).json();
    if (m.display !== 'standalone' || m.start_url !== '/') return 'Ikona by otvorila obyčajnú stránku, nie appku';
    for (const i of m.icons) if (`${await size(i.src)}x${await size(i.src)}` !== i.sizes) return `Ikona ${i.src} má inú veľkosť`;
    return (await size(link('apple-touch-icon'))) === 180 ? '' : 'Chýba ikona pre iPhone';
  });
  if (bad) fail(bad);
}
