import { fail, until, type Weft } from './weft.ts';

export default async function ({ page, key, texts, naozaj }: Weft) {
  if (naozaj) return real(page, texts);
  await until(page, () => [...document.querySelectorAll('.side .item')].some((e) => (e as HTMLElement).innerText.includes('Pixel Lamp')),
    'v inboxe nie je zásielka Pixel Lamp');
  const rows = await texts('.side .item');
  const lamp = rows.find((r) => r.includes('Pixel Lamp')) ?? '';
  const box = rows.find((r) => r.includes('Z 111 2222 333')) ?? '';
  if (!/Mešká 2 dni · Preclená/.test(lamp)) fail(`riadok Pixel Lamp nepovie, že mešká a kde je: ${lamp}`);
  if (lamp.includes('prešiel colnicou')) fail(`riadok Pixel Lamp ukazuje mail namiesto stavu: ${lamp}`);
  if (!box.includes('Treba ťa: Vyzdvihni ju: Z-BOX Námestie 3, kód 482913.')) fail(`riadok Z-BOXu nepovie, čo treba spraviť: ${box}`);
  if (await page.$eval('.side .item:has(.shiplate)', (e) => e.classList.contains('unread')).catch(() => true)) fail('zásielka bez novej správy je označená ako neprečítaná');
  await key('Control+k');
  await page.waitForSelector('.cmdinput', { timeout: 5000 }).catch(() => fail('Ctrl+K neotvorí hľadanie'));
  await page.type('.cmdinput', 'Pixel Lamp');
  await until(page, () => (document.querySelector('.cmd') as HTMLElement | null)?.innerText.includes('Pixel Lamp') ?? false, 'Ctrl+K nenájde zásielku Pixel Lamp');
  await key('Enter');
  await page.waitForSelector('.shipcard', { timeout: 10000 }).catch(() => fail('v chate zásielky nie je karta stavu'));
  const card = (await texts('.shipcard')).join(' ');
  for (const want of ['Preclená', '70 %', 'Mešká 2 dni', 'Uviazla v stave „Preclená“, lebo po preclení ju ešte neprevzal kuriér na Slovensku.', 'LP00123456789']) {
    if (!card.includes(want)) fail(`karta stavu nemá „${want}“: ${card}`);
  }
  const now = (await texts('.shipsteps li.now')).join(' ');
  if (now !== 'Preclená') fail(`v krokoch cesty nie je vyznačené „Preclená“, ale „${now}“`);
}

/** On Karchi's own inbox: a shipment's row says its state (a bar and percent, or what he has to do), and its chat
 *  opens with the card. The inbox draws only rows in sight, so it scrolls down until it meets one. */
async function real(page: Weft['page'], texts: Weft['texts']) {
  for (let i = 0; i < 60 && !(await page.$('.side .item .shipbar, .side .item .shipneed')); i++) {
    await page.evaluate(() => { const list = document.querySelector('.side [data-scroll]'); if (list) list.scrollTop += 500; });
    await new Promise((done) => setTimeout(done, 150));
  }
  const row = await page.$('.side .item:has(.shipbar), .side .item:has(.shipneed)');
  if (!row) return fail('v inboxe nie je ani jedna zásielka so stavom');
  const line = await row.evaluate((e) => (e.querySelector('.prev') as HTMLElement).innerText.replace(/\s+/g, ' ').trim());
  if (!/^\d{1,3} % · |^Treba ťa: |^Mešká /.test(line)) fail(`riadok zásielky neukazuje stav, ale: ${line}`);
  await row.click();
  await page.waitForSelector('.shipcard', { timeout: 10000 }).catch(() => fail('v chate zásielky nie je karta stavu'));
  const card = (await texts('.shipcard')).join(' ');
  if (!/\d{1,3} %/.test(card) || !/Od /.test(card)) fail(`karta stavu nemá percentá a odkedy: ${card}`);
}
